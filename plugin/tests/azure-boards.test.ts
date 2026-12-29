import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'

import { API_VERSION, TOKEN_HEADER } from '../hooks/api'
import { DESCRIPTION_MAX, boardText, cardFrom, columnNamed, instruction, isCard, isResume, movePatch, withCard } from '../hooks/rules'
import type { Card, RawBoard, RawItem } from '../hooks/rules'

const NOW = 1_800_000_000_000
const COLUMN = 'WEF_0A_Kanban.Column'
const DONE = 'WEF_0A_Kanban.Column.Done'
const PROMPT = 'Work on the Azure DevOps work item #42 "Export the report" (https://dev.azure.com/acme/My%20Shop/_workitems/edit/42), on the board "Stories" of the team "Shop Team". Read its description, its acceptance criteria and its comments first.'
const CARD: Card = { id: 42, title: 'Export the report', organization: 'acme', project: 'My Shop', team: 'Shop Team', board: 'Stories', column: null }

const boardOf = (over: Partial<RawBoard> = {}): RawBoard => ({
  columns: [
    { name: 'Backlog', description: null, isSplit: null, stateMappings: { Bug: 'New', Story: 'New' } },
    { name: 'Doing', description: 'Someone works on it.\nIts branch exists.', isSplit: null, stateMappings: { Bug: 'Active', Story: 'Active' } },
    { name: 'Review', description: '', isSplit: null, stateMappings: { Bug: 'Active', Story: 'Active' } },
    { name: 'Spec', isSplit: null, stateMappings: { Story: 'Active' } },
    { name: 'Done', isSplit: null, stateMappings: { Bug: 'Closed', Story: 'Closed' } },
  ],
  fields: { columnField: { referenceName: COLUMN }, doneField: { referenceName: DONE } },
  ...over,
})
const itemOf = (column: string, over: Record<string, unknown> = {}): RawItem => ({ id: 42, rev: 7, fields: { 'System.WorkItemType': 'Bug', 'System.State': 'Active', 'System.AssignedTo': { displayName: 'Ada' }, [COLUMN]: column, ...over } })

// ---- The rules ----

test('the panel’s prompt names the card; any other prompt names none', () => {
  expect(cardFrom(PROMPT)).toEqual(CARD)
  expect(cardFrom(`${PROMPT} Then act on comment 9 by Grace: do what it asks.`)).toEqual(CARD)
  for (const other of ['', 'fix the bug', `Look: ${PROMPT}`, PROMPT.replace('#42', '#43'), PROMPT.replace(', on the board "Stories" of the team "Shop Team"', ''), PROMPT.replace('%20', '%ZZ')]) expect(cardFrom(other)).toBeNull()
})

test('a card handed again is kept once, with the column known; another one is added', () => {
  const known = { ...CARD, column: 'Doing' }
  expect(withCard([known], CARD)).toEqual([known])
  expect(withCard([known], { ...CARD, board: 'Bugs' })).toEqual([{ ...CARD, board: 'Bugs' }])
  expect(withCard([known], { ...CARD, id: 43 }).map(c => c.id)).toEqual([42, 43])
  expect([isCard(known), isCard(CARD), isCard({ ...CARD, board: 3 }), isCard(null)]).toEqual([true, true, false, false])
})

test('the instruction names the cards, and what the last column asks for', () => {
  expect(instruction([CARD])).toContain('#42 "Export the report" (board "Stories", team "Shop Team")')
  expect(instruction([CARD])).toContain('deployment to production')
})

test('the board reads as its columns in order, with what the team wrote of them', () => {
  const text = boardText(CARD, boardOf(), itemOf('Doing'))
  expect(text).toContain('#42, a Bug assigned to Ada, is in "Doing".')
  expect(text.split('\n').slice(1)).toEqual(['1. Backlog', '2. Doing (the card is here)', '   Someone works on it.', '   Its branch exists.', '3. Review', '4. Spec (takes no Bug)', '5. Done'])
  const long = boardOf({ columns: [{ name: 'Doing', description: 'x'.repeat(DESCRIPTION_MAX + 1), isSplit: null, stateMappings: {} }] })
  expect(boardText(CARD, long, itemOf(''))).toContain('x [cut]')
  expect(boardText(CARD, long, itemOf(''))).toContain('is in no column of this board')
})

