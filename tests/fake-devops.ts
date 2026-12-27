// A stand-in Azure DevOps for the worker's tests: the REST calls the worker
// makes, answered from a board kept in memory, and every call recorded.

export const COLUMN_FIELD = 'WEF_0A_Kanban.Column'
export const DONE_FIELD = 'WEF_0A_Kanban.Column.Done'
export const DAY = 24 * 3600_000
export const NOW = Date.parse('2030-03-15T12:00:00Z')

export type FakeItem = { id: number; rev: number; title: string; type: string; state: string; column: string; assignee: string | null; isMine: boolean; changedAt: number; area: string }

const STATES: Record<string, Record<string, string>> = {
  Backlog: { 'User Story': 'New', Bug: 'New' },
  Ready: { 'User Story': 'New', Bug: 'Approved' },
  Doing: { 'User Story': 'Active', Bug: 'Committed' },
  Review: { 'User Story': 'Active' },
  Done: { 'User Story': 'Closed', Bug: 'Done' },
}

export const COLUMNS = Object.keys(STATES)

const item = (id: number, column: string, more: Partial<FakeItem> = {}): FakeItem => ({
  id,
  rev: 3,
  title: `Work item ${id}`,
  type: 'User Story',
  state: STATES[column]!['User Story'] ?? 'New',
  column,
  assignee: 'Ada Lovelace',
  isMine: true,
  changedAt: NOW - id * 3600_000,
  area: 'Shop',
  ...more,
})

/** 25 items in the backlog, a few in each column, one done long ago. */
export const sampleItems = (): FakeItem[] => [
  ...Array.from({ length: 25 }, (_, i) => item(100 + i, 'Backlog', i % 2 ? { isMine: false, assignee: 'Grace Hopper' } : {})),
  item(1, 'Ready', { type: 'Bug', state: 'Approved', assignee: null, isMine: false }),
  item(2, 'Doing'),
  item(3, 'Doing', { isMine: false, assignee: 'Grace Hopper' }),
  item(4, 'Review'),
  item(5, 'Done', { changedAt: NOW - 2 * DAY }),
  item(6, 'Done', { changedAt: NOW - 40 * DAY }),
]

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8' } })

