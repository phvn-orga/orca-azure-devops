import { assert, test } from 'orca/testing'

import { ago, esc, initials, sayProblem, updated } from '../src/format'
import { wordsFor } from '../src/i18n'
import type { Board, Item, Page, SendTargets, SentItem } from '../src/model'
import { sendMenu } from '../src/send-view'
import { band, boardView, row, setupView, tabs } from '../src/view'
import type { BoardView, Form } from '../src/view'

const en = wordsFor('en-US')
const fr = wordsFor('fr-FR')
const NOW = Date.parse('2030-03-15T12:00:00Z')

const BOARD: Board = {
  place: { organization: 'acme', project: 'Shop', team: 'Shop Team', board: 'b1' },
  name: 'Stories',
  boards: [
    { id: 'b1', name: 'Stories' },
    { id: 'b2', name: 'Features' },
  ],
  columns: [
    { name: 'Backlog', stateOf: { Bug: 'New', 'User Story': 'New' }, total: { mine: 21, team: 4, all: 25 } },
    { name: 'Doing', stateOf: { 'User Story': 'Active' }, total: { mine: 1, team: 1, all: 2 } },
    { name: 'Review', stateOf: { 'User Story': 'Active' }, total: { mine: 0, team: 0, all: 0 } },
    { name: 'Done', stateOf: { Bug: 'Done', 'User Story': 'Closed' }, total: { mine: 1, team: 0, all: 1 } },
  ],
  colours: { Bug: '#cc293d', 'User Story': '#0098c7' },
  iteration: 'Sprint 12',
  readAt: NOW - 3 * 60_000,
}

const item = (id: number, more: Partial<Item> = {}): Item => ({
  id,
  rev: 1,
  title: `Item ${id}`,
  type: 'Bug',
  state: 'New',
  column: 'Backlog',
  area: 'Shop',
  assignee: 'Ada Lovelace',
  isMine: true,
  changedAt: NOW - 2 * 24 * 3600_000,
  url: `https://dev.azure.com/acme/Shop/_workitems/edit/${id}`,
  ...more,
})

const view = (more: Partial<BoardView> = {}): BoardView => ({
  words: en,
  now: NOW,
  board: BOARD,
  scope: 'mine',
  pageOf: () => undefined,
  isOpen: () => true,
  openItems: new Set(),
  moving: new Set(),
  sent: [],
  sending: null,
  isMenuOpen: false,
  isReading: false,
  canOpenLinks: true,
  ...more,
})

const page = (items: Item[], total = items.length): Page => ({ items, total })

test('the tabs count the whole board for each scope', () => {
  const html = tabs(view())
  assert.match(html, /aria-selected="true"[^>]*>Me<span class="n">23</)
  assert.match(html, />Team<span class="n">5</)
  assert.match(html, />All<span class="n">28</)
})

