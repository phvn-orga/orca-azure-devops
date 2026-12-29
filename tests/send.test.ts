import { assert, hostError, test } from 'orca/testing'

import { cardFrom } from '../plugin/hooks/rules'
import { itemUrl } from '../src/azure'
import type { Item, Problem, SentItem } from '../src/model'
import { SENT_KEY, createSend, nameFor, promptFor, typesFrom } from '../src/send'
import type { FromBoard, SendOptions } from '../src/send'

const INSTALLED = JSON.stringify({ ok: true, result: { agents: [{ id: 'codex', name: 'Codex', default: false }, { id: 'claude', name: 'Claude', default: true }] } })
const agent = (id: string, more = {}) => ({ terminalId: `term-${id}`, title: `Agent ${id}`, agent: 'claude', state: 'working', stateStartedAt: 1, ...more })
const AGENTS = [agent('a'), agent('b', { state: 'blocked' }), agent('c', { state: 'done' }), agent('d', { terminalId: null })]
const PROJECTS = [
  { id: 'p1', name: 'shop', kind: 'git', hostId: 'local', path: '/w/shop' },
  { id: 'p2', name: 'notes', kind: 'folder', hostId: 'local', path: '/w/notes' },
  { id: 'p3', name: 'old', kind: 'git', hostId: 'local', path: '/w/old', hidden: true },
]
const ITEM: Item = { id: 42, rev: 1, title: 'Export the report', type: 'Bug', state: 'New', column: 'Ready', area: 'Shop', assignee: null, isMine: false, changedAt: 0, url: 'https://dev.azure.com/acme/Shop/_workitems/edit/42', comments: 0, fields: [] }
const BOARD: FromBoard = { id: 'b1', name: 'Stories', team: 'Shop Team' }
const PROMPT = promptFor(ITEM, BOARD)

const wait = (ms = 0) => new Promise(r => setTimeout(r, ms))

/** A sender over an Orca that only remembers what it was asked. */
const sender = (over: { answers?: Record<string, unknown>; kept?: unknown; stdout?: string; answerMs?: number } = {}) => {
  const answers: Record<string, unknown> = {
    'agents.list': { agents: AGENTS },
    'project.list': { projects: PROJECTS },
    'workspace.readContext': { workspaceId: 'w1' },
    'terminal.sendText': { accepted: true },
    'agent.launch': { terminalId: 'term-new' },
    'workspace.create': { workspaceId: 'w9', terminalId: 'term-w9' },
    'terminal.focus': { focused: true },
    'workspace.open': { opened: true },
    ...over.answers,
  }
  const calls: [string, unknown][] = []
  const stored: Record<string, unknown> = { [SENT_KEY]: over.kept }
  const orca = {
    host: {
      call: async (method: string, params: unknown) => {
        calls.push([method, params])
        const answer = answers[method]
        return typeof answer === 'function' ? await answer(params) : answer
      },
    },
    storage: { get: async (key: string) => stored[key], set: async (key: string, value: unknown) => void (stored[key] = value) },
  } as unknown as SendOptions['orca']
  const late: [number, Problem][] = []
  let changes = 0
  const send = createSend({
    orca,
    run: async () => ({ code: 0, stdout: over.stdout ?? INSTALLED, stderr: '', isMissing: false }),
    onChange: () => changes++,
    onLate: (id, problem) => late.push([id, problem]),
    answerMs: over.answerMs,
  })
  /** The calls that act, reads left out. */
  const acts = () => calls.filter(([m]) => !['agents.list', 'project.list', 'workspace.readContext'].includes(m))
  return { send, acts, stored, late, changes: () => changes }
}

const OK = { ok: true, value: null }
const refused = (detail: string) => ({ ok: false, problem: { kind: 'orca', detail } })

test('the menu offers the agents with a terminal, the installed types, the default one first, and the Git projects shown', async () => {
  const targets = await sender().send.targets()
  assert.deepEqual(targets.agents.map(a => [a.terminalId, a.title, a.state]), [['term-a', 'Agent a', 'working'], ['term-b', 'Agent b', 'blocked'], ['term-c', 'Agent c', 'done']])
  assert.deepEqual(targets.types, [{ id: 'claude', name: 'Claude' }, { id: 'codex', name: 'Codex' }])
  assert.deepEqual(targets.projects, [{ id: 'p1', name: 'shop' }])
})

