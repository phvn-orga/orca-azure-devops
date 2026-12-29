// The panel, in Orca's right sidebar: the board's columns as bands, the rows of
// the open ones, and the form that picks a board. It keeps what is shown and
// what the person folded, asks the worker for the rest, and draws with ./view.
// The frame has no network: the font ships with the plugin, and Orca hands it
// the theme as --orca-* variables.

import './protocol'
import { clean } from './clean'
import { $, morph, toggleFold } from './dom'
import { sayProblem } from './format'
import { wordsFor } from './i18n'
import { icon } from './icons'
import { answers, typedName } from './mention'
import type { Board, Connection, Item, Page, Place, Problem, Result, Scope, SendTo, SentItem } from './model'
import { COMMENTS_PAGE, PAGE, SCOPES } from './model'
import type { Sending } from './send-view'
import { sheetView } from './sheet-view'
import type { Draft, Sheet } from './sheet-view'
import { STYLE } from './styles'
import { boardView, problemView, setupView, waiting } from './view'
import type { Form } from './view'

/** While the panel is open, the board is read again this often. */
export const REFRESH_MS = 3 * 60_000
/** Ages and "updated … ago" move with the clock. */
const TICK_MS = 30_000
const UI_KEY = 'ui'
/** How long typing pauses before a name is searched. */
const SEARCH_MS = 200

const words = wordsFor(orca.locale)
const asset = (path: string) => new URL(path, import.meta.url).href

// ---- What is shown ----

type Mode = 'start' | 'board' | 'setup' | 'problem'
let mode: Mode = 'start'
let board: Board | null = null
let scope: Scope = 'mine'
/** Each column's page, by scope and column. */
const pages = new Map<string, Page>()
const asking = new Set<string>()
/** What the person folded or unfolded, by board then column; kept across restarts. */
let folds: Record<string, Record<string, boolean>> = {}
const openItems = new Set<number>()
const moving = new Set<number>()
/** Where the items handed to agents went. */
let sent: SentItem[] = []
/** The menu that hands an item to an agent. */
let sending: Sending | null = null
/** The item whose page is shown over the board. */
let sheet: Sheet | null = null
/** Comments not published yet, by item: leaving a page keeps what was typed. */
const drafts = new Map<number, Draft>()
/** Where the board was scrolled to when a page covered it. */
let boardTop = 0
let isMenuOpen = false
let isReading = false
/** The board has to be read again once the read under way ends. */
let isStale = false
let problem = ''
let form: Form | null = null

const pageKey = (column: string, s: Scope = scope) => `${s}\n${column}`

const isOpen = (column: string) => {
  if (!board) return false
  const set = folds[board.place.board]?.[column]
  if (set !== undefined) return set
  const index = board.columns.findIndex(c => c.name === column)
  const total = board.columns[index]?.total[scope] ?? 0
  // The first and last columns, the backlog and what is done, are long: they open when asked.
  return total > 0 && index > 0 && index < board.columns.length - 1
}

const keep = () => void orca.storage.set(UI_KEY, { scope, folds }).catch(() => {})

function restore(kept: unknown) {
  const ui = kept as { scope?: unknown; folds?: unknown } | null
  if (SCOPES.includes(ui?.scope as Scope)) scope = ui!.scope as Scope
  if (ui?.folds && typeof ui.folds === 'object') folds = ui.folds as typeof folds
}

// ---- Drawing ----

let isAsked = false
/** Draws soon, once, however many ask. */
function draw() {
  if (isAsked) return
  isAsked = true
  queueMicrotask(() => {
    isAsked = false
    drawNow()
  })
}

/** A fold is moving: drawing waits, or it would undo what the animation holds. */
let isFolding = false

function drawNow() {
  if (isFolding) return
  const view = board && { words, now: Date.now(), board, scope, pageOf: (column: string) => pages.get(pageKey(column)), isOpen, openItems, moving, sent, sending, isMenuOpen, isReading }
  if (sheet) sheet.item = itemById(sheet.item.id) ?? sheet.item
  const html =
    mode === 'board' && view
      ? sheet
        ? sheetView(view, sheet)
        : boardView(view)
      : mode === 'setup' && form
        ? setupView(words, form)
        : mode === 'problem'
          ? problemView(words, problem)
          : waiting(words)
  const note = $('.toast')
  morph(document.body, html)
  // A message outlives the drawing that follows it.
  if (note && !note.isConnected) $('#panel')?.append(note)
  placeSending()
  // A select shows what the state says, not what the person last picked in it.
  for (const select of document.querySelectorAll<HTMLSelectElement>('select[data-sel]')) if (select.value !== select.dataset.sel) select.value = select.dataset.sel ?? ''
}