test('a column is found by its exact name first, then by the only one that reads the same', () => {
  const board = boardOf({ columns: ['Doing', 'doing', 'Done'].map(name => ({ name, isSplit: null, stateMappings: {} })) })
  expect(columnNamed(board, 'doing')?.name).toBe('doing')
  expect(columnNamed(board, ' DONE ')?.name).toBe('Done')
  expect(columnNamed(board, 'DOING')).toBeUndefined()
  expect(columnNamed(board, 'Nowhere')).toBeUndefined()
})

test('a move tests the revision, then sets the column, the state when it differs, and the half of a split column', () => {
  const board = boardOf()
  const to = (name: string) => board.columns.find(c => c.name === name)!
  const rev = { op: 'test', path: '/rev', value: 7 }
  expect(movePatch(board, itemOf('Doing'), to('Review'))).toEqual([rev, { op: 'add', path: `/fields/${COLUMN}`, value: 'Review' }])
  expect(movePatch(board, itemOf('Doing'), to('Done'))).toEqual([rev, { op: 'add', path: `/fields/${COLUMN}`, value: 'Done' }, { op: 'add', path: '/fields/System.State', value: 'Closed' }])
  expect(movePatch(board, itemOf('Doing'), to('Spec'))).toBeNull()
  const split = boardOf({ columns: board.columns.map(c => ({ ...c, isSplit: c.name === 'Doing' })) })
  expect(movePatch(split, itemOf('Doing'), to('Review'))?.at(-1)).toEqual({ op: 'add', path: `/fields/${DONE}`, value: false })
})

// ---- The hooks ----

const TOOL_NAME = 'mcp__azure-boards__move_card'

/** The engine, Azure DevOps, the Azure CLI and the panel beneath the mod. */
const world = (on: On, given: { store?: Record<string, unknown> } = {}) => {
  const now = {
    session: 's1',
    item: itemOf('Doing'),
    /** What a move changes besides the column. */
    rules: {} as Record<string, unknown>,
    /** How Azure DevOps answers a PATCH it does not take. */
    refusal: null as { status: number; message: string } | null,
    az: { exitCode: 0, stdout: JSON.stringify({ accessToken: 'cli-token', expires_on: NOW / 1000 + 3600 }) },
    /** The tokens Azure DevOps no longer takes. */
    revoked: false,
    panel: { version: API_VERSION, port: 41234, token: 'secret' } as object | null,
    /** The rows of the conversation are gone, as after a compaction. */
    isForgotten: false,
  }
  const store: Record<string, unknown> = { ...given.store }
  const requests: { method: string; url: string; headers: Record<string, string>; body: unknown }[] = []
  const ran: string[] = []
  const tools: string[] = []
  const logged: string[] = []
  const session = mock.session(on)
  const clock = mock.clock(on, { now: NOW })
  on('store.get', (_, e) => ({ value: store[e.key] }) as never)
  on('store.set', (_, e) => ((store[e.key] = JSON.parse(JSON.stringify(e.value))), { value: undefined }) as never)
  on('store.keys', () => ({ value: Object.keys(store) }) as never)
  on('store.delete', (_, e) => (delete store[e.key], { value: undefined }) as never)
  on('env.get', (_, e) => ({ value: ({ HOME: '/home/me', USERPROFILE: '/home/me' } as Record<string, string>)[e.name] }) as never)
  on('fs.read', (_, e) => {
    if (!e.path.replaceAll('\\', '/').endsWith('/home/me/.cache/orca-azure-boards/api.json') || !now.panel) throw new Error('ENOENT')
    return { value: JSON.stringify(now.panel) } as never
  })
  on('process.run', (_, e) => (ran.push(e.argv.join(' ')), { value: { stderr: 'a detail not to repeat', isStdoutTruncated: false, isStderrTruncated: false, ...now.az } }) as never)
  on('http.fetch', (_, e) => {
    const { method = 'GET', headers = {}, body } = e.init ?? {}
    requests.push({ method, url: e.url, headers, body: body ? JSON.parse(String(body)) : undefined })
    const answer = (status: number, given?: unknown) => ({ value: { status, ok: status < 300, headers: {}, text: given === undefined ? '' : JSON.stringify(given) } }) as never
    if (e.url.startsWith('http://127.0.0.1')) return answer(204)
    if (now.revoked) return answer(401)
    if (e.url.includes('/work/boards/')) return answer(200, boardOf())
    if (method === 'GET') return answer(200, now.item)
    if (now.refusal) return answer(now.refusal.status, { message: now.refusal.message })
    const fields = Object.fromEntries((JSON.parse(String(body)) as { op: string; path: string; value: unknown }[]).filter(o => o.op === 'add').map(o => [o.path.slice('/fields/'.length), o.value]))
    now.item = { ...now.item, rev: now.item.rev + 1, fields: { ...now.item.fields, ...fields, ...now.rules } }
    return answer(200, now.item)
  })
  on('session.id', () => ({ value: now.session }) as never)
  on('session.messages', () => ({ value: now.isForgotten ? { deny: 'no such row' } : [] }) as never)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('prompt.submit', (_, e) => ({ text: e.text }))
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('turn.complete', () => ({ text: '' }))
  on('tool.register', (_, e) => (tools.push(e.name), { value: { tool: `mcp__azure-boards__${e.name}` } }) as never)
  on('ui.log', (_, e) => (logged.push(e.text), { value: undefined }) as never)
  const told = () => session.appended().map(r => (r.message.content[0] as unknown as { text: string }).text)
  const patches = () => requests.filter(r => r.method === 'PATCH')
  const signals = () => requests.filter(r => r.url.startsWith('http://127.0.0.1'))
  return { now, store, requests, ran, tools, logged, clock, told, patches, signals }
}

