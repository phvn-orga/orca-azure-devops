import { assert, mockHost, mountWorker, test } from 'orca/testing'
import type { MockHostOptions } from 'orca/testing'

import { DEVOPS_RESOURCE, TOKEN_KEY } from '../src/auth'
import type { Board, Comments, Page, Person, Place } from '../src/model'
import { urlArgument } from '../src/run'
import type { Ran } from '../src/run'
import type { ApiServer } from '../src/server'
import activate, { KEEP_MS, PLACE_KEY, colourOf, isPlace, sprintOf } from '../src/worker'
import { ADA, COLUMN_FIELD, COLUMNS, DAY, GRACE, NOW, fakeDevOps, sampleItems } from './fake-devops'

const PLACE: Place = { organization: 'acme', project: 'Shop', team: 'Shop Team', board: null }
const signedIn: Ran = { code: 0, stdout: JSON.stringify({ accessToken: 'cli-token', expires_on: (NOW + 3600_000) / 1000 }), stderr: '', isMissing: false }
const noCli: Ran = { code: null, stdout: '', stderr: 'az: not found', isMissing: true }

/** The worker in a stand-in Orca, over a stand-in Azure DevOps. */
const start = async (options: { cli?: Ran; storage?: MockHostOptions['storage']; secrets?: Record<string, string>; devops?: ReturnType<typeof fakeDevOps>; clock?: { now: number }; workspaceId?: string; browser?: Ran } = {}) => {
  const devops = options.devops ?? fakeDevOps()
  const clock = options.clock ?? { now: NOW }
  const ran: string[][] = []
  const api = { file: '', onMoved: () => {} }
  const host = mockHost({ storage: options.storage ?? { [PLACE_KEY]: PLACE }, secrets: options.secrets, results: { 'secrets.protection': { status: 'os-keyring' }, 'workspace.readContext': options.workspaceId ? { workspaceId: options.workspaceId, branch: 'main', displayName: 'shop', terminals: [] } : null } })
  const worker = await mountWorker(
    { default: orca => activate(orca, { fetch: devops.fetch, run: async (command, args) => (ran.push([command, ...args]), args[0] === 'browser' ? (options.browser ?? { ...signedIn, stdout: '{}' }) : (options.cli ?? signedIn)), now: () => clock.now, serve: async given => (Object.assign(api, given), { close: async () => {} } as ApiServer) }) },
    { host },
  )
  return { worker, devops, ran, host, clock, api }
}

const unwrap = <T,>(r: { ok: true; value: T } | { ok: false; problem: unknown }): T => {
  if (!r.ok) assert.fail(`expected a value, got ${JSON.stringify(r.problem)}`)
  return r.value
}

test('reads the board as its definition says: columns in order, counts by scope, the last column recent only', async () => {
  const { worker, ran } = await start()
  const board = unwrap(await worker.request('board', {})) as Board
  assert.deepEqual(board.columns.map(c => c.name), COLUMNS)
  assert.equal(board.place.board, 'b1')
  assert.equal(board.name, 'Stories')
  assert.deepEqual(board.boards.map(b => b.name), ['Stories', 'Features'])
  const total = Object.fromEntries(board.columns.map(c => [c.name, c.total]))
  assert.deepEqual(total.Backlog, { mine: 13, team: 12, all: 25 })
  assert.deepEqual(total.Doing, { mine: 1, team: 1, all: 2 })
  // The item done 40 days ago is past the last column's 14 days.
  assert.deepEqual(total.Done, { mine: 1, team: 0, all: 1 })
  assert.deepEqual(board.colours, { Bug: '#cc293d', 'User Story': '#0098c7' })
  assert.equal(board.iteration, 'Sprint 12')
  assert.deepEqual(ran, [[process.platform === 'win32' ? 'az.cmd' : 'az', 'account', 'get-access-token', '--resource', DEVOPS_RESOURCE, '--output', 'json']])
})

test('a board read recently is not read again, unless asked fresh', async () => {
  const { worker, devops, clock } = await start()
  await worker.request('board', {})
  const after = devops.calls.length
  await worker.request('board', {})
  assert.equal(devops.calls.length, after)
  clock.now += KEEP_MS + 1
  await worker.request('board', {})
  assert.ok(devops.calls.length > after)
  const again = devops.calls.length
  await worker.request('board', { fresh: true })
  assert.ok(devops.calls.length > again)
})

