import { assert, test } from 'orca/testing'

import { fieldText } from '../src/format'
import { wordsFor } from '../src/i18n'
import { answers, typedName } from '../src/mention'
import type { Board, Comment, Field, Item } from '../src/model'
import { sheetView } from '../src/sheet-view'
import type { Sheet } from '../src/sheet-view'
import { detail, row } from '../src/view'
import type { BoardView } from '../src/view'

const words = wordsFor('en')
const fr = wordsFor('fr')
const NOW = Date.parse('2030-03-15T12:00:00Z')
const board: Board = {
  place: { organization: 'acme', project: 'Shop', team: 'Shop Team', board: 'b1' },
  name: 'Stories',
  boards: [{ id: 'b1', name: 'Stories' }],
  columns: [{ name: 'Doing', stateOf: { Bug: 'Active' }, total: { mine: 1, team: 0, all: 1 } }],
  colours: { Bug: '#cc293d' },
  iteration: null,
  readAt: NOW,
}
const view: BoardView = { words, now: NOW, board, scope: 'mine', pageOf: () => undefined, isOpen: () => true, openItems: new Set(), moving: new Set(), sent: [], sending: null, isMenuOpen: false, isReading: false }
const field = (name: string, label: string | null, value: Field['value'], isDate = false): Field => ({ name, label, value, isDate })
const FIELDS = [field('Custom.Mode', 'Mode', 'Plan <b>'), field('Custom.Urgent', 'Urgent', true), field('D', 'Due', '2030-03-20T12:00:00Z', true), field('System.State', 'State', 'Active'), field('System.Tags', null, 'a; b')]
const item: Item = { id: 7, rev: 1, title: 'Fix <it>', type: 'Bug', state: 'Active', column: 'Doing', area: 'Shop', assignee: null, isMine: true, changedAt: NOW, url: 'https://dev.azure.com/acme/Shop/_workitems/edit/7', comments: 3, fields: FIELDS }
const comment = (id: number, more: Partial<Comment> = {}): Comment => ({ id, author: 'Grace <Hopper>', authorId: 'g', isMine: false, at: NOW - 3600_000, html: `<p>c${id}</p>`, ...more })
const sheet = (more: Partial<Sheet> = {}): Sheet => ({ item, comments: { comments: [comment(2), comment(1)], total: 3 }, problem: null, draft: { text: '', picked: [] }, isPublishing: false, people: [], at: 0, ...more })

test('a row unfolded: its first fields, the link, and one button to its page with the comment count', () => {
  const html = detail(view, item)
  assert.equal((html.match(/<dt>/g) ?? []).length, 4)
  assert.match(html, /<dt>Mode<\/dt><dd>Plan &lt;b&gt;<\/dd>/)
  assert.match(html, /data-a="link" data-id="7"/)
  assert.equal((html.match(/data-a="sheet"/g) ?? []).length, 1)
  assert.match(html, /aria-label="3 comments"/)
  assert.match(row(view, item), /class="cc" title="3 comments"/)
  assert.ok(!row(view, { ...item, comments: 0 }).includes('class="cc"'))
})

test('a page: every field, then the comments, and no tab', () => {
  const html = sheetView(view, sheet())
  assert.equal((html.match(/<dt>/g) ?? []).length, 5)
  assert.match(html, /<dt>Tags<\/dt><dd>a, b<\/dd>/)
  assert.ok(html.indexOf('<dl') < html.indexOf('class="cm"'))
  assert.ok(!html.includes('role="tab"'))
  assert.match(html, /<h2>Fix &lt;it&gt;<\/h2>/)
  assert.match(html, /Grace &lt;Hopper&gt;/)
  assert.match(html, /Comments<span class="n">3</)
  assert.match(html, /data-a="more-comments"[^>]*>1 more</)
  assert.match(html, /data-a="publish"[^>]* disabled>/)
})

test('a comment hands itself to an agent, says where it went, and opens the menu on the page', () => {
  const sent = [{ id: 7, url: item.url, board: 'b1', title: 'Agent x', workspaceId: 'w1', terminalId: 't1', comment: 2 }]
  const html = sheetView({ ...view, sent, sending: { id: 7, comment: { id: 1, author: 'Grace' }, targets: null, type: null } }, sheet())
  assert.match(html, /data-comment="1" data-f="hand-c1" aria-haspopup="menu" aria-expanded="true"/)
  assert.match(html, /data-comment="2" data-f="hand-c2" aria-haspopup="menu" aria-expanded="false"/)
  assert.equal((html.match(/data-a="show-sent"/g) ?? []).length, 1)
  assert.match(html, /data-f="tto-c2"/)
  assert.match(html, /class="pop send"/)
})

test('a page while its comments are read, without any, or when they cannot be', () => {
  assert.match(sheetView(view, sheet({ comments: null })), /Reading…/)
  assert.match(sheetView(view, sheet({ comments: { comments: [], total: 0 } })), /No comment yet\./)
  assert.match(sheetView(view, sheet({ comments: null, problem: 'No network <here>' })), /No network &lt;here&gt;/)
})

test('the box: what is typed stays, the people offered, and nothing published twice', () => {
  const people = [{ id: 'a', name: 'Ada', mail: 'ada@example.com' }, { id: 'b', name: 'Adam', mail: '' }]
  const html = sheetView(view, sheet({ draft: { text: '</textarea>@ad', picked: [] }, people, at: 1 }))
  assert.match(html, />\n&lt;\/textarea&gt;@ad<\/textarea>/)
  assert.match(html, /id="who-1"[^>]*aria-selected="true"/)
  assert.ok(!/data-a="publish"[^>]* disabled/.test(html))
  assert.match(sheetView(view, sheet({ draft: { text: 'x', picked: [] }, isPublishing: true })), /data-a="publish"[^>]* disabled/)
})

test('the name being typed after @', () => {
  const at = (text: string, picked: { name: string }[] = []) => typedName(text, text.length, picked)?.query ?? null
  assert.equal(at('see @Ad'), 'Ad')
  assert.equal(at('@Ada Lo'), 'Ada Lo')
  assert.equal(at('(@Ad'), 'Ad')
  assert.equal(at('@'), null)
  assert.equal(at('me@example'), null)
  assert.equal(at('@Ada\nthen'), null)
  assert.equal(at('@Ada Lovelace can you', [{ name: 'Ada Lovelace' }]), null)
  assert.deepEqual(typedName('hi @Ad there', 6), { query: 'Ad', from: 3 })
})

test('who answers it: any of their names, accents aside, or their address', () => {
  const person = { id: 'x', name: 'Zoé Martin Durand', mail: 'zm@example.com' }
  for (const query of ['zoe', 'Mart', 'martin du', 'ZM@']) assert.ok(answers(person, query), query)
  for (const query of ['artin', 'zoe durand']) assert.ok(!answers(person, query), query)
})

test('a field in the panel’s words', () => {
  assert.equal(fieldText(FIELDS[1]!, fr), 'Oui')
  assert.equal(fieldText(FIELDS[2]!, words), 'Mar 20, 2030')
  assert.equal(fieldText(FIELDS[2]!, fr), '20 mars 2030')
  assert.equal(fieldText(field('x', 'x', 'soon', true), fr), 'soon')
})