/** The button that opened the send menu: a row's, or a comment's. */
const handOf = ({ id, comment }: Sending) => $(`[data-f="hand-${comment ? `c${comment.id}` : id}"]`)

/** Puts the send menu under its button, or over it where there is more room; closes it once the button is gone. */
function placeSending() {
  const menu = $('.pop.send')
  if (!sending || !menu) return
  const from = handOf(sending)?.getBoundingClientRect()
  if (!from) {
    sending = null
    return draw()
  }
  const frame = $('#panel')!.getBoundingClientRect()
  const under = from.bottom - frame.top + 4
  const top = under + menu.offsetHeight + 8 <= frame.height ? under : from.top - frame.top - menu.offsetHeight - 4
  menu.style.top = `${Math.max(8, Math.min(top, frame.height - menu.offsetHeight - 8))}px`
  menu.style.left = `${Math.max(6, from.right - frame.left - menu.offsetWidth)}px`
}

async function fold(button: HTMLElement, flip: () => void, body: string) {
  isFolding = true
  try {
    await toggleFold(
      button,
      () => {
        flip()
        isFolding = false
        drawNow()
        isFolding = true
      },
      () => document.querySelector(`[data-body="${CSS.escape(body)}"]`),
    )
  } finally {
    isFolding = false
    draw()
  }
}

function toast(text: string, isGood = false) {
  $('.toast')?.remove()
  const el = Object.assign(document.createElement('div'), { className: `toast${isGood ? ' good' : ''}`, role: 'status' })
  el.innerHTML = `${icon(isGood ? 'check' : 'circle-alert', 14, 2)}<span></span>`
  el.querySelector('span')!.textContent = text
  ;($('#panel') ?? document.body).append(el)
  setTimeout(() => el.remove(), 6000)
}

// ---- Asking the worker ----

/** A request's result; a worker that did not answer counts as Azure DevOps not reached. */
async function ask<T>(work: Promise<Result<T>>): Promise<Result<T>> {
  try {
    return await work
  } catch (e) {
    return { ok: false, problem: { kind: 'network', detail: e instanceof Error ? e.message : String(e) } }
  }
}

const needsSetup = (p: Problem) => p.kind === 'auth' || (p.kind === 'missing' && (p.detail === 'place' || p.detail === 'board'))

async function loadBoard(fresh: boolean) {
  if (isReading) return void (isStale ||= fresh)
  isReading = true
  draw()
  const got = await ask(orca.plugin.request('board', { fresh }))
  isReading = false
  if (isStale) {
    isStale = false
    return loadBoard(true)
  }
  if (!got.ok) {
    if (needsSetup(got.problem)) return openSetup(sayProblem(got.problem, words))
    if (board && mode === 'board') {
      toast(sayProblem(got.problem, words))
      return draw()
    }
    problem = sayProblem(got.problem, words)
    mode = 'problem'
    return draw()
  }
  const isOther = !board || board.place.board !== got.value.place.board || board.place.team !== got.value.place.team || board.place.project !== got.value.place.project
  if (isOther) {
    pages.clear()
    openItems.clear()
    drafts.clear()
    sheet = null
  }
  board = got.value
  mode = 'board'
  draw()
  // A fresh read forgot the rows: the open columns read theirs again, as many as were shown.
  for (const c of board.columns) {
    if (!isOpen(c.name)) continue
    const shown = pages.get(pageKey(c.name))?.items.length ?? 0
    if (fresh || !shown) void loadPage(c.name, Math.max(PAGE, shown))
  }
  if (fresh) for (const key of [...pages.keys()]) if (!key.startsWith(`${scope}\n`)) pages.delete(key)
}