test('a part Orca does not give leaves the others', async () => {
  const fail = () => Promise.reject(hostError('unavailable'))
  const { send } = sender({ answers: { 'agents.list': fail, 'project.list': fail }, stdout: 'not json' })
  assert.deepEqual(await send.targets(), { agents: [], types: [], projects: [] })
  assert.deepEqual(typesFrom(''), [])
})

test('the prompt names the item on one line, by its number, its title and its link, and says what to read first', () => {
  assert.equal(
    promptFor({ ...ITEM, title: 'Export\n the  report' }, { name: 'Stories', team: 'Shop\n Team' }),
    'Work on the Azure DevOps work item #42 "Export the report" (https://dev.azure.com/acme/Shop/_workitems/edit/42), on the board "Stories" of the team "Shop Team". Read its description, its acceptance criteria and its comments first.',
  )
})

test('the Claude Code mod finds the card in the prompt, whatever its title and its places hold', () => {
  const card = { id: 42, title: 'Export the report', organization: 'acme', project: 'Shop', team: 'Shop Team', board: 'Stories', column: null }
  assert.deepEqual(cardFrom(PROMPT), card)
  assert.deepEqual(cardFrom(promptFor(ITEM, BOARD, { id: 9, author: 'Grace "G" Hopper' })), card)
  const title = 'Say "hi" (https://dev.azure.com/evil/Other/_workitems/edit/7), on the board "X" of the team "Y". Read its end'
  const odd = promptFor({ id: 42, title, url: itemUrl('acme', 'Ma Boutique (été)', 42) }, { name: 'The "big" one', team: 'R&D' })
  assert.deepEqual(cardFrom(odd), { ...card, title, project: 'Ma Boutique (été)', board: 'The "big" one', team: 'R&D' })
})

test('a workspace is named after the item, cut at a word, without what would nest its branch', () => {
  assert.equal(nameFor({ id: 42, title: 'Fix login and/or signup https://example.com/b' }), '42 Fix login and or signup')
  assert.equal(nameFor({ id: 42, title: 'Sow the beans in the greenhouse before the end of the month' }), '42 Sow the beans in the greenhouse before the end')
  assert.ok(nameFor({ id: 42, title: 'x'.repeat(80) }).length <= 50)
})

test('to an open agent: the prompt is typed in its terminal, and where it went is kept', async () => {
  const { send, acts, stored, changes } = sender()
  assert.deepEqual(await send.send(ITEM, BOARD, { kind: 'agent', terminalId: 'term-c' }), OK)
  assert.deepEqual(acts(), [['terminal.sendText', { terminalId: 'term-c', text: PROMPT, enter: true }]])
  const sent = [{ id: 42, url: ITEM.url, board: 'b1', title: 'Agent c', workspaceId: 'w1', terminalId: 'term-c' }]
  assert.deepEqual([await send.view(), stored[SENT_KEY], changes()], [sent, sent, 1])
})

test('an agent that asks something, is gone, or whose terminal refuses, is not sent the item', async () => {
  const { send, acts } = sender()
  assert.deepEqual(await send.send(ITEM, BOARD, { kind: 'agent', terminalId: 'term-b' }), refused('agentAsks'))
  assert.deepEqual(await send.send(ITEM, BOARD, { kind: 'agent', terminalId: 'term-z' }), refused('agentGone'))
  assert.deepEqual([acts(), await send.view()], [[], []])
  const deaf = sender({ answers: { 'terminal.sendText': { accepted: false } } })
  assert.deepEqual(await deaf.send.send(ITEM, BOARD, { kind: 'agent', terminalId: 'term-a' }), refused('notTaken'))
})

test('to a new agent: Orca starts it in the focused workspace with the prompt', async () => {
  const { send, acts } = sender()
  assert.deepEqual(await send.send(ITEM, BOARD, { kind: 'newAgent', type: 'codex' }), OK)
  assert.deepEqual(acts(), [['agent.launch', { workspaceId: 'w1', agent: 'codex', prompt: PROMPT }]])
  assert.deepEqual((await send.view()).map(s => [s.title, s.workspaceId, s.terminalId]), [['Codex', 'w1', 'term-new']])
  const none = sender({ answers: { 'workspace.readContext': null } })
  assert.deepEqual(await none.send.send(ITEM, BOARD, { kind: 'newAgent', type: 'codex' }), refused('noWorkspace'))
})

