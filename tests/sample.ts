// Invented data for the browser harness: a board as the worker would give it,
// and a stand-in worker answering the panel's requests from it.

import type { Board, Comment, Connection, Item, Page, Result, Scope, SendTargets, SendTo, SentItem } from '../src/model'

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
        comments: n % 3 ? n % 3 : 24,
        fields: [
          { name: 'Custom.Mode', label: 'Fabrication mode', isDate: false, value: ['Plan', 'SDD', 'Hybrid'][n % 3]! },
          { name: 'Custom.Module', label: 'Module', isDate: false, value: 'Reports' },
          { name: 'Custom.Urgent', label: 'Urgent', isDate: false, value: n % 2 === 0 },
          { name: 'System.State', label: 'State', isDate: false, value: 'Active' },
          { name: 'System.IterationPath', label: 'Iteration', isDate: false, value: 'Sprint 12' },
          { name: 'Microsoft.VSTS.Scheduling.DueDate', label: 'Due Date', isDate: true, value: new Date(now + 6 * DAY).toISOString() },
          { name: 'Microsoft.VSTS.Common.Priority', label: null, isDate: false, value: 2 },
          { name: 'System.Tags', label: null, isDate: false, value: 'export; reporting' },
        ],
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
  const BODIES = [
    '<p><b>Two gaps in the export.</b></p><ul><li>Amounts leave as text.</li><li>The team column is empty.</li></ul><table><tr><th>Case</th><th>Expected</th><th>Result</th></tr><tr><td>Whole month</td><td>31 rows</td><td>31 rows</td></tr></table><p><a href="#" data-vss-mention="version:2.0,1">@Ada Lovelace</a> see <code>formatAmount</code> and <a href="https://example.com/spec">the spec</a>.</p>',
    // What no comment should be able to do.
    '<p onclick="window.hacked=1">Hostile<script>window.hacked=1</script><img src="x" onerror="window.hacked=1"><img src="https://example.com/a.png" alt="Screenshot"><a href="javascript:window.hacked=1">link</a><style>body{display:none}</style><iframe src="https://example.com"></iframe></p>',
    '<h2>Delivered</h2><pre><code>npm run export -- --month 2030-03 --organization acme --format xlsx</code></pre><blockquote>One file a month.</blockquote>',
  ]
  const PEOPLE = ['Ada Lovelace', 'Alan Turing', 'Grace Hopper', 'Katherine Johnson', 'Margaret Hamilton'].map((name, i) => ({ id: `p${i}`, name, mail: `${name.split(' ')[0]!.toLowerCase()}@example.com` }))
  const talks = new Map<number, Comment[]>()
  const talkOf = (item: Item) => {
    const kept = talks.get(item.id) ?? Array.from({ length: item.comments }, (_, i): Comment => ({ id: i + 1, author: PEOPLE[i % 3]!.name, authorId: PEOPLE[i % 3]!.id, isMine: i % 3 === 0, at: now - (i + 1) * DAY, html: BODIES[i % 3]! }))
    talks.set(item.id, kept)
    return kept
  }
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
    'link.open': () => ok(null),
    'item.comments': ({ id: read, count }: { id: number; count: number }) => {
      if (options.scene === 'nocomments') return { ok: false, problem: { kind: 'network', detail: 'offline' } }
      const all = talkOf(items.find(i => i.id === read)!)
      return ok({ comments: all.slice(0, count), total: all.length })
    },
    'item.comment': ({ id: on, text }: { id: number; text: string }) => {
      if (text.includes('fail')) return { ok: false, problem: { kind: 'refused', detail: 'TF1' } }
      const all = talkOf(items.find(i => i.id === on)!)
      all.unshift({ id: 1000 + all.length, author: 'Ada Lovelace', authorId: 'p0', isMine: true, at: Date.now(), html: `<p>${text.replace(/</g, '&lt;')}</p>` })
      return ok(null)
    },
    people: ({ query }: { query: string }) => ok(PEOPLE.filter(p => p.name.toLowerCase().split(' ').some(n => n.startsWith(query.toLowerCase())))),
    'item.targets': () => targets,
    'item.send': ({ id: handed, to, comment }: { id: number; to: SendTo; comment?: { id: number } }) => {
      const agent = to.kind === 'agent' ? targets.agents.find(a => a.terminalId === to.terminalId) : undefined
      if (agent?.state === 'waiting') return { ok: false, problem: { kind: 'orca', detail: 'agentAsks' } }
      const { url, title } = items.find(i => i.id === handed)!
      sent = [...sent.filter(s => s.url !== url || s.comment !== comment?.id), { ...(comment ? { comment: comment.id } : {}), id: handed, url, board: 'b1', title: agent?.title ?? (to.kind === 'newAgent' ? to.type : `${handed} ${title}`), workspaceId: 'w1', terminalId: 't1' }]
      heard.sent?.(sent)
      return ok(null)
    },
    sent: () => sent,
    'sent.show': () => ok(null),
  }
  return {
    asked: [] as [string, unknown][],
    /** Posts an event to the panel, as the worker does. */
    say: (event: string, payload: unknown) => heard[event]?.(payload),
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
