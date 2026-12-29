// What the panel draws, as HTML text: the board with its columns and rows, the
// menu of boards, the status bar, and the form that picks a board. Pure: the
// panel (./panel) keeps the state and puts the text on the page.

import { ago, esc, fieldLabel, fieldText, initials, updated } from './format'
import type { Words } from './i18n'
import { icon } from './icons'
import type { Board, Connection, Item, Page, Scope, SentItem } from './model'
import { RECENT_DAYS, SCOPES } from './model'
import { sendMenu } from './send-view'
import type { Sending } from './send-view'

export type BoardView = {
  words: Words
  now: number
  board: Board
  scope: Scope
  /** Each column's page for the scope shown; absent while it is read. */
  pageOf: (column: string) => Page | undefined
  isOpen: (column: string) => boolean
  openItems: ReadonlySet<number>
  moving: ReadonlySet<number>
  sent: readonly SentItem[]
  /** The menu that hands an item to an agent; null when closed. */
  sending: Sending | null
  isMenuOpen: boolean
  isReading: boolean
}

export const attr = (name: string, value: string) => ` ${name}="${esc(value)}"`

export const head = (v: BoardView) => {
  const { board, words } = v
  const sprint = board.iteration ? `<span class="sprint el"${attr('title', words.sprint)}>${esc(board.iteration)}</span>` : ''
  return `<div class="hd"><button class="pick" data-a="menu" data-f="pick" aria-haspopup="menu" aria-expanded="${v.isMenuOpen}"${attr('title', words.pickBoard)}><span class="el">${esc(`${board.place.team} · ${board.name}`)}</span><span class="cv">${icon('chevron-down', 13, 2.2)}</span></button>${sprint}</div>`
}

export const totalOf = (board: Board, scope: Scope) => board.columns.reduce((n, c) => n + c.total[scope], 0)

export const tabs = (v: BoardView) => {
  const label: Record<Scope, string> = { mine: v.words.me, team: v.words.team, all: v.words.all }
  return `<div class="ptabs" role="tablist"${attr('aria-label', v.words.scopes)}>${SCOPES.map(
    s => `<button role="tab" data-a="scope" data-v="${s}" data-f="tab-${s}" aria-selected="${v.scope === s}" tabindex="${v.scope === s ? 0 : -1}">${label[s]}<span class="n">${totalOf(v.board, s)}</span></button>`,
  ).join('')}</div>`
}

/** Names where something went; a press shows it. `data` says what it was. */
export const sentTo = (sent: SentItem, data: string, words: Words) =>
  `<button class="tto" data-a="show-sent" ${data}${attr('title', words.showSent(sent.title))}${attr('aria-label', words.showSent(sent.title))}>${icon('bot', 12)}<span class="el">${esc(sent.title)}</span></button>`

export const row = (v: BoardView, item: Item) => {
  const { words, board } = v
  const isOpen = v.openItems.has(item.id)
  const colour = board.colours[item.type] ?? '#808080'
  const who = item.assignee ?? words.unassigned
  const face = item.assignee ? initials(item.assignee) : ''
  const av = `<span class="av${item.assignee ? (item.isMine ? ' me' : '') : ' nobody'}"${attr('title', who)}${attr('aria-label', who)}>${esc(face)}</span>`
  const talk = item.comments ? `<span class="cc"${attr('title', words.commentCount(item.comments))}${attr('aria-label', words.commentCount(item.comments))}>${icon('message-square', 12, 2)}${item.comments}</span>` : ''
  const button = `<button class="tsk" data-a="item" data-id="${item.id}" data-f="tsk-${item.id}" aria-expanded="${isOpen}" style="--c:${esc(colour)}"><span class="ty" aria-hidden="true"></span><span><b>${esc(item.title)}</b><small><span class="k">${esc(item.type)}</span><span>#${item.id} · ${esc(item.area)}</span>${talk}</small></span><span class="v">${esc(ago(item.changedAt, v.now, words))}${av}<span class="cv">${icon('chevron-right', 14, 2.2)}</span></span></button>`
  const isSending = v.sending?.id === item.id && !v.sending.comment
  const hand = `<button class="hand" data-a="hand" data-id="${item.id}" data-f="hand-${item.id}" aria-haspopup="menu" aria-expanded="${isSending}"${attr('title', words.hand)}${attr('aria-label', `${words.hand}: #${item.id}`)}>${icon('bot', 14)}</button>`
  // The row says where the item went last, from it or from one of its comments.
  const sent = v.sent.filter(s => s.url === item.url).pop()
  const to = sent ? sentTo(sent, `data-id="${item.id}" data-f="tto-${item.id}"`, words) : ''
  return `<div class="it${isOpen ? ' o' : ''}${isSending ? ' act' : ''}" data-f="it-${item.id}">${button}${hand}${to}${isOpen ? detail(v, item) : ''}</div>`
}