test('gives a column page by page, newest change first, for the scope asked', async () => {
  const { worker, devops } = await start()
  await worker.request('board', {})
  const first = unwrap(await worker.request('items', { column: 'Backlog', scope: 'all', count: 20 })) as Page
  assert.equal(first.total, 25)
  assert.equal(first.items.length, 20)
  assert.deepEqual(first.items.slice(0, 3).map(i => i.id), [100, 101, 102])
  const batches = devops.calls.filter(c => c.url.includes('workitemsbatch')).length
  const more = unwrap(await worker.request('items', { column: 'Backlog', scope: 'all', count: 40 })) as Page
  assert.equal(more.items.length, 25)
  // Only the five not read yet are asked for.
  const last = devops.calls.filter(c => c.url.includes('workitemsbatch')).at(-1)!
  assert.equal(devops.calls.filter(c => c.url.includes('workitemsbatch')).length, batches + 1)
  assert.equal((last.body as { ids: number[] }).ids.length, 5)
  const mine = unwrap(await worker.request('items', { column: 'Backlog', scope: 'mine', count: 20 })) as Page
  assert.equal(mine.total, 13)
  assert.ok(mine.items.every(i => i.isMine))
  const team = unwrap(await worker.request('items', { column: 'Ready', scope: 'team', count: 20 })) as Page
  assert.deepEqual(team.items.map(i => [i.id, i.assignee, i.type]), [[1, null, 'Bug']])
  assert.equal(team.items[0]!.url, 'https://dev.azure.com/acme/Shop/_workitems/edit/1')
})

test('moves an item: its column and the state the column takes, its revision tested first', async () => {
  const { worker, devops } = await start()
  await worker.request('board', {})
  await worker.request('items', { column: 'Review', scope: 'all', count: 20 })
  const moved = unwrap(await worker.request('item.move', { id: 4, column: 'Done' }))
  assert.equal(moved.column, 'Done')
  assert.equal(moved.state, 'Closed')
  const patch = devops.calls.find(c => c.method === 'PATCH')!
  assert.deepEqual(patch.body, [
    { op: 'test', path: '/rev', value: 3 },
    { op: 'add', path: `/fields/${COLUMN_FIELD}`, value: 'Done' },
    { op: 'add', path: '/fields/System.State', value: 'Closed' },
  ])
  const board = unwrap(await worker.request('board', {})) as Board
  assert.equal(board.columns.find(c => c.name === 'Review')!.total.all, 0)
  assert.equal(board.columns.find(c => c.name === 'Done')!.total.all, 2)
  const done = unwrap(await worker.request('items', { column: 'Done', scope: 'all', count: 20 })) as Page
  assert.equal(done.items[0]!.id, 4)
})