test('a band per column, in the order of the board, the last one saying it keeps recent items', () => {
  const html = boardView(view({ isOpen: () => false }))
  const names = [...html.matchAll(/class="pg[^"]*"[^>]*><span class="el">([^<]+)</g)].map(m => m[1])
  assert.deepEqual(names, ['Backlog', 'Doing', 'Review', 'Done'])
  assert.match(html, /class="pg none"[^>]*><span class="el">Review<\/span><span class="n">0</)
  assert.match(html, /Done<\/span><span class="n">1<\/span><span class="e">last 14 days<\/span>/)
  assert.match(html, /Shop Team · Stories/)
  assert.match(html, /Sprint 12/)
  assert.match(html, /acme \/ Shop/)
  assert.match(html, /Updated 3 min ago/)
})

test('an open column: its rows, then what remains to load', () => {
  const html = band(view({ pageOf: () => page([item(1), item(2)], 21) }), 0)
  assert.equal((html.match(/class="tsk"/g) ?? []).length, 2)
  assert.match(html, /data-a="more" data-v="0"[^>]*>19 more</)
  assert.match(band(view({ pageOf: () => undefined }), 0), /Reading…/)
  assert.match(band(view({ scope: 'mine' }), 2), /Nothing here\./)
})

test('a row: type in its colour, number, area, age, who has it, and the escaping of the title', () => {
  const html = row(view(), item(7, { title: 'A <b>bold</b> "idea"', type: 'User Story' }))
  assert.match(html, /style="--c:#0098c7"/)
  assert.match(html, /A &lt;b&gt;bold&lt;\/b&gt; &quot;idea&quot;/)
  assert.match(html, /<span class="k">User Story<\/span><span>#7 · Shop<\/span>/)
  assert.match(html, />2 d<span class="av me" title="Ada Lovelace"[^>]*>AL</)
  assert.match(row(view(), item(8, { assignee: null, isMine: false })), /class="av nobody" title="Unassigned"/)
  assert.ok(!html.includes('data-body="it-7"'))
})

test('an open row: its place on the board, the columns it may move to, and its link', () => {
  const html = row(view({ openItems: new Set([7]) }), item(7, { column: 'Doing', type: 'User Story', state: 'Active' }))
  assert.match(html, /data-body="it-7"/)
  assert.match(html, /<i class="past"[^>]*><\/i><i class="now"[^>]*><\/i><i class=""[^>]*><\/i><i class=""/)
  assert.match(html, /data-sel="Doing"/)
  assert.match(html, /<option value="Doing" selected>Doing<\/option>/)
  assert.match(html, /<span class="mu">2 \/ 4<\/span>/)
  assert.match(html, /Open in Azure DevOps/)
  // A bug cannot go where the board takes no bug.
  const bug = row(view({ openItems: new Set([8]) }), item(8))
  assert.match(bug, /<option value="Doing" disabled>/)
  assert.ok(!row(view({ openItems: new Set([8]), canOpenLinks: false }), item(8)).includes('Open in Azure DevOps'))
  assert.match(row(view({ openItems: new Set([8]), moving: new Set([8]) }), item(8)), /<select[^>]* disabled>/)
})

test('the menu lists the boards of the team, the one shown checked', () => {
  const html = boardView(view({ isMenuOpen: true }))
  assert.match(html, /Boards of Shop Team/)
  assert.match(html, /aria-checked="true"[^>]*data-v="b1"/)
  assert.match(html, /data-a="setup"/)
})

const TARGETS: SendTargets = {
  agents: [
    { terminalId: 't1', title: 'Fix the <login>', state: 'working', stateStartedAt: NOW - 5 * 60_000 },
    { terminalId: 't2', title: 'Review', state: 'waiting', stateStartedAt: NOW - 3600_000 },
  ],
  types: [
    { id: 'claude', name: 'Claude' },
    { id: 'codex', name: 'Codex' },
  ],
  projects: [{ id: 'p1', name: 'shop' }],
}
const sentTo = (id: number, title: string): SentItem => ({ id, url: item(id).url, board: 'b1', title, workspaceId: 'w1', terminalId: 't1' })

test('a row hands its item to an agent, and says where it went', () => {
  const html = row(view(), item(7))
  assert.match(html, /data-a="hand" data-id="7"[^>]*aria-expanded="false"/)
  assert.ok(!html.includes('data-a="show-sent"'))
  assert.match(row(view({ sending: { id: 7, targets: null, type: null } }), item(7)), /class="it act"[^>]*>.*data-a="hand"[^>]*aria-expanded="true"/)
  const sent = view({ sent: [sentTo(7, 'A & B')] })
  assert.match(row(sent, item(7)), /data-a="show-sent" data-id="7"[^>]*title="Sent to A &amp; B. Show it"/)
  // The same number in another organization is another item.
  assert.ok(!row(sent, item(7, { url: 'https://dev.azure.com/other/Shop/_workitems/edit/7' })).includes('data-a="show-sent"'))
})

test('the send menu: the open agents and their state, the installed ones, then a new workspace', () => {
  assert.match(sendMenu({ id: 7, targets: null, type: null }, NOW, en), /Reading the open agents…/)
  const html = sendMenu({ id: 7, targets: TARGETS, type: null }, NOW, en)
  assert.match(html, /data-a="send-agent" data-v="t1".*Fix the &lt;login&gt;<small>Working · 5 min<\/small>.*data-v="t2".*<small>Needs you · 1 h<\/small>/)
  assert.match(html, /data-a="send-new" data-v="claude".*data-a="send-new" data-v="codex"/)
  // The first agent, the person's default, is the one a new workspace starts with.
  assert.match(html, /data-a="workspace" data-v="claude"/)
  const none = { agents: [], types: [], projects: [] }
  assert.match(sendMenu({ id: 7, targets: none, type: null }, NOW, en), /No agent to send it to\./)
  assert.ok(!sendMenu({ id: 7, targets: { ...TARGETS, projects: [] }, type: null }, NOW, en).includes('data-a="workspace"'))
})

test('the send menu, a new workspace: its agent, then its project', () => {
  const html = sendMenu({ id: 7, targets: TARGETS, type: 'codex' }, NOW, fr)
  assert.match(html, /aria-checked="true"[^>]*data-v="codex"/)
  assert.match(html, /Créer dans.*data-a="send-workspace" data-v="p1"/)
  assert.ok(!html.includes('data-a="send-agent"'))
})

const FORM: Form = { connection: { auth: 'cli', protection: 'os-keyring', place: null }, organizations: ['acme'], projects: null, teams: null, organization: 'acme', project: '', team: '', isBusy: false, problem: null, canCancel: false }

test('picking a board: signed in, the lists one after the other', () => {
  const html = setupView(en, FORM)
  assert.match(html, /Signed in through the Azure CLI/)
  assert.match(html, /<option value="acme" selected>acme<\/option>/)
  assert.match(html, /data-v="project"[^>]*disabled/)
  assert.match(html, /data-v="team"[^>]* disabled/)
  assert.match(html, /data-a="show"[^>]* disabled/)
  const ready = setupView(en, { ...FORM, projects: ['Shop'], project: 'Shop', teams: ['Shop Team'], team: 'Shop Team', canCancel: true })
  assert.match(ready, /data-a="show" data-f="show">Show the board</)
  assert.match(ready, /data-a="cancel"/)
  // Azure DevOps would not list the organizations: one is typed.
  assert.match(setupView(en, { ...FORM, organizations: [] }), /<input data-a="field" data-v="organization"/)
})

test('picking a board: not signed in, the CLI or a token; no token where none can be kept', () => {
  const none = setupView(en, { ...FORM, connection: { auth: 'none', protection: 'os-keyring', place: null } })
  assert.match(none, /<code>az login<\/code>/)
  assert.match(none, /type="password"/)
  const nowhere = setupView(en, { ...FORM, connection: { auth: 'none', protection: 'unavailable', place: null } })
  assert.ok(!nowhere.includes('type="password"'))
  assert.match(nowhere, /no system keyring/)
  assert.match(setupView(en, { ...FORM, connection: { auth: 'pat', protection: 'os-keyring', place: null } }), /data-a="forget"/)
})

test('the panel speaks French when Orca does', () => {
  assert.match(tabs(view({ words: fr })), />Moi<span/)
  assert.equal(fr.more(3), '3 de plus')
  assert.equal(ago(NOW - 2 * 24 * 3600_000, NOW, fr), '2 j')
  assert.equal(updated(NOW - 10_000, NOW, fr), 'à jour à l’instant')
  assert.equal(wordsFor('fr'), fr)
  assert.equal(wordsFor(undefined), en)
})

test('small helpers', () => {
  assert.equal(esc(`<a href="x">'&'</a>`), '&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;')
  assert.equal(initials('Ada Lovelace'), 'AL')
  assert.equal(initials('élise'), 'É')
  assert.equal(initials('jean-paul.sartre'), 'JP')
  assert.equal(initials(''), '?')
  assert.equal(ago(NOW - 30_000, NOW, en), '1 min')
  assert.equal(ago(NOW - 5 * 3600_000, NOW, en), '5 h')
  assert.equal(ago(NOW - 21 * 24 * 3600_000, NOW, en), '3 w')
  assert.equal(ago(NOW - 90 * 24 * 3600_000, NOW, en), '3 mo')
  assert.equal(sayProblem({ kind: 'auth', detail: 'cli' }, en), en.problem.authCli)
  assert.equal(sayProblem({ kind: 'refused', detail: 'TF1: no' }, en), 'Azure DevOps refused: TF1: no')
  assert.equal(sayProblem({ kind: 'refused', detail: 'type' }, en), en.noType)
  assert.equal(sayProblem({ kind: 'orca', detail: 'agentAsks' }, en), en.problem.agentAsks)
  assert.equal(sayProblem({ kind: 'orca', detail: 'Setup failed' }, en), 'Orca refused: Setup failed')
})