async function loadPage(column: string, count: number) {
  const key = pageKey(column)
  if (asking.has(key)) return
  asking.add(key)
  const asked = scope
  const got = await ask(orca.plugin.request('items', { column, scope: asked, count }))
  asking.delete(key)
  if (!got.ok) return toast(sayProblem(got.problem, words))
  pages.set(pageKey(column, asked), got.value)
  // The details open follow their item.
  const shown = got.value.items.find(i => i.id === sheet?.item.id)
  if (sheet && shown) sheet.item = shown
  draw()
}

const itemById = (id: number): Item | undefined => {
  for (const page of pages.values()) {
    const item = page.items.find(i => i.id === id)
    if (item) return item
  }
  return undefined
}

async function move(id: number, column: string) {
  const item = itemById(id) ?? (sheet?.item.id === id ? sheet.item : undefined)
  if (!item || item.column === column || moving.has(id)) return draw()
  moving.add(id)
  draw()
  const got = await ask(orca.plugin.request('item.move', { id, column }))
  moving.delete(id)
  if (!got.ok) {
    toast(words.moveFailed(id, sayProblem(got.problem, words)))
    return draw()
  }
  if (sheet?.item.id === id) sheet.item = got.value
  // The item follows its column, which opens to show it.
  if (board) folds = { ...folds, [board.place.board]: { ...folds[board.place.board], [column]: true } }
  keep()
  for (const key of [...pages.keys()]) if (key.endsWith(`\n${item.column}`) || key.endsWith(`\n${column}`)) pages.delete(key)
  const after = await ask(orca.plugin.request('board', {}))
  if (after.ok) board = after.value
  for (const c of [item.column, column]) void loadPage(c, PAGE)
  draw()
}

// ---- Handing an item to an agent ----

/** Draws the send menu's step, and puts the focus in it. */
function enterSending() {
  drawNow()
  const menu = $('.pop.send')
  ;($('button', menu ?? undefined) ?? menu)?.focus({ preventScroll: true })
}

function closeSending(isFocused = false) {
  if (!sending) return
  const closed = sending
  sending = null
  drawNow()
  if (isFocused) handOf(closed)?.focus({ preventScroll: true })
}

async function openSending(id: number, commentId?: number) {
  const from = sheet?.comments?.comments.find(c => c.id === commentId)
  const mine: Sending = { id, ...(from ? { comment: { id: from.id, author: from.author } } : {}), targets: null, type: null }
  sending = mine
  enterSending()
  mine.targets = await orca.plugin.request('item.targets').catch(() => ({ agents: [], types: [], projects: [] }))
  if (sending === mine) enterSending()
}

async function sendTo(to: SendTo, name: string) {
  if (!sending) return
  const { id, comment } = sending
  closeSending(true)
  const got = await ask(orca.plugin.request('item.send', { id, to, ...(comment ? { comment } : {}) }))
  if (got.ok) toast(words.sent(name), true)
  else toast(words.notSent(id, sayProblem(got.problem, words)))
}

async function openItem(id: number) {
  const got = await ask(orca.plugin.request('item.open', { id }))
  if (!got.ok) toast(sayProblem(got.problem, words))
}

async function openUrl(url: string) {
  const got = await ask(orca.plugin.request('link.open', { url }))
  if (!got.ok) toast(sayProblem(got.problem, words))
}

// ---- An item's page ----

const box = () => $<HTMLTextAreaElement>('#comment')

function openSheet(id: number) {
  const item = itemById(id)
  if (!item) return
  const draft = drafts.get(id) ?? { text: '', picked: [] }
  drafts.set(id, draft)
  boardTop = $('#scroll')?.scrollTop ?? 0
  sending = null
  isMenuOpen = false
  sheet = { item, comments: null, problem: null, draft, isPublishing: false, people: [], at: 0 }
  drawNow()
  $('[data-f="back"]')?.focus({ preventScroll: true })
  void loadComments(COMMENTS_PAGE)
}

function closeSheet() {
  if (!sheet) return
  const { id } = sheet.item
  sheet = null
  sending = null
  drawNow()
  const scroll = $('#scroll')
  if (scroll) scroll.scrollTop = boardTop
  $(`[data-f="go-${id}"]`)?.focus({ preventScroll: true })
}