export function fakeDevOps(options: { header?: string; items?: FakeItem[]; splitColumns?: boolean } = {}) {
  const header = options.header ?? 'Bearer cli-token'
  const items = options.items ?? sampleItems()
  const calls: { method: string; url: string; body: unknown; header: string }[] = []

  const boardJson = (id: string) => ({
    id,
    name: id === 'b1' ? 'Stories' : 'Features',
    columns: COLUMNS.map((name, i) => ({ name, columnType: i === 0 ? 'incoming' : i === COLUMNS.length - 1 ? 'outgoing' : 'inProgress', isSplit: options.splitColumns && i === 2 ? true : null, stateMappings: STATES[name] })),
    fields: { columnField: { referenceName: COLUMN_FIELD }, doneField: { referenceName: DONE_FIELD } },
  })

  const fieldsOf = (i: FakeItem) => ({
    'System.Id': i.id,
    'System.Title': i.title,
    'System.WorkItemType': i.type,
    'System.State': i.state,
    'System.AreaPath': i.area,
    'System.ChangedDate': new Date(i.changedAt).toISOString(),
    [COLUMN_FIELD]: i.column,
    ...(i.assignee ? { 'System.AssignedTo': { displayName: i.assignee, uniqueName: 'someone@example.com' } } : {}),
  })

  /** Reads what the worker's WIQL asks: one column, or the person's items, the last column recent only. */
  const wiql = (query: string) => {
    const column = new RegExp(`\\[${COLUMN_FIELD.replace(/\./g, '\\.')}\\] = '((?:[^']|'')*)'`).exec(query)?.[1]?.replace(/''/g, "'")
    const recent = /\[System\.ChangedDate\] >= @Today - (\d+)/.exec(query)
    return items
      .filter(i => (column === undefined || i.column === column) && (!/@Me/.test(query) || i.isMine) && (!recent || i.changedAt >= NOW - Number(recent[1]) * DAY))
      .sort((a, b) => b.changedAt - a.changedAt)
      .map(i => ({ id: i.id }))
  }

  const fetch = async (url: string, init: RequestInit) => {
    const method = init.method ?? 'GET'
    const auth = new Headers(init.headers).get('authorization') ?? ''
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : undefined
    calls.push({ method, url, body, header: auth })
    const path = new URL(url).pathname
    if (path.endsWith('/_apis/connectionData')) return auth === header ? json({ authenticatedUser: { id: 'me' } }) : new Response('<html>sign in</html>', { status: 203, headers: { 'content-type': 'text/html' } })
    if (auth !== header) return new Response('', { status: 401 })
    if (path.endsWith('/_apis/profile/profiles/me')) return json({ id: 'me' })
    if (path.endsWith('/_apis/accounts')) return json({ count: 2, value: [{ accountName: 'zeta' }, { accountName: 'acme' }] })
    if (path === '/acme/_apis/projects') return json({ value: [{ name: 'Shop' }] })
    if (path === '/acme/_apis/projects/Shop/teams') return json({ value: new URL(url).searchParams.get('$mine') ? [] : [{ name: 'Shop Team' }, { name: 'Ops' }] })
    if (path === '/acme/Shop/Shop%20Team/_apis/work/boards') return json({ value: [{ id: 'b1', name: 'Stories' }, { id: 'b2', name: 'Features' }] })
    const board = /\/_apis\/work\/boards\/(b\d)$/.exec(path)
    if (board) return json(boardJson(board[1]!))
    if (path.endsWith('/work/teamsettings/teamfieldvalues')) return json({ field: { referenceName: 'System.AreaPath' }, values: [{ value: 'Shop', includeChildren: true }] })
    if (path.endsWith('/work/teamsettings/iterations')) return json({ value: [{ name: 'Sprint 12', attributes: { startDate: new Date(NOW - 5 * DAY).toISOString(), finishDate: new Date(NOW + 5 * DAY).toISOString() } }] })
    if (path.endsWith('/work/teamsettings')) return json({ backlogIteration: { name: 'Shop', path: '' } })
    if (path === '/acme/Shop/_apis/wit/workitemtypes') return json({ value: [{ name: 'User Story', color: '0098C7' }, { name: 'Bug', color: 'CC293D' }] })
    if (path.endsWith('/wit/wiql') && method === 'POST') return json({ workItems: wiql((body as { query: string }).query) })
    if (path.endsWith('/wit/workitemsbatch') && method === 'POST') {
      const { ids } = body as { ids: number[] }
      if (ids.length > 200) return json({ message: 'too many' }, 400)
      return json({ value: ids.flatMap(id => items.filter(i => i.id === id).map(i => ({ id: i.id, rev: i.rev, fields: fieldsOf(i) }))) })
    }
    const patch = /\/wit\/workitems\/(\d+)$/.exec(path)
    if (patch && method === 'PATCH') {
      const target = items.find(i => i.id === Number(patch[1]))
      if (!target) return json({ message: 'gone' }, 404)
      for (const op of body as { op: string; path: string; value: unknown }[]) {
        if (op.op === 'test' && op.path === '/rev' && op.value !== target.rev) return json({ message: 'The revision changed.' }, 400)
        if (op.path === `/fields/${COLUMN_FIELD}`) target.column = String(op.value)
        if (op.path === '/fields/System.State') target.state = String(op.value)
      }
      target.rev += 1
      target.changedAt = NOW
      return json({ id: target.id, rev: target.rev, fields: fieldsOf(target) })
    }
    return new Response('<html>404</html>', { status: 404, headers: { 'content-type': 'text/html' } })
  }

  return { fetch, calls, items }
}
