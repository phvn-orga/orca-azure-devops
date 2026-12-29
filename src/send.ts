// Hands a work item to an agent: one open in the focused workspace, a new one
// there, or one in a new workspace of a project. Where each item went is kept
// in the plugin's storage until the item leaves the board or reaches its last
// column. Taken from orca-cockpit, which hands Todoist tasks over this way.

import type { OrcaWorkerApi } from 'orca/worker'

import type { AgentState, FromComment, Item, Problem, Result, SendTargets, SendTo, SentItem } from './model'
import { orcaCli } from './run'
import type { runCli } from './run'

/** The storage key of the items sent. */
export const SENT_KEY = 'sent'
/** The longest name given to a workspace: Orca makes its folder and its branch from it. */
const NAME_MAX = 50
/** When the panel is answered at the latest (ms): it gives up on a request after 30 s, and a workspace's setup can take minutes. */
const ANSWER_MS = 25_000

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim()

/** The board an item is sent from. */
export type FromBoard = { id: string; name: string; team: string }

/**
 * The agent reads the item itself: the prompt names it by its number and its link, and says what to read first.
 * The Claude Code mod finds the card in this first sentence (plugin/hooks/rules.ts): change both together.
 * Started from a comment, it does what the comment asks, and replies only once that is done.
 */
export const promptFor = (item: Pick<Item, 'id' | 'title' | 'url'>, board: Pick<FromBoard, 'name' | 'team'>, comment?: FromComment) => {
  const prompt = `Work on the Azure DevOps work item #${item.id} "${oneLine(item.title)}" (${item.url}), on the board "${oneLine(board.name)}" of the team "${oneLine(board.team)}". Read its description, its acceptance criteria and its comments first.`
  if (!comment) return prompt
  return `${prompt} Then act on comment ${comment.id} by ${oneLine(comment.author)}: do what it asks, which may take work before any answer. When that is done, draft a reply to the comment and show it to me before you publish it.`
}