const start = ($: any) => $.session.start({ cwd: '/work/shop', surface: 'terminal', isInteractive: true })
const say = async ($: any, text: string) => {
  await $.prompt.submit({ text, origin: { kind: 'composer' }, wait: false })
  await $.turn.start({ text, turnId: 't1' })
}
const use = async ($: any, input: object): Promise<string> => JSON.stringify(await $.tool.call({ tool: TOOL_NAME, ...input }))

test('a session not launched from the panel is left as it is', async ($, on) => {
  const w = world(on)
  await start($)
  await say($, 'fix the bug')
  expect([w.told(), w.tools, w.requests, w.ran, Object.keys(w.store)]).toEqual([[], [], [], [], []])
})

test('a launch from the panel gives the tool and tells once; a compaction tells it again', async ($, on) => {
  const w = world(on)
  await start($)
  await say($, PROMPT)
  await say($, 'go on')
  expect(w.tools).toEqual(['move_card'])
  expect(w.told()).toEqual([instruction([CARD])])
  w.now.isForgotten = true
  await $.turn.start({ text: '', turnId: 't2', agentId: 'a1' } as never)
  expect(w.told()).toHaveLength(1)
  await $.turn.complete({ answer: '', durationMs: 5, isAborted: false, turnId: 't2', reason: 'answer' } as never)
  w.now.isForgotten = false
  await say($, 'go on')
  expect(w.told()).toHaveLength(2)
  expect(w.logged).toEqual([])
})

test('reads the board, then moves the card and tells the panel', async ($, on) => {
  const w = world(on)
  await start($)
  await say($, PROMPT)
  const early = await use($, { item: 42, column: 'Review' })
  expect(early).toContain('Nothing moved: read the board first')
  expect(early).toContain('2. Doing (the card is here)')
  expect([w.patches(), w.signals()]).toEqual([[], []])
  expect(await use($, { item: 42, column: 'review' })).toContain('Moved #42 from \\"Doing\\" to \\"Review\\".')
  expect(w.patches()).toEqual([
    {
      method: 'PATCH',
      url: 'https://dev.azure.com/acme/My%20Shop/_apis/wit/workitems/42?api-version=7.1',
      headers: { Authorization: 'Bearer cli-token', Accept: 'application/json', 'Content-Type': 'application/json-patch+json' },
      body: [{ op: 'test', path: '/rev', value: 7 }, { op: 'add', path: `/fields/${COLUMN}`, value: 'Review' }],
    },
  ])
  expect(w.signals()).toMatchObject([{ method: 'POST', url: 'http://127.0.0.1:41234/v1/moved', headers: { [TOKEN_HEADER]: 'secret' } }])
  expect(w.requests[0]?.url).toBe('https://dev.azure.com/acme/My%20Shop/Shop%20Team/_apis/work/boards/Stories?api-version=7.1')
  // The CLI is asked once for its token.
  expect(w.ran).toHaveLength(1)
  expect(w.ran[0]).toContain('az account get-access-token')
  expect(await use($, { item: 42, column: 'Review' })).toContain('already in')
  expect(await use($, { item: 42, column: 'Done' })).toContain('to \\"Done\\"')
})