test('hands an item to an open agent, and forgets it once it reaches the last column', async () => {
  const { worker, host } = await start()
  host.respond('workspace.readContext', { workspaceId: 'w1', branch: 'main', displayName: 'main', terminals: [] })
  host.respond('agents.list', { agents: [{ terminalId: 't1', title: 'Checkout', agent: 'claude', state: 'done', stateStartedAt: NOW }] })
  host.respond('terminal.sendText', { accepted: true })
  await worker.request('board', {})
  const to = { kind: 'agent', terminalId: 't1' } as const
  assert.deepEqual(await worker.request('item.send', { id: 4, to }), { ok: false, problem: { kind: 'missing', detail: '4' } })
  await worker.request('items', { column: 'Review', scope: 'all', count: 20 })
  assert.deepEqual(await worker.request('item.send', { id: 4, to }), { ok: true, value: null })
  const [typed] = host.callsOf('terminal.sendText') as { text: string }[]
  assert.match(typed!.text, /#4 "Work item 4" \(https:\/\/dev\.azure\.com\/acme\/Shop\/_workitems\/edit\/4\), on the board "Stories" of the team "Shop Team"\./)
  // A fresh read of the board keeps it.
  await worker.request('board', { fresh: true })
  assert.deepEqual((await worker.request('sent')).map(s => [s.id, s.board, s.title]), [[4, 'b1', 'Checkout']])
  await worker.request('items', { column: 'Review', scope: 'all', count: 20 })
  unwrap(await worker.request('item.move', { id: 4, column: 'Done' }))
  assert.deepEqual(await worker.request('sent'), [])
  assert.deepEqual(worker.posts.filter(p => p.event === 'sent').map(p => (p.payload as unknown[]).length), [1, 0])
  assert.deepEqual(host.refusals, [])
})

test('a card a session moved: the panel is told, and a read under way is not taken for the board after the move', async () => {
  const { worker, devops, api } = await start()
  await worker.request('board', {})
  const before = devops.calls.length
  const early = worker.request('board', { fresh: true })
  while (!devops.calls.slice(before).some(c => c.url.includes('/wiql'))) await new Promise(r => setImmediate(r))
  devops.items.find(i => i.id === 4)!.column = 'Done'
  api.onMoved()
  const late = worker.request('board', { fresh: true })
  await early
  assert.equal((unwrap(await late) as Board).columns.find(c => c.name === 'Done')!.total.all, 2)
  assert.equal(devops.calls.slice(before).filter(c => /\/boards\/b1/.test(c.url)).length, 2)
  // What was read after the move is what is kept.
  assert.equal((unwrap(await worker.request('items', { column: 'Review', scope: 'all', count: 20 })) as Page).total, 0)
  assert.deepEqual(worker.posts.filter(p => p.event === 'moved').length, 1)
  assert.match(api.file, /orca-azure-boards/)
})

test('refuses to move an item to a column that takes no item of its type', async () => {
  const { worker, devops } = await start()
  await worker.request('board', {})
  await worker.request('items', { column: 'Ready', scope: 'all', count: 20 })
  const refused = await worker.request('item.move', { id: 1, column: 'Review' })
  assert.deepEqual(refused, { ok: false, problem: { kind: 'refused', detail: 'type' } })
  assert.equal(devops.calls.filter(c => c.method === 'PATCH').length, 0)
})

test('a change made meanwhile is refused, not overwritten', async () => {
  const { worker, devops } = await start()
  await worker.request('board', {})
  await worker.request('items', { column: 'Doing', scope: 'all', count: 20 })
  devops.items.find(i => i.id === 2)!.rev = 9
  const refused = await worker.request('item.move', { id: 2, column: 'Review' })
  assert.deepEqual(refused, { ok: false, problem: { kind: 'refused', detail: 'The revision changed.' } })
})

test('signs in with a kept token when the Azure CLI gives none, and says so', async () => {
  const devops = fakeDevOps({ header: `Basic ${Buffer.from(':the-token').toString('base64')}` })
  const { worker } = await start({ cli: noCli, devops, secrets: { [TOKEN_KEY]: 'the-token' } })
  assert.deepEqual(await worker.request('connection'), { auth: 'pat', protection: 'os-keyring', place: PLACE })
  unwrap(await worker.request('board', {}))
})

test('without the CLI nor a token, asks to sign in', async () => {
  const { worker } = await start({ cli: noCli })
  assert.equal((await worker.request('connection')).auth, 'none')
  assert.deepEqual(await worker.request('board', {}), { ok: false, problem: { kind: 'auth', detail: 'none' } })
})

test('keeps a token only once Azure DevOps takes it', async () => {
  const devops = fakeDevOps({ header: `Basic ${Buffer.from(':good').toString('base64')}` })
  const { worker, host } = await start({ cli: noCli, devops })
  assert.deepEqual(await worker.request('token.save', { organization: 'https://dev.azure.com/acme/', token: 'bad' }), { ok: false, problem: { kind: 'auth', detail: 'pat' } })
  assert.equal(host.data().secrets[TOKEN_KEY], undefined)
  assert.deepEqual(await worker.request('token.save', { organization: 'acme', token: ' good ' }), { ok: true, value: null })
  assert.equal(host.data().secrets[TOKEN_KEY], 'good')
  assert.equal((await worker.request('connection')).auth, 'pat')
  await worker.request('token.forget')
  assert.equal(host.data().secrets[TOKEN_KEY], undefined)
})

test('lists organizations, projects, teams and boards to pick from', async () => {
  const { worker } = await start()
  assert.deepEqual(await worker.request('organizations'), { ok: true, value: ['acme', 'zeta'] })
  assert.deepEqual(await worker.request('projects', { organization: 'acme' }), { ok: true, value: ['Shop'] })
  // The person belongs to no team: every team is offered.
  assert.deepEqual(await worker.request('teams', { organization: 'acme', project: 'Shop' }), { ok: true, value: ['Shop Team', 'Ops'] })
  assert.deepEqual(await worker.request('boards', PLACE), { ok: true, value: [{ id: 'b1', name: 'Stories' }, { id: 'b2', name: 'Features' }] })
})

test('shows another board once picked, and refuses a place that names none', async () => {
  const { worker, host } = await start()
  assert.deepEqual(await worker.request('place.set', { ...PLACE, team: ' ' }), { ok: false, problem: { kind: 'refused', detail: 'place' } })
  unwrap(await worker.request('place.set', { ...PLACE, organization: 'https://dev.azure.com/acme', board: 'b2' }))
  assert.deepEqual(host.data().storage[PLACE_KEY], { ...PLACE, board: 'b2' })
  const board = unwrap(await worker.request('board', {})) as Board
  assert.equal(board.name, 'Features')
})

test('without a place, says no board is chosen', async () => {
  const { worker } = await start({ storage: {} })
  assert.deepEqual(await worker.request('board', {}), { ok: false, problem: { kind: 'missing', detail: 'place' } })
})

test('opens an item in Orca’s browser, in the focused workspace', async () => {
  const open = async (options: { workspaceId?: string; browser?: Ran }) => {
    const { worker, ran } = await start(options)
    const [item] = (unwrap(await worker.request('items', { column: 'Doing', scope: 'all', count: 1 })) as Page).items
    return { item: item!, got: await worker.request('item.open', { id: item!.id }), args: ran.find(r => r[1] === 'browser')?.slice(1) }
  }
  const tree = await open({ workspaceId: 'r1::/shop' })
  assert.deepEqual(tree.got, { ok: true, value: null })
  assert.deepEqual(tree.args, ['browser', 'tab', 'create', '--url', tree.item.url, '--worktree', 'id:r1::/shop', '--focus', '--json'])
  assert.equal((await open({ workspaceId: 'folder:f1' })).args?.[6], 'folder:f1')
  const none = await open({})
  assert.deepEqual(none.got, { ok: false, problem: { kind: 'orca', detail: 'noWorkspace' } })
  assert.equal(none.args, undefined)
  const refused = await open({ workspaceId: 'r1::/shop', browser: { code: 1, stdout: '', stderr: 'no window', isMissing: false } })
  assert.deepEqual(refused.got, { ok: false, problem: { kind: 'orca', detail: 'no window' } })
})

const talk = (count: number) => Array.from({ length: count }, (_, i) => ({ id: i + 1, text: `c${i + 1}`, format: 'markdown' as const, by: i % 2 ? ADA : GRACE, at: NOW - (count - i) * DAY }))

test('opens an item and a comment’s link once the rows were forgotten; nothing but a web address', async () => {
  const { worker, ran } = await start({ workspaceId: 'r1::/shop' })
  await worker.request('board', { fresh: true })
  const opened = () => ran.filter(r => r[1] === 'browser').map(r => r[5])
  assert.deepEqual(await worker.request('item.open', { id: 2 }), { ok: true, value: null })
  assert.deepEqual(await worker.request('link.open', { url: 'https://example.com/a b' }), { ok: true, value: null })
  assert.deepEqual(opened(), ['https://dev.azure.com/acme/Shop/_workitems/edit/2', urlArgument('https://example.com/a%20b')])
  for (const url of ['file:///etc/passwd', 'javascript:alert(1)', '--help', 'https://']) assert.equal((await worker.request('link.open', { url }) as { ok: boolean }).ok, false)
  assert.equal(opened().length, 2)
  assert.deepEqual(await worker.request('item.open', { id: 999 }), { ok: false, problem: { kind: 'missing', detail: '999' } })
})

test('an item carries its comment count and the fields of its form', async () => {
  const items = sampleItems().map(i => (i.id === 2 ? { ...i, mode: 'Plan' } : i))
  const { worker } = await start({ devops: fakeDevOps({ items, comments: { 2: talk(3) } }) })
  const page = unwrap(await worker.request('items', { column: 'Doing', scope: 'all', count: 5 })) as Page
  const item = page.items.find(i => i.id === 2)!
  assert.equal(item.comments, 3)
  assert.deepEqual(item.fields, [{ name: 'Custom.Mode', label: 'Mode', isDate: false, value: 'Plan' }])
  assert.deepEqual(page.items.find(i => i.id === 3)!.fields, [])
})

test('reads the newest comments, across the pages Azure DevOps gives', async () => {
  const { worker, devops } = await start({ devops: fakeDevOps({ comments: { 2: talk(7) }, commentsPage: 2 }) })
  const got = unwrap(await worker.request('item.comments', { id: 2, count: 5 })) as Comments
  assert.equal(got.total, 7)
  assert.deepEqual(got.comments.map(c => c.id), [7, 6, 5, 4, 3])
  assert.deepEqual(got.comments[1], { id: 6, author: 'Ada Lovelace', authorId: ADA, isMine: true, at: NOW - 2 * DAY, html: '<p>c6</p>' })
  assert.equal(got.comments[0]!.isMine, false)
  const all = unwrap(await worker.request('item.comments', { id: 2, count: 50 })) as Comments
  assert.equal(all.comments.length, 7)
  // Who is signed in is asked once.
  assert.equal(devops.calls.filter(c => c.url.includes('connectionData')).length, 1)
})

test('publishes a comment in Markdown, its mentions as Azure DevOps stores them', async () => {
  const { worker, devops } = await start()
  await worker.request('items', { column: 'Doing', scope: 'all', count: 5 })
  assert.deepEqual(await worker.request('item.comment', { id: 2, text: ' @Grace Hopper **done** ', mentions: [{ id: GRACE, name: 'Grace Hopper' }] }), { ok: true, value: null })
  const posts = devops.calls.filter(c => c.method === 'POST' && c.url.includes('/comments'))
  assert.equal(posts.length, 1)
  assert.deepEqual(posts[0]!.body, { text: `@<${GRACE}> **done**` })
  assert.equal(new URL(posts[0]!.url).searchParams.get('format'), 'markdown')
  assert.equal((unwrap(await worker.request('item.comments', { id: 2, count: 5 })) as Comments).total, 1)
  // The row's count follows.
  assert.equal((unwrap(await worker.request('items', { column: 'Doing', scope: 'all', count: 5 })) as Page).items.find(i => i.id === 2)!.comments, 1)
  assert.deepEqual(await worker.request('item.comment', { id: 2, text: '  ', mentions: [] }), { ok: false, problem: { kind: 'refused', detail: 'empty' } })
  assert.equal(devops.calls.filter(c => c.method === 'POST' && c.url.includes('/comments')).length, 1)
})

test('finds the people a comment can mention', async () => {
  const { worker, devops } = await start()
  assert.deepEqual(unwrap(await worker.request('people', { query: 'ada' })) as Person[], [{ id: ADA, name: 'Ada Lovelace', mail: 'ada@example.com' }])
  const after = devops.calls.length
  assert.deepEqual(unwrap(await worker.request('people', { query: ' ' })), [])
  assert.equal(devops.calls.length, after)
})

test('an address for a Windows batch file: what may be decoded is', () => {
  assert.equal(urlArgument('https://dev.azure.com/acme/My%20Shop/%C3%A9', 'win32'), 'https://dev.azure.com/acme/My Shop/é')
  assert.equal(urlArgument('https://example.com/a%2Fb', 'win32'), 'https://example.com/a%2Fb')
  assert.equal(urlArgument('https://example.com/%E9', 'win32'), 'https://example.com/%E9')
  assert.equal(urlArgument('https://example.com/a%20b', 'linux'), 'https://example.com/a%20b')
})

test('small helpers', () => {
  assert.equal(colourOf('CC293D'), '#cc293d')
  assert.equal(colourOf(undefined), '#808080')
  assert.equal(colourOf('red'), '#808080')
  assert.ok(isPlace(PLACE))
  assert.ok(!isPlace({ ...PLACE, board: 3 }))
  const sprint = { name: 'S', attributes: { startDate: new Date(NOW - DAY).toISOString(), finishDate: new Date(NOW - DAY).toISOString() } }
  // A sprint whose last day is yesterday has ended.
  assert.equal(sprintOf(sprint, NOW + DAY), null)
  assert.equal(sprintOf(sprint, NOW - DAY / 2), 'S')
  assert.equal(sprintOf(null, NOW), null)
})