/** How many fields a row unfolds; the item's page shows them all. */
const FIRST_FIELDS = 4

export const fieldList = (fields: Item['fields'], words: Words) =>
  fields.length ? `<dl class="meta">${fields.map(f => `<div><dt>${esc(fieldLabel(f, words))}</dt><dd>${esc(fieldText(f, words))}</dd></div>`).join('')}</dl>` : ''

/** Opens the item in Azure DevOps. */
export const openLink = (item: Item, words: Words) =>
  `<button class="ib" data-a="link" data-id="${item.id}" data-f="lk-${item.id}"${attr('title', words.open)}${attr('aria-label', words.open)}>${icon('external-link', 14, 2)}</button>`

export const detail = (v: BoardView, item: Item) => {
  const { words } = v
  const count = item.comments ? `<span class="cc"${attr('aria-label', words.commentCount(item.comments))}>${icon('message-square', 13, 2)}${item.comments}</span>` : ''
  return `<div class="det" data-body="it-${item.id}">${standing(v, item, openLink(item, words))}${fieldList(item.fields.slice(0, FIRST_FIELDS), words)}<button class="b go" data-a="sheet" data-id="${item.id}" data-f="go-${item.id}"><span>${esc(words.openSheet)}</span>${count}<span class="cv">${icon('chevron-right', 14, 2.2)}</span></button></div>`
}

/** Where an item stands on the board, and the list that moves it; `after` ends the line. */
export const standing = (v: BoardView, item: Item, after = '') => {
  const { words, board } = v
  const columns = board.columns
  const at = columns.findIndex(c => c.name === item.column)
  const segments = columns.map((c, j) => `<i class="${j < at ? 'past' : j === at ? 'now' : ''}"${attr('title', c.name)}></i>`).join('')
  const options = columns
    .map(c => `<option${attr('value', c.name)}${c.name === item.column ? ' selected' : ''}${c.stateOf[item.type] ? '' : ' disabled'}>${esc(c.name)}</option>`)
    .join('')
  const isMoving = v.moving.has(item.id)
  return `<div class="seg" role="img"${attr('aria-label', words.position(at + 1, columns.length))}>${segments}</div><div class="acts"><select class="sel" data-a="move" data-id="${item.id}" data-f="mv-${item.id}"${attr('data-sel', item.column)}${attr('aria-label', words.column)}${isMoving ? ' disabled' : ''}>${options}</select>${isMoving ? '<span class="sp mu"></span>' : `<span class="mu">${at + 1} / ${columns.length}</span>`}${after}</div>`
}

export const band = (v: BoardView, index: number) => {
  const { words, board, scope } = v
  const column = board.columns[index]!
  const total = column.total[scope]
  const isOpen = v.isOpen(column.name)
  const isLast = index === board.columns.length - 1
  const hint = isLast ? `<span class="e">${esc(words.recent(RECENT_DAYS))}</span>` : ''
  const header = `<button class="pg${total ? '' : ' none'}" data-a="fold" data-v="${index}" data-f="pg-${index}" aria-expanded="${isOpen}"><span class="el">${esc(column.name)}</span><span class="n">${total}</span>${hint}<span class="cv">${icon('chevron-down', 13, 2.2)}</span></button>`
  if (!isOpen) return `<section data-s="col-${index}">${header}</section>`
  const page = v.pageOf(column.name)
  let body: string
  if (!total) body = `<div class="wait">${esc(words.nothing)}</div>`
  else if (!page) body = `<div class="wait"><span class="sp"></span>${esc(words.reading)}</div>`
  else {
    const rest = page.total - page.items.length
    const more = rest > 0 ? `<button class="more" data-a="more" data-v="${index}" data-f="more-${index}">${esc(words.more(rest))}${icon('chevron-right', 12, 2.2)}</button>` : ''
    body = page.items.map(item => row(v, item)).join('') + more
  }
  return `<section data-s="col-${index}">${header}<div data-body="col-${index}">${body}</div></section>`
}

export const statusBar = (v: BoardView) => {
  const { words, board } = v
  return `<div class="sb"><span class="el">${esc(`${board.place.organization} / ${board.place.project}`)}</span><button class="ref${v.isReading ? ' busy' : ''}" data-a="refresh" data-f="refresh"${attr('title', words.refresh)}${attr('aria-label', words.refresh)}>${icon('refresh-cw', 12, 2)}${esc(updated(board.readAt, v.now, words))}</button></div>`
}

export const menu = (v: BoardView) => {
  const { words, board } = v
  const boards = board.boards
    .map(
      b =>
        `<button class="op" role="menuitemradio" aria-checked="${b.id === board.place.board}" aria-current="${b.id === board.place.board}" data-a="board" data-v="${esc(b.id)}" data-f="b-${esc(b.id)}"><span class="el">${esc(b.name)}</span>${b.id === board.place.board ? icon('check', 14, 2.2) : ''}</button>`,
    )
    .join('')
  return `<div class="pop" role="menu" data-f="menu"><h5>${esc(words.boards(board.place.team))}</h5>${boards}<hr><button class="op" role="menuitem" data-a="setup" data-f="setup">${icon('settings', 14)}<span>${esc(words.change)}</span></button></div>`
}

