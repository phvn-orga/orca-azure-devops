// The Azure Boards mod: a session launched from the panel for a work item gets
// a tool to move its card (rules.ts), and is told to keep it where the work
// stands. Any other session is left as it is: no tool, nothing told.
//
// The cards are kept per conversation, so that a resume finds them. What the
// agent was told is a row of the conversation: once that row is gone (a
// compaction, a rewind, a clear), it is told again at the next step.

import type { EngineInterface, Register } from 'claude-code'

import { TOKEN_HEADER, addressFrom, addressPath, movedUrl } from './api'
import { DevOpsError, homeOf, patchCard, readCard } from './devops'
import { TOOL, assigneeOf, boardText, cardFrom, columnNamed, columnOf, instruction, isCard, isResume, movePatch, typeOf, withCard } from './rules'
import type { Card } from './rules'

type $ = EngineInterface

// The tool's full name, as TOOL.name gives it under this plugin: a matcher takes a literal.
const TOOL_FULL_NAME = 'mcp__azure-boards__move_card'

/** The conversation followed; `told` is the row that told the agent, null while it has to be. */
type Conversation = { id: string; cards: Card[]; told: string | null }

let current: Conversation | null = null

// ---- Store: each conversation's cards, under its session id ----

const PREFIX = 'cards:'
/** A conversation untouched for this long is forgotten (ms). */
const KEEP_MS = 60 * 24 * 3600_000

async function load($: $, id: string): Promise<Conversation | null> {
  const saved = (await $.store.get(`${PREFIX}${id}`)) as { cards?: unknown; told?: unknown } | undefined
  if (!Array.isArray(saved?.cards)) return null
  return { id, cards: saved.cards.filter(isCard), told: typeof saved.told === 'string' ? saved.told : null }
}

/** A failed write costs the cards a resume, never the call under way. */
async function save($: $, c: Conversation) {
  if (c.cards.length === 0) return
  await $.store.set(`${PREFIX}${c.id}`, { cards: c.cards, told: c.told, at: await $.clock.now() }).catch(() => undefined)
}

async function purge($: $) {
  const now = await $.clock.now()
  for (const key of await $.store.keys()) {
    if (!key.startsWith(PREFIX)) continue
    const saved = (await $.store.get(key)) as { at?: unknown } | undefined
    if (typeof saved?.at !== 'number' || now - saved.at > KEEP_MS) await $.store.delete(key)
  }
}

// ---- Following the conversation ----

/**
 * The conversation the session is in. One with no cards of its own takes those
 * of the one it left: a plan accepted with a clear context goes on with the
 * same work under another session id. `isResumed`: it is a saved conversation,
 * which keeps its own only.
 */
async function enter($: $, isResumed = false): Promise<Conversation> {
  const id = await $.session.id()
  if (current?.id === id) return current
  const saved = await load($, id).catch(() => null)
  const next = saved ?? { id, cards: isResumed ? [] : (current?.cards ?? []), told: null }
  current = next
  if (next.cards.length) {
    await registerTool($)
    if (!saved) await save($, next)
  }
  return next
}

const registerTool = ($: $) => $.tool.register({ ...TOOL, isDeferred: false })

/** Tells the agent of its cards, unless the row that did is still there. */
async function tell($: $, c: Conversation) {
  if (c.cards.length === 0) return
  if (c.told !== null && Array.isArray(await $.session.messages({ after: c.told }))) return
  const row = await $.session.append({ message: { type: 'user', content: [{ type: 'text', text: instruction(c.cards) }] } })
  c.told = row.uuid ?? null
  await save($, c)
}

// One step after another: a prompt and its turn's start never tell twice.
let stepping: Promise<void> = Promise.resolve()

/** A step of the main thread, with the prompt that starts it. A failure costs the card, never the prompt. */
const step = ($: $, prompt = '') =>
  (stepping = stepping.then(async () => {
    try {
      const c = await enter($)
      const card = cardFrom(prompt)
      if (card) {
        await registerTool($)
        c.cards = withCard(c.cards, card)
        c.told = null
      }
      await tell($, c)
    } catch (e) {
      $.ui.log(`azure-boards: ${e instanceof Error ? e.message : String(e)}`, { to: 'debug' })
    }
  }))

// ---- The tool ----

/** Tells the panel to read the board again. Closed, it does not listen, and reads it when it opens. */
async function tellPanel($: $) {
  try {
    const address = addressFrom(String(await $.fs.read(addressPath(await homeOf($)))))
    if (address) await $.http.fetch(movedUrl(address), { method: 'POST', headers: { [TOKEN_HEADER]: address.token }, timeoutMs: 2_000, redirect: 'manual' })
  } catch {}
}

async function onTool($: $, input: { item?: unknown; column?: unknown }): Promise<{ result: string } | { deny: string }> {
  const c = await enter($)
  const card = c.cards.find(x => x.id === Number(input.item))
  if (!card) return { deny: `This session was not launched for #${String(input.item)}. Its cards: ${c.cards.map(x => `#${x.id}`).join(', ') || 'none'}.` }
  const { board, item } = await readCard($, card)
  const at = columnOf(board, item)
  const known = card.column
  const learn = async (column: string) => {
    card.column = column
    await save($, c)
  }
  if (input.column === undefined || known === null || known !== at) {
    await learn(at)
    const why = input.column === undefined ? '' : known === null ? 'Nothing moved: read the board first, then choose.\n' : `Nothing moved: someone moved the card from "${known}" to "${at}" since you last heard of it. Decide again from there.\n`
    return { result: why + boardText(card, board, item) }
  }
  const column = columnNamed(board, String(input.column))
  if (!column) return { deny: `"${card.board}" has no column "${String(input.column)}". Its columns: ${board.columns.map(x => `"${x.name}"`).join(', ')}.` }
  if (!at) return { deny: `#${card.id} is in no column of "${card.board}": it left the board, or the team's area.` }
  if (column.name === at) return { result: `#${card.id} is already in "${at}".` }
  const patch = movePatch(board, item, column)
  if (!patch) return { deny: `"${column.name}" takes no ${typeOf(item)}.` }
  const moved = await patchCard($, card, patch)
  const now = columnOf(board, moved)
  await learn(now)
  await tellPanel($)
  const [was, is] = [assigneeOf(item), assigneeOf(moved)]
  return { result: `Moved #${card.id} from "${at}" to "${now}".${was === is ? '' : ` The move changed who has it: ${was} before, ${is} now.`}` }
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    try {
      await enter($)
      void purge($).catch(() => undefined)
    } catch {}
    return next(e)
  })

  on('session.load', async ($, e, next) => {
    const r = await next(e)
    if (r.id !== undefined) await enter($, isResume(e)).catch(() => undefined)
    return r
  })

  on('prompt.submit', async ($, e, next) => {
    await step($, e.text)
    return next(e)
  })

  on('turn.start', async ($, e, next) => {
    if (e.agentId === undefined) await step($)
    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    const r = await next(e)
    if (e.agentId === undefined) await step($)
    return r
  })

  on('tool.run', { tool: TOOL_FULL_NAME }, async ($, e) => {
    if ((e as { agentId?: string }).agentId !== undefined) return { deny: `${TOOL.name} is the main thread's: a subagent does not move the card.` }
    try {
      return await onTool($, e as { item?: unknown; column?: unknown })
    } catch (error) {
      if (error instanceof DevOpsError) return { deny: `The card did not move: ${error.message}.` }
      throw error
    }
  }).catch(() => ({ deny: `The azure-boards mod failed: read the board again with ${TOOL.name} before moving the card.` }))
}
