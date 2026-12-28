// Invented data for the browser harness: a board as the worker would give it,
// and a stand-in worker answering the panel's requests from it.

import type { Board, Connection, Item, Page, Result, Scope, SendTargets, SendTo, SentItem } from '../src/model'

const DAY = 24 * 3600_000
const ok = <T>(value: T): Result<T> => ({ ok: true, value })

const COLUMNS: [string, Record<string, string>][] = [
  ['Backlog', { 'User Story': 'New', Bug: 'New', Improvement: 'New' }],
  ['Ready', { 'User Story': 'Ready', Bug: 'Ready', Improvement: 'Ready' }],
  ['Spec', { 'User Story': 'Active', Improvement: 'Active' }],
  ['Spec review', { 'User Story': 'Active', Improvement: 'Active' }],
  ['In progress', { 'User Story': 'Active', Bug: 'Active', Improvement: 'Active' }],
  ['Code review', { 'User Story': 'In review', Bug: 'In review', Improvement: 'In review' }],
  ['To validate', { 'User Story': 'Resolved', Bug: 'Resolved', Improvement: 'Resolved' }],
  ['To release', { 'User Story': 'To release', Bug: 'To release', Improvement: 'To release' }],
  ['Done', { 'User Story': 'Closed', Bug: 'Closed', Improvement: 'Closed' }],
]

const TITLES = [
  'Export the monthly report as a spreadsheet',
  'Sign-in page keeps the last organization',
  'Slow search on large catalogues',
  'Archive projects nobody opened for a year',
  'Show the delivery date on each order',
  'Retry failed webhooks with a backoff',
  'Dark theme for the invoice preview',
  'Group notifications by project',
  'Validate postal codes as people type',
  'Keep filters when going back to the list',
  'Translate the onboarding emails',
  'Rate limit the public API per client',
]