async function loadComments(count: number) {
  const mine = sheet
  if (!mine) return
  const { id } = mine.item
  const got = await ask(orca.plugin.request('item.comments', { id, count }))
  if (sheet !== mine) return
  if (got.ok) {
    mine.problem = null
    mine.comments = { total: got.value.total, comments: got.value.comments.map(c => ({ ...c, html: clean(c.html, words.image) })) }
    // The row's count follows.
    for (const page of pages.values()) for (const item of page.items) if (item.id === id) item.comments = got.value.total
  } else if (mine.comments) toast(sayProblem(got.problem, words))
  else mine.problem = sayProblem(got.problem, words)
  draw()
}

function refresh() {
  void loadBoard(true)
  if (sheet) void loadComments(Math.max(COMMENTS_PAGE, sheet.comments?.comments.length ?? 0))
}

async function publish() {
  const mine = sheet
  if (!mine || mine.isPublishing || !mine.draft.text.trim()) return
  mine.isPublishing = true
  mine.people = []
  draw()
  const { text, picked } = mine.draft
  const got = await ask(orca.plugin.request('item.comment', { id: mine.item.id, text, mentions: picked }))
  mine.isPublishing = false
  if (got.ok) Object.assign(mine.draft, { text: '', picked: [] })
  else toast(got.problem.kind === 'network' ? words.maybePublished : words.notPublished(sayProblem(got.problem, words)))
  draw()
  // Without an answer the comment may be there all the same: what is shown says.
  if (sheet !== mine || !(got.ok || got.problem.kind === 'network')) return
  await loadComments(Math.max(COMMENTS_PAGE, mine.comments?.comments.length ?? 0))
  if (got.ok && sheet === mine) {
    drawNow()
    $('.sec')?.scrollIntoView({ block: 'start' })
  }
}

function reply(id: number) {
  const field = box()
  const to = sheet?.comments?.comments.find(c => c.id === id)
  if (!sheet || !field || !to || sheet.isPublishing) return
  const { draft } = sheet
  if (to.authorId && !draft.picked.some(p => p.id === to.authorId)) draft.picked = [...draft.picked, { id: to.authorId, name: to.author }]
  if (!draft.text.startsWith(`@${to.author}`)) draft.text = `@${to.author} ${draft.text}`
  sheet.people = []
  drawNow()
  field.focus()
  field.setSelectionRange(field.value.length, field.value.length)
}

let searching = 0
/** The last name nobody answered: what goes on from it is not searched. */
let nobody = ''

/** Offers the people who answer the name being typed. */
function suggest() {
  const mine = sheet
  const field = box()
  clearTimeout(searching)
  if (!mine || !field) return
  const query = typedName(field.value, field.selectionStart, mine.draft.picked)?.query
  // Those found already stay while they answer, until the search does.
  mine.people = query ? mine.people.filter(p => answers(p, query)) : []
  mine.at = 0
  draw()
  if (!query || (nobody && query.startsWith(nobody))) return
  searching = setTimeout(async () => {
    const got = await ask(orca.plugin.request('people', { query }))
    if (sheet !== mine || typedName(field.value, field.selectionStart, mine.draft.picked)?.query !== query) return
    if (got.ok && !got.value.length) nobody = query
    mine.people = got.ok ? got.value : []
    mine.at = 0
    draw()
  }, SEARCH_MS) as unknown as number
}

function mention(index: number) {
  const field = box()
  const person = sheet?.people[index]
  if (!sheet || !field || !person) return
  const typed = typedName(field.value, field.selectionStart, sheet.draft.picked)
  if (!typed) return
  clearTimeout(searching)
  field.setRangeText(`@${person.name} `, typed.from, field.selectionStart, 'end')
  sheet.draft.text = field.value
  // Two people of one name: the text can only name the last one picked.
  sheet.draft.picked = [...sheet.draft.picked.filter(p => p.name !== person.name), { id: person.id, name: person.name }]
  sheet.people = []
  drawNow()
  field.focus()
}

/** The keys of the comment box; true when it took one. */
function onCommentKey(e: KeyboardEvent): boolean {
  if (!sheet || e.isComposing) return false
  const { people } = sheet
  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
    void publish()
    return true
  }
  if (!people.length) return false
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    sheet.at = (sheet.at + (e.key === 'ArrowDown' ? 1 : -1) + people.length) % people.length
    drawNow()
    $(`#who-${sheet.at}`)?.scrollIntoView({ block: 'nearest' })
  } else if (e.key === 'Enter' || (e.key === 'Tab' && !e.shiftKey)) mention(sheet.at)
  else if (e.key === 'Escape') {
    clearTimeout(searching)
    sheet.people = []
    draw()
  } else return false
  return true
}