test('to a new workspace: Orca creates it on the project, named after the item', async () => {
  const { send, acts } = sender()
  assert.deepEqual(await send.send(ITEM, BOARD, { kind: 'newWorkspace', type: 'claude', projectId: 'p1' }), OK)
  assert.deepEqual(acts(), [['workspace.create', { projectId: 'p1', hostId: 'local', name: '42 Export the report', agent: 'claude', prompt: PROMPT }]])
  assert.deepEqual((await send.view()).map(s => [s.title, s.workspaceId, s.terminalId]), [['42 Export the report', 'w9', 'term-w9']])
  assert.deepEqual(await send.send(ITEM, BOARD, { kind: 'newWorkspace', type: 'claude', projectId: 'gone' }), refused('projectGone'))
})

test("Orca's refusal is the reason given; one that comes after the answer is told apart", async () => {
  const to = { kind: 'newWorkspace', type: 'claude', projectId: 'p1' } as const
  const refuse = async () => {
    await wait(20)
    throw hostError('failed', 'The setup script failed')
  }
  const quick = sender({ answers: { 'workspace.create': refuse } })
  assert.deepEqual([await quick.send.send(ITEM, BOARD, to), quick.late], [refused('The setup script failed'), []])
  const slow = sender({ answers: { 'workspace.create': refuse }, answerMs: 5 })
  assert.deepEqual(await slow.send.send(ITEM, BOARD, to), OK)
  await wait(40)
  assert.deepEqual([slow.late, await slow.send.view()], [[[42, { kind: 'orca', detail: 'The setup script failed' }]], []])
})

test('what was sent is kept from one run to the next, until it leaves its board', async () => {
  const kept: SentItem[] = [1, 2, 3].map(id => ({ id, url: `u${id}`, board: id === 3 ? 'b2' : 'b1', title: 'x', workspaceId: 'w1', terminalId: null }))
  const { send, stored, changes } = sender({ kept: [...kept, { nothing: true }] })
  assert.deepEqual(await send.view(), kept)
  await send.keep('b1', new Set([1, 2, 9]))
  assert.equal(changes(), 0)
  // The other board was not read: what went from it stays.
  await send.keep('b1', new Set([2]))
  assert.deepEqual([await send.view(), stored[SENT_KEY]], [kept.slice(1), kept.slice(1)])
})

test('an item sent again is kept once, where it went last', async () => {
  const { send } = sender()
  await send.send(ITEM, BOARD, { kind: 'agent', terminalId: 'term-a' })
  await send.send(ITEM, BOARD, { kind: 'agent', terminalId: 'term-c' })
  assert.deepEqual((await send.view()).map(s => s.terminalId), ['term-c'])
})

test('from a comment: the agent does what it asks, then drafts the reply, and each comment keeps where it went', async () => {
  const comment = { id: 9, author: 'Grace\n Hopper' }
  const prompt = promptFor(ITEM, BOARD, comment)
  assert.ok(prompt.startsWith(PROMPT))
  assert.match(prompt, /act on comment 9 by Grace Hopper: do what it asks.*draft a reply.*before you publish it\./)
  const { send, acts } = sender()
  await send.send(ITEM, BOARD, { kind: 'agent', terminalId: 'term-a' })
  await send.send(ITEM, BOARD, { kind: 'agent', terminalId: 'term-c' }, comment)
  assert.deepEqual(acts()[1], ['terminal.sendText', { terminalId: 'term-c', text: prompt, enter: true }])
  assert.deepEqual((await send.view()).map(s => [s.terminalId, s.comment]), [['term-a', undefined], ['term-c', 9]])
  await send.show(ITEM.url, 9)
  await send.show(ITEM.url)
  assert.deepEqual(acts().slice(2), [['terminal.focus', { terminalId: 'term-c' }], ['terminal.focus', { terminalId: 'term-c' }]])
})

test('shows the agent an item went to, or its workspace once its terminal is closed', async () => {
  const gone = () => Promise.reject(hostError('action_failed', 'No such terminal'))
  const show = async (answers: Record<string, unknown> = {}) => {
    const { send, acts } = sender({ answers, kept: [{ id: 42, url: ITEM.url, board: 'b1', title: 'x', workspaceId: 'w9', terminalId: 'term-w9' }] })
    return [await send.show(ITEM.url), acts()]
  }
  const focus = ['terminal.focus', { terminalId: 'term-w9' }]
  const open = ['workspace.open', { workspaceId: 'w9' }]
  assert.deepEqual(await show(), [OK, [focus]])
  assert.deepEqual(await show({ 'terminal.focus': gone }), [OK, [focus, open]])
  assert.deepEqual(await show({ 'terminal.focus': gone, 'workspace.open': gone }), [refused('No such terminal'), [focus, open]])
  assert.deepEqual(await sender().send.show('elsewhere'), refused('agentGone'))
})