/** A workspace's name from an item: its number, then its title cut at a word. A slash would nest its branch. */
export const nameFor = (item: Pick<Item, 'id' | 'title'>): string => {
  const text = oneLine(`${item.id} ${item.title.replace(/https?:\/\/\S+/g, '').replace(/[/\\*_`]+/g, ' ')}`)
  return text.length <= NAME_MAX ? text : text.slice(0, NAME_MAX + 1).replace(/\s+\S*$/, '')
}

/** Whether a prompt can be typed into an agent: one that asks something would take it as its answer. */
const takesPrompt = (state: AgentState) => state === 'working' || state === 'done'

/** The agents `orca agent installed --json` lists, the person's default one first. */
export const typesFrom = (stdout: string): SendTargets['types'] => {
  try {
    const agents: any[] = JSON.parse(stdout).result.agents
    return agents
      .filter(a => typeof a?.id === 'string')
      .sort((a, b) => Number(!!b.default) - Number(!!a.default))
      .map(a => ({ id: a.id, name: typeof a.name === 'string' ? a.name : a.id }))
  } catch {
    return []
  }
}

const isSent = (v: any): v is SentItem => typeof v?.url === 'string' && typeof v.id === 'number' && typeof v.board === 'string' && typeof v.title === 'string' && typeof v.workspaceId === 'string'

export type SendOptions = {
  orca: Pick<OrcaWorkerApi, 'host' | 'storage'>
  run: typeof runCli
  /** Called with where the items went, whenever it changes. */
  onChange: (sent: SentItem[]) => void
  /** Called when an item could not be sent after the panel was told it was. */
  onLate: (id: number, problem: Problem) => void
  answerMs?: number
}

export type Send = ReturnType<typeof createSend>

export function createSend(o: SendOptions) {
  const { host, storage } = o.orca
  let sent: SentItem[] = []
  const ready = storage
    .get(SENT_KEY)
    .then(kept => void (Array.isArray(kept) && (sent = (kept as unknown[]).filter(isSent))))
    .catch(() => {})
  const change = (next: SentItem[]) => {
    sent = next
    void storage.set(SENT_KEY, sent).catch(() => {})
    o.onChange(sent)
  }

  const types = async () => typesFrom((await o.run(orcaCli(), ['agent', 'installed', '--json'])).stdout)
  const problemOf = (e: unknown): Problem => ({ kind: 'orca', detail: e instanceof Error ? e.message : String(e) })

  /** Does the sending; the message of what it throws is a code `sayProblem` knows, or Orca's own words. */
  const deliver = async (item: Item, board: FromBoard, to: SendTo, comment?: FromComment): Promise<void> => {
    const prompt = promptFor(item, board, comment)
    const add = async (where: Pick<SentItem, 'title' | 'workspaceId' | 'terminalId'>) => {
      await ready
      change([...sent.filter(s => s.url !== item.url || s.comment !== comment?.id), { id: item.id, url: item.url, board: board.id, ...where, ...(comment ? { comment: comment.id } : {}) }])
    }
    if (to.kind === 'newWorkspace') {
      const project = (await host.call('project.list')).projects.find(p => p.id === to.projectId)
      if (!project) throw new Error('projectGone')
      const name = nameFor(item)
      const made = await host.call('workspace.create', { projectId: project.id, ...(project.hostId ? { hostId: project.hostId } : {}), name, agent: to.type, prompt })
      return add({ title: name, workspaceId: made.workspaceId, terminalId: made.terminalId ?? null })
    }
    const workspaceId = (await host.call('workspace.readContext'))?.workspaceId
    if (!workspaceId) throw new Error('noWorkspace')
    if (to.kind === 'newAgent') {
      const { terminalId } = await host.call('agent.launch', { workspaceId, agent: to.type, prompt })
      const name = (await types()).find(t => t.id === to.type)?.name ?? to.type
      return add({ title: name, workspaceId, terminalId })
    }
    // Read now: the agent may have started asking since the menu listed it.
    const agent = (await host.call('agents.list')).agents.find(a => a.terminalId === to.terminalId)
    if (!agent) throw new Error('agentGone')
    if (!takesPrompt(agent.state)) throw new Error('agentAsks')
    const { accepted } = await host.call('terminal.sendText', { terminalId: to.terminalId, text: prompt, enter: true })
    if (!accepted) throw new Error('notTaken')
    return add({ title: agent.title ?? 'Agent', workspaceId, terminalId: to.terminalId })
  }

  return {
    /** What the menu offers now; a part Orca does not give is empty. */
    async targets(): Promise<SendTargets> {
      const [agents, projects, installed] = await Promise.all([
        host.call('agents.list').then(r => r.agents, () => []),
        host.call('project.list').then(r => r.projects, () => []),
        types(),
      ])
      return {
        agents: agents.flatMap(a => (a.terminalId ? [{ terminalId: a.terminalId, title: a.title ?? 'Agent', state: a.state, stateStartedAt: a.stateStartedAt }] : [])),
        types: installed,
        projects: projects.filter(p => p.kind === 'git' && !p.hidden).map(({ id, name }) => ({ id, name })),
      }
    },

    async send(item: Item, board: FromBoard, to: SendTo, comment?: FromComment): Promise<Result<null>> {
      let isAnswered = false
      const done = deliver(item, board, to, comment).then(
        (): Result<null> => ({ ok: true, value: null }),
        (e): Result<null> => {
          if (isAnswered) o.onLate(item.id, problemOf(e))
          return { ok: false, problem: problemOf(e) }
        },
      )
      let timer: ReturnType<typeof setTimeout> | undefined
      const late = new Promise<Result<null>>(answer => (timer = setTimeout(() => answer({ ok: true, value: null }), o.answerMs ?? ANSWER_MS)))
      const answer = await Promise.race([done, late])
      clearTimeout(timer)
      isAnswered = true
      return answer
    },

    async view(): Promise<SentItem[]> {
      await ready
      return sent
    },

    /**
     * Brings the agent an item went to to the front, or its workspace when its terminal is closed.
     * Without a comment, the last place the item went.
     */
    async show(url: string, comment?: number): Promise<Result<null>> {
      await ready
      const s = sent.filter(x => x.url === url && (comment === undefined || x.comment === comment)).pop()
      if (!s) return { ok: false, problem: { kind: 'orca', detail: 'agentGone' } }
      const open = () => host.call('workspace.open', { workspaceId: s.workspaceId })
      try {
        await (s.terminalId ? host.call('terminal.focus', { terminalId: s.terminalId }).catch(open) : open())
        return { ok: true, value: null }
      } catch (e) {
        return { ok: false, problem: problemOf(e) }
      }
    },

    /** Forgets the items sent from `board` that are not among its `open` ones. */
    async keep(board: string, open: ReadonlySet<number>): Promise<void> {
      await ready
      const next = sent.filter(s => s.board !== board || open.has(s.id))
      if (next.length < sent.length) change(next)
    },
  }
}