test('a card someone moved meanwhile stays where they put it, until the agent decides again', async ($, on) => {
  const w = world(on)
  await start($)
  await say($, PROMPT)
  await use($, { item: 42 })
  w.now.item = itemOf('Backlog')
  expect(await use($, { item: 42, column: 'Review' })).toContain('someone moved the card from \\"Doing\\" to \\"Backlog\\"')
  expect(w.patches()).toHaveLength(0)
  expect(await use($, { item: 42, column: 'Review' })).toContain('Moved #42 from \\"Backlog\\"')
})

test('says what Azure DevOps refuses, and moves nothing', async ($, on) => {
  const w = world(on)
  await start($)
  await say($, PROMPT)
  await use($, { item: 42 })
  w.now.refusal = { status: 400, message: 'TF401320: Rule Error for field Assigned To.' }
  expect(await use($, { item: 42, column: 'Review' })).toContain('The card did not move: Azure DevOps refused: TF401320')
  expect(await use($, { item: 42, column: 'Nowhere' })).toContain('has no column')
  expect(await use($, { item: 42, column: 'Spec' })).toContain('takes no Bug')
  expect(await use($, { item: 43 })).toContain('not launched for #43')
  expect(await use($, { item: 42, column: 'Review', agentId: 'a1' })).toContain('subagent')
  expect(w.signals()).toEqual([])
})

test('says when a move takes the card from the one who had it', async ($, on) => {
  const w = world(on)
  await start($)
  await say($, PROMPT)
  await use($, { item: 42 })
  w.now.rules = { 'System.AssignedTo': undefined }
  expect(await use($, { item: 42, column: 'Review' })).toContain('Ada before, nobody now')
})

test('a move is done with the panel closed', async ($, on) => {
  const w = world(on)
  w.now.panel = null
  await start($)
  await say($, PROMPT)
  await use($, { item: 42 })
  expect(await use($, { item: 42, column: 'Review' })).toContain('Moved #42')
  expect(w.signals()).toEqual([])
})

test('without a sign-in, says what the person has to do, and repeats nothing of what the CLI printed', async ($, on) => {
  const w = world(on)
  // A token of an earlier test may still be kept.
  w.now.revoked = true
  w.now.az = { exitCode: 1, stdout: 'half a token' }
  await start($)
  await say($, PROMPT)
  const said = await use($, { item: 42 })
  expect(said).toContain('az login')
  expect(said).not.toContain('detail not to repeat')
  expect(said).not.toContain('half a token')
})

test('a refused token is asked for again once', async ($, on) => {
  const w = world(on)
  w.now.revoked = true
  await start($)
  await say($, PROMPT)
  expect(await use($, { item: 42 })).toContain('refused the account')
  expect(w.requests).toHaveLength(2)
})

// session.load answers an id only the engine mints: the kit cannot raise it, so its rule is checked alone.
test('a load of an id alone resumes; one with rows, or with none, goes on from the conversation left', () => {
  expect(isResume({ id: 's1' })).toBe(true)
  for (const e of [{ id: 's1', messages: [{}] }, { messages: [{}] }, { messages: [] }, {}]) expect(isResume(e)).toBe(false)
})

test('a resumed conversation finds its card, and a clear carries it on', async ($, on) => {
  const known = { ...CARD, column: 'Doing' }
  const w = world(on, { store: { 'cards:s1': { cards: [known], told: 'row', at: NOW }, 'cards:old': { cards: [CARD], told: null, at: 1 } } })
  await start($)
  expect(w.tools).toEqual(['move_card'])
  await say($, 'go on')
  expect(w.told()).toEqual([])
  expect(await use($, { item: 42, column: 'Review' })).toContain('Moved #42')
  expect(Object.keys(w.store)).toEqual(['cards:s1'])
  w.now.session = 's2'
  await say($, 'Implement the plan')
  expect(w.told()).toEqual([instruction([CARD])])
  expect(Object.keys(w.store)).toEqual(['cards:s1', 'cards:s2'])
})