export function sampleWorker(now: number, options: { scene?: string; slowMs?: number } = {}) {
  const people = ['Ada Lovelace', 'Grace Hopper', 'Alan Turing', null]
  const items: Item[] = []
  let id = 4100
  const add = (column: string, count: number) => {
    for (let i = 0; i < count; i++) {
      const n = items.length
      const type = ['User Story', 'Bug', 'Improvement'][n % 3]!
      const person = people[n % 4] ?? null
      items.push({
        id: id++,
        rev: 1,
        title: TITLES[(n * 5) % TITLES.length]!,
        type,
        state: COLUMNS.find(c => c[0] === column)![1][type] ?? 'New',
        column,
        area: ['Shop', 'Shop\\Payments', 'Shop\\Catalogue'][n % 3]!,
        assignee: person,
        isMine: person === 'Ada Lovelace',
        changedAt: now - (n % 9) * DAY - n * 3600_000,
        url: `https://dev.azure.com/acme/Shop/_workitems/edit/${id}`,
        comments: 0,
        fields: [],
      })
    }
  }
  for (const [name, count] of [['Backlog', 46], ['Ready', 2], ['Spec', 1], ['Spec review', 1], ['In progress', 3], ['Code review', 2], ['To validate', 1], ['To release', 0], ['Done', 5]] as const) add(name, count)
  const inScope = (scope: Scope) => (i: Item) => scope === 'all' || i.isMine === (scope === 'mine')
  let readAt = now - 60_000
  const board = (): Board => ({
    place: { organization: 'acme', project: 'Shop', team: 'Shop Team', board: 'b1' },
    name: 'Stories',
    boards: [
      { id: 'b1', name: 'Stories' },
      { id: 'b2', name: 'Features' },
      { id: 'b3', name: 'Epics' },
    ],
    columns: COLUMNS.map(([name, stateOf]) => {
      const here = items.filter(i => i.column === name)
      return { name, stateOf, total: { mine: here.filter(inScope('mine')).length, team: here.filter(inScope('team')).length, all: here.length } }
    }),
    colours: { 'User Story': '#0098c7', Bug: '#cc293d', Improvement: '#339947' },
    iteration: 'Sprint 12',
    readAt,
  })
  const connection: Connection =
    options.scene === 'signin'
      ? { auth: 'none', protection: 'os-keyring', place: null }
      : options.scene === 'setup'
        ? { auth: 'cli', protection: 'os-keyring', place: null }
        : { auth: 'cli', protection: 'os-keyring', place: { organization: 'acme', project: 'Shop', team: 'Shop Team', board: 'b1' } }
  const targets: SendTargets = {
    agents: [
      { terminalId: 't1', title: 'Rework the catalogue search', state: 'working', stateStartedAt: now - 4 * 60_000 },
      { terminalId: 't2', title: 'Review the payment webhooks', state: 'waiting', stateStartedAt: now - 26 * 60_000 },
    ],
    types: [
      { id: 'claude', name: 'Claude' },
      { id: 'codex', name: 'Codex' },
    ],
    projects: ['shop', 'shop-mobile', 'design-system'].map(name => ({ id: name, name })),
  }
  let sent: SentItem[] = []
  const heard: Record<string, (payload: any) => void> = {}
  const wait = () => new Promise(r => setTimeout(r, options.slowMs ?? 120))
  const answers: Record<string, (input: any) => unknown> = {
    connection: () => connection,
    organizations: () => ok(['acme', 'contoso']),
    projects: () => ok(['Shop', 'Support']),
    teams: () => ok(['Shop Team', 'Payments']),
    'place.set': () => ok(null),
    'token.save': () => ({ ok: false, problem: { kind: 'auth', detail: 'pat' } }),
    board: (input: { fresh?: boolean }) => {
      if (options.scene === 'problem') return { ok: false, problem: { kind: 'network', detail: 'offline' } }
      if (input?.fresh) readAt = Date.now()
      return ok(board())
    },
    items: ({ column, scope, count }: { column: string; scope: Scope; count: number }): Result<Page> => {
      const shown = items.filter(i => i.column === column && inScope(scope)(i)).sort((a, b) => b.changedAt - a.changedAt)
      return ok({ items: shown.slice(0, count), total: shown.length })
    },
    'item.move': ({ id: moved, column }: { id: number; column: string }) => {
      const item = items.find(i => i.id === moved)!
      const state = COLUMNS.find(c => c[0] === column)?.[1][item.type]
      if (!state) return { ok: false, problem: { kind: 'refused', detail: 'type' } }
      Object.assign(item, { column, state, changedAt: Date.now(), rev: item.rev + 1 })
      return ok(item)
    },
    'item.open': () => ok(null),
    'item.targets': () => targets,
    'item.send': ({ id: handed, to }: { id: number; to: SendTo }) => {
      const agent = to.kind === 'agent' ? targets.agents.find(a => a.terminalId === to.terminalId) : undefined
      if (agent?.state === 'waiting') return { ok: false, problem: { kind: 'orca', detail: 'agentAsks' } }
      const { url, title } = items.find(i => i.id === handed)!
      sent = [...sent.filter(s => s.url !== url), { id: handed, url, board: 'b1', title: agent?.title ?? (to.kind === 'newAgent' ? to.type : `${handed} ${title}`), workspaceId: 'w1', terminalId: 't1' }]
      heard.sent?.(sent)
      return ok(null)
    },
    sent: () => sent,
    'sent.show': () => ok(null),
  }
  return {
    asked: [] as [string, unknown][],
    on: (event: string, handler: (payload: any) => void) => ((heard[event] = handler), { dispose() {} }),
    async request(name: string, input?: unknown) {
      this.asked.push([name, input])
      await wait()
      const answer = answers[name]
      if (!answer) throw Object.assign(new Error(`unknown ${name}`), { code: 'unknown_method' })
      return answer(input)
    },
  }
}