async function showSent(id: number, comment?: number) {
  const url = itemById(id)?.url ?? (sheet?.item.id === id ? sheet.item.url : undefined)
  if (!url) return
  const got = await ask(orca.plugin.request('sent.show', { url, ...(comment === undefined ? {} : { comment }) }))
  if (!got.ok) toast(sayProblem(got.problem, words))
}

// ---- Picking a board ----

async function openSetup(message: string | null = null) {
  const connection: Connection = await orca.plugin.request('connection').catch(() => ({ auth: 'none' as const, protection: null, place: null }))
  const place = connection.place
  form = {
    connection,
    organizations: null,
    projects: null,
    teams: null,
    organization: form?.organization || place?.organization || '',
    project: place?.project ?? '',
    team: place?.team ?? '',
    isBusy: false,
    problem: message,
    canCancel: !!board,
  }
  isMenuOpen = false
  sending = null
  mode = 'setup'
  draw()
  if (connection.auth === 'none') return
  const listed = await ask(orca.plugin.request('organizations'))
  if (!form) return
  form.organizations = listed.ok ? listed.value : []
  if (form.organizations.length === 1 && !form.organization) form.organization = form.organizations[0]!
  draw()
  if (form.organization) await listProjects()
}

async function listProjects() {
  if (!form) return
  form.projects = null
  draw()
  const got = await ask(orca.plugin.request('projects', { organization: form.organization }))
  if (!form) return
  form.projects = got.ok ? got.value : []
  form.problem = got.ok ? null : sayProblem(got.problem, words)
  if (form.project && !form.projects.includes(form.project)) form.project = ''
  if (form.projects.length === 1) form.project = form.projects[0]!
  draw()
  if (form.project) await listTeams()
}

async function listTeams() {
  if (!form) return
  form.teams = null
  draw()
  const got = await ask(orca.plugin.request('teams', { organization: form.organization, project: form.project }))
  if (!form) return
  form.teams = got.ok ? got.value : []
  form.problem = got.ok ? null : sayProblem(got.problem, words)
  if (form.team && !form.teams.includes(form.team)) form.team = ''
  if (form.teams.length === 1) form.team = form.teams[0]!
  draw()
}

async function setField(name: string, value: string) {
  if (!form) return
  if (name === 'organization' && value !== form.organization) {
    Object.assign(form, { organization: value, project: '', team: '', teams: null })
    if (value) await listProjects()
    else draw()
  } else if (name === 'project' && value !== form.project) {
    Object.assign(form, { project: value, team: '' })
    if (value) await listTeams()
    else draw()
  } else if (name === 'team') {
    form.team = value
    draw()
  }
}

async function saveToken() {
  if (!form) return
  const organization = $<HTMLInputElement>('#org')?.value ?? ''
  const field = $<HTMLInputElement>('#token')
  form.organization = organization
  form.isBusy = true
  form.problem = null
  draw()
  const got = await ask(orca.plugin.request('token.save', { organization, token: field?.value ?? '' }))
  if (field) field.value = ''
  if (!form) return
  form.isBusy = false
  if (!got.ok) {
    form.problem = sayProblem(got.problem, words)
    return draw()
  }
  await openSetup()
}

async function show() {
  if (!form?.team) return
  form.isBusy = true
  draw()
  const place: Place = { organization: form.organization, project: form.project, team: form.team, board: null }
  const got = await ask(orca.plugin.request('place.set', place))
  if (!got.ok) {
    form.isBusy = false
    form.problem = sayProblem(got.problem, words)
    return draw()
  }
  form = null
  await loadBoard(true)
}

async function pickBoard(id: string) {
  isMenuOpen = false
  if (!board || id === board.place.board) return draw()
  const got = await ask(orca.plugin.request('place.set', { ...board.place, board: id }))
  if (!got.ok) return toast(sayProblem(got.problem, words))
  await loadBoard(true)
}