/** The whole board: head, tabs, columns, status bar, and the menu that is open. */
export const boardView = (v: BoardView) =>
  `<div class="panel" id="panel">${head(v)}${tabs(v)}<div class="scroll" id="scroll">${v.board.columns.map((_, i) => band(v, i)).join('')}</div>${statusBar(v)}${v.isMenuOpen ? menu(v) : ''}${v.sending ? sendMenu(v.sending, v.now, v.words) : ''}</div>`

export const waiting = (words: Words) => `<div class="panel" id="panel"><div class="empty"><span class="row"><span class="sp"></span>${esc(words.readingBoard)}</span></div></div>`

export const problemView = (words: Words, message: string) =>
  `<div class="panel" id="panel"><div class="empty"><div class="err">${icon('circle-alert', 14, 2)}<span>${esc(message)}</span></div><div class="row"><button class="b" data-a="retry" data-f="retry">${esc(words.retry)}</button><button class="b" data-a="setup" data-f="setup">${esc(words.settings)}</button></div></div></div>`

// ---- Picking a board ----

export type Form = {
  connection: Connection
  /** The lists offered; null while read, empty when Azure DevOps will not list them. */
  organizations: string[] | null
  projects: string[] | null
  teams: string[] | null
  organization: string
  project: string
  team: string
  isBusy: boolean
  problem: string | null
  canCancel: boolean
}

const choice = (name: string, label: string, value: string, list: string[] | null, words: Words, isOff: boolean) => {
  const options = (list ?? []).map(o => `<option${attr('value', o)}${o === value ? ' selected' : ''}>${esc(o)}</option>`).join('')
  const blank = `<option value=""${value ? '' : ' selected'}>${esc(list === null && !isOff ? words.reading : words.choose)}</option>`
  return `<label class="fld">${esc(label)}<select data-a="field" data-v="${name}" data-f="f-${name}"${attr('data-sel', value)}${isOff || list === null ? ' disabled' : ''}>${blank}${options}</select></label>`
}

export const setupView = (words: Words, form: Form) => {
  const { connection: c } = form
  const problem = form.problem ? `<div class="err">${icon('circle-alert', 14, 2)}<span>${esc(form.problem)}</span></div>` : ''
  const cancel = form.canCancel ? `<button class="b" data-a="cancel" data-f="cancel">${esc(words.cancel)}</button>` : ''
  let body: string
  if (c.auth === 'none') {
    const tokenWay =
      c.protection === 'unavailable'
        ? `<p>${esc(words.noKeyring)}</p>`
        : `<p>${esc(words.tokenWay)}</p><label class="fld">${esc(words.organization)}<input data-f="org" id="org" autocomplete="off" spellcheck="false"${attr('placeholder', words.organizationHint)}${attr('value', form.organization)}></label><label class="fld">${esc(words.token)}<input data-f="token" id="token" type="password" autocomplete="off" spellcheck="false"></label><div class="row"><button class="b pri" data-a="token" data-f="save"${form.isBusy ? ' disabled' : ''}>${esc(words.saveToken)}</button>${cancel}</div>`
    body = `<p>${esc(words.needSignIn)}</p><p>${esc(words.cliWay).replace('az login', '<code>az login</code>')}</p><div class="row"><button class="b" data-a="recheck" data-f="recheck">${esc(words.checkAgain)}</button></div>${tokenWay}`
  } else {
    const signedIn = c.auth === 'cli' ? words.signedInCli : words.signedInToken
    const forget = c.auth === 'pat' ? `<button class="b" data-a="forget" data-f="forget">${esc(words.forgetToken)}</button>` : ''
    const organization =
      form.organizations && form.organizations.length === 0
        ? `<label class="fld">${esc(words.organization)}<input data-a="field" data-v="organization" data-f="f-organization-typed" autocomplete="off" spellcheck="false"${attr('placeholder', words.organizationHint)}${attr('value', form.organization)}></label>`
        : choice('organization', words.organization, form.organization, form.organizations, words, false)
    body = `<div class="ok">${icon('check', 14, 2.2)}<span>${esc(signedIn)}</span>${forget}</div>${organization}${choice('project', words.project, form.project, form.organization ? form.projects : [], words, !form.organization)}${choice('team', words.teamName, form.team, form.project ? form.teams : [], words, !form.project)}<div class="row"><button class="b pri" data-a="show" data-f="show"${form.team && !form.isBusy ? '' : ' disabled'}>${esc(words.show)}</button>${cancel}</div>`
  }
  return `<div class="panel" id="panel"><div class="scroll"><div class="setup"><h2>${esc(words.connect)}</h2>${body}${problem}</div></div></div>`
}