// ---- What the person does ----

function onClick(e: MouseEvent) {
  const target = e.target as Element
  const link = target.closest<HTMLAnchorElement>('.md a[href]')
  if (link) {
    e.preventDefault()
    if (e.type === 'click') void openUrl(link.href)
    return
  }
  if (e.type !== 'click') return
  const button = target.closest<HTMLElement>('button[data-a]')
  if (isMenuOpen && !target.closest('.pop') && button?.dataset.a !== 'menu') {
    isMenuOpen = false
    draw()
    if (!button) return
  }
  if (sending && !target.closest('.pop') && button?.dataset.a !== 'hand') closeSending()
  if (!button || button.hasAttribute('disabled')) return
  const { a, v = '', id = '' } = button.dataset
  const targets = sending?.targets
  const comment = button.dataset.comment === undefined ? undefined : Number(button.dataset.comment)
  switch (a) {
    case 'hand':
      return sending?.id === Number(id) && sending.comment?.id === comment ? closeSending(true) : void openSending(Number(id), comment)
    case 'workspace':
      if (!sending) return
      sending.type = v || null
      return enterSending()
    case 'send-agent':
      return void sendTo({ kind: 'agent', terminalId: v }, targets?.agents.find(t => t.terminalId === v)?.title ?? words.agent)
    case 'send-new':
      return void sendTo({ kind: 'newAgent', type: v }, words.aNewAgent(targets?.types.find(t => t.id === v)?.name ?? v))
    case 'send-workspace':
      if (!sending?.type) return
      return void sendTo({ kind: 'newWorkspace', type: sending.type, projectId: v }, words.aNewWorkspace(targets?.projects.find(p => p.id === v)?.name ?? v))
    case 'show-sent':
      return void showSent(Number(id), comment)
    case 'scope':
      return pickScope(v as Scope)
    case 'fold': {
      const column = board?.columns[Number(v)]?.name
      if (!board || column === undefined) return
      const boardId = board.place.board
      const wasOpen = isOpen(column)
      return void fold(
        button,
        () => {
          folds = { ...folds, [boardId]: { ...folds[boardId], [column]: !wasOpen } }
          keep()
          if (!wasOpen && !pages.has(pageKey(column))) void loadPage(column, PAGE)
        },
        `col-${v}`,
      )
    }
    case 'item': {
      const n = Number(id)
      return void fold(button, () => (openItems.has(n) ? openItems.delete(n) : openItems.add(n)), `it-${n}`)
    }
    case 'more': {
      const column = board?.columns[Number(v)]?.name
      if (column === undefined) return
      return void loadPage(column, (pages.get(pageKey(column))?.items.length ?? 0) + PAGE)
    }
    case 'link':
      return void openItem(Number(id))
    case 'sheet':
      return openSheet(Number(id))
    case 'back':
      return closeSheet()
    case 'more-comments':
      return void loadComments((sheet?.comments?.comments.length ?? 0) + COMMENTS_PAGE)
    case 'reply':
      return reply(Number(id))
    case 'mention':
      return mention(Number(v))
    case 'publish':
      return void publish()
    case 'refresh':
      return refresh()
    case 'menu':
      isMenuOpen = !isMenuOpen
      return draw()
    case 'board':
      return void pickBoard(v)
    case 'setup':
      return void openSetup()
    case 'retry':
      return void loadBoard(true)
    case 'token':
      return void saveToken()
    case 'recheck':
      return void openSetup()
    case 'forget':
      return void ask(orca.plugin.request('token.forget')).then(() => openSetup())
    case 'show':
      return void show()
    case 'cancel':
      form = null
      mode = board ? 'board' : 'start'
      return draw()
  }
}

function pickScope(next: Scope) {
  if (!board || next === scope) return
  scope = next
  keep()
  draw()
  for (const c of board.columns) if (isOpen(c.name) && !pages.has(pageKey(c.name))) void loadPage(c.name, PAGE)
}

function onChange(e: Event) {
  const field = e.target as HTMLSelectElement | HTMLInputElement
  if (field.dataset.a === 'move') return void move(Number(field.dataset.id), field.value)
  if (field.dataset.a === 'field') return void setField(field.dataset.v ?? '', field.value.trim())
}

function onInput(e: Event) {
  const field = e.target as HTMLElement
  if (!sheet || !(field instanceof HTMLTextAreaElement)) return
  sheet.draft.text = field.value
  suggest()
}

function onKey(e: KeyboardEvent) {
  const isWriting = (e.target as HTMLElement).id === 'comment'
  if (isWriting) return onCommentKey(e) ? e.preventDefault() : undefined
  if (e.key === 'Escape' && sheet && mode === 'board') return sending ? closeSending(true) : closeSheet()
  if (e.key === 'Escape' && isMenuOpen) {
    isMenuOpen = false
    draw()
    $<HTMLElement>('.pick')?.focus()
    return
  }
  if (e.key === 'Escape' && sending) return closeSending(true)
  const tab = (e.target as Element).closest<HTMLElement>('[role=tab]')
  if (tab && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) {
    const at = SCOPES.indexOf(tab.dataset.v as Scope)
    const next = SCOPES[(at + (e.key === 'ArrowRight' ? 1 : -1) + SCOPES.length) % SCOPES.length]!
    pickScope(next)
    queueMicrotask(() => $<HTMLElement>(`[data-f="tab-${next}"]`)?.focus())
  }
  // Enter in the token form signs in.
  if (e.key === 'Enter' && (e.target as HTMLElement).id === 'token') void saveToken()
}

/**
 * The theme's accent: its focus ring, else its primary. A theme that colours
 * neither, such as Orca's own, gets the blue Orca marks unread with. As the
 * cockpit sets it.
 */
function setAccent() {
  const root = document.documentElement
  const pen = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true })
  const isColoured = (color: string) => {
    if (!pen || !color) return false
    pen.clearRect(0, 0, 1, 1)
    pen.fillStyle = color
    pen.fillRect(0, 0, 1, 1)
    const [r = 0, g = 0, b = 0] = pen.getImageData(0, 0, 1, 1).data
    return Math.max(r, g, b) - Math.min(r, g, b) > 46
  }
  const read = (name: string) => getComputedStyle(root).getPropertyValue(name).trim()
  root.style.setProperty('--ac', [read('--orca-ring'), read('--orca-primary')].find(isColoured) ?? (root.classList.contains('dark') ? '#54a2ff' : '#2b7fff'))
}

async function start() {
  document.addEventListener('click', onClick)
  // A link of a comment never leads the frame away, whatever button presses it.
  document.addEventListener('auxclick', onClick)
  // Picking someone leaves the caret in the comment.
  document.addEventListener('mousedown', e => (e.target as Element).closest('.who') && e.preventDefault())
  document.addEventListener('input', onInput)
  document.addEventListener('change', onChange)
  document.addEventListener('keydown', onKey)
  // What the send menu hangs from moved under it.
  document.addEventListener('scroll', e => ['scroll', 'sheet'].includes((e.target as Element).id) && closeSending(), { capture: true, passive: true })
  addEventListener('resize', placeSending)
  orca.plugin.on('sent', next => {
    sent = next
    draw()
  })
  orca.plugin.on('notSent', ({ id, problem }) => toast(words.notSent(id, sayProblem(problem, words))))
  orca.plugin.on('moved', () => mode === 'board' && refresh())
  setAccent()
  orca.on('theme', setAccent)
  restore(await orca.storage.get(UI_KEY).catch(() => null))
  drawNow()
  void orca.plugin.request('sent').then(kept => {
    sent = kept
    draw()
  }, () => {})
  const connection = await orca.plugin.request('connection').catch(() => null)
  if (!connection || connection.auth === 'none' || !connection.place) await openSetup()
  else await loadBoard(false)
  setInterval(() => mode === 'board' && refresh(), REFRESH_MS)
  setInterval(() => mode === 'board' && draw(), TICK_MS)
}

// Geist, Orca's face, ships with the plugin: Orca does not load it in frames.
void new FontFace('Geist', `url(${asset('../assets/Geist-Variable.woff2')})`, { weight: '100 900' })
  .load()
  .then(f => document.fonts.add(f))
  .catch(() => {})

document.head.append(Object.assign(document.createElement('style'), { textContent: STYLE }))
void start().catch(e => {
  document.body.textContent = `The panel could not start: ${e instanceof Error ? e.message : String(e)}`
})
