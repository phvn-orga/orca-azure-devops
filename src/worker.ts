// The plugin's worker: it signs in to Azure DevOps, reads the board the panel
// shows, moves its items and hands them to agents (./send). The panel asks;
// nothing runs while no panel does, and Orca stops the worker when it stays
// idle.
//
// A board is read whole once (its definition and every column's ids, which
// cost little), then its rows page by page as the panel opens columns. What is
// read is kept for the next asks; `board` with `fresh` reads it all again.

import { homedir } from 'node:os'

import type { OrcaWorkerApi } from 'orca/worker'

import './protocol'
import { addressPath } from '../plugin/hooks/api'
import { basicHeader, createAuth } from './auth'
import { AzureError, createAzure, organizationName } from './azure'
import type { Fetch, Raw } from './azure'
import { columnQuery, defOf, fieldsOf, itemOf, mineQuery, movePatch } from './board'
import type { BoardDef } from './board'
import { commentOf, peopleOf, withMentions } from './comments'
import type { Board, Item, Place, Problem, Protection, Result, Scope } from './model'
import { orcaCli, runCli, urlArgument } from './run'
import { createSend } from './send'
import { startApi } from './server'

/** What the worker reaches the world through; the tests give their own. */
export const SOURCES: { fetch: Fetch; run: typeof runCli; now: () => number; serve: typeof startApi } = {
  fetch: (url, init) => fetch(url, init),
  run: runCli,
  now: Date.now,
  serve: startApi,
}

/** A board read this recently is shown again without reading it. */
export const KEEP_MS = 60_000
export const PLACE_KEY = 'place'

type Snapshot = {
  key: string
  def: BoardDef
  board: Board
  /** Each column's ids, newest change first. */
  ids: Map<string, number[]>
  mine: Set<number>
}

const isText = (v: unknown): v is string => typeof v === 'string' && v.trim() !== ''

export const isPlace = (v: unknown): v is Place => {
  const p = v as Partial<Place> | null
  return !!p && isText(p.organization) && isText(p.project) && isText(p.team) && (p.board === null || isText(p.board))
}

/** `#rrggbb` from what Azure DevOps gives, such as `CC293D`. */
export const colourOf = (raw: string | undefined) => (raw && /^[0-9a-f]{6}$/i.test(raw) ? `#${raw.toLowerCase()}` : '#808080')

/** The sprint a team is in today, if one runs now. */
export const sprintOf = (iteration: Raw['iteration'] | null, now: number): string | null => {
  const start = Date.parse(iteration?.attributes?.startDate ?? '')
  const finish = Date.parse(iteration?.attributes?.finishDate ?? '')
  if (!iteration || Number.isNaN(finish)) return null
  // A sprint's finish date is its last day.
  return (Number.isNaN(start) || start <= now) && now < finish + 24 * 3600_000 ? iteration.name : null
}

let stop: () => Promise<void> = async () => {}

/** Orca awaits it, for 2 s at most, before the worker stops. */
export function deactivate() {
  return stop()
}

export default function activate(orca: OrcaWorkerApi, sources = SOURCES): void {
  const auth = createAuth({ run: sources.run, secrets: orca.secrets, now: sources.now })
  const azure = createAzure({ fetch: sources.fetch, auth })
  const details = new Map<number, Item>()
  const send = createSend({
    orca,
    run: sources.run,
    onChange: sent => orca.panels.post('sent', sent),
    onLate: (id, problem) => orca.panels.post('notSent', { id, problem }),
  })
  let snapshot: Snapshot | null = null
  let reading: { key: string; done: Promise<Snapshot> } | null = null
  /** Who is signed in, by organization. */
  const me = new Map<string, string>()
  let isStopped = false
  const api = sources
    .serve({
      file: addressPath(homedir()),
      onMoved() {
        // A read under way may have started before the move: it is dropped, and the panel asks for another.
        reading = null
        orca.panels.post('moved', null)
      },
    })
    .catch(e => {
      // Without it the panel only waits for its next refresh to show what a session moved.
      if (!isStopped) orca.log(`Sessions cannot say that they moved a card: ${e instanceof Error ? e.message : String(e)}`)
      return null
    })
  stop = async () => {
    isStopped = true
    await (await api)?.close()
  }

  async function attempt<T>(work: () => Promise<T>): Promise<Result<T>> {
    try {
      return { ok: true, value: await work() }
    } catch (e) {
      if (e instanceof AzureError) return { ok: false, problem: e.problem }
      if (!isStopped) orca.log(`Unexpected failure: ${e instanceof Error ? e.message : String(e)}`)
      return { ok: false, problem: { kind: 'refused', detail: e instanceof Error ? e.message : String(e) } }
    }
  }

  const fail = (problem: Problem): never => {
    throw new AzureError(problem)
  }

  async function savedPlace(): Promise<Place | null> {
    const kept = await orca.storage.get(PLACE_KEY).catch(() => null)
    return isPlace(kept) ? kept : null
  }

  async function read(place: Place, key: string): Promise<Snapshot> {
    const { organization: o, project: p, team: t } = place
    const boards = await azure.boards(o, p, t)
    const id = boards.find(b => b.id === place.board)?.id ?? boards[0]?.id ?? fail({ kind: 'missing', detail: 'board' })
    const [raw, fields, settings, iteration, types] = await Promise.all([
      azure.board(o, p, t, id),
      azure.teamFields(o, p, t),
      azure.teamSettings(o, p, t),
      azure.currentIteration(o, p, t).catch(() => null),
      azure.types(o, p),
    ])
    const def = defOf(p, raw, fields, settings, types)
    const [mine = [], ...lists] = await Promise.all([azure.wiql(o, p, t, mineQuery(def)), ...def.columns.map(c => azure.wiql(o, p, t, columnQuery(def, c.name)))])
    const mineSet = new Set(mine)
    const ids = new Map(def.columns.map((c, i) => [c.name, lists[i] ?? []]))
    const colourByType = new Map(types.map(ty => [ty.name, colourOf(ty.color)]))
    const board: Board = {
      place: { ...place, board: raw.id },
      name: raw.name,
      boards,
      columns: def.columns.map(c => {
        const all = ids.get(c.name) ?? []
        const own = all.filter(n => mineSet.has(n)).length
        return { name: c.name, stateOf: c.stateOf, total: { mine: own, team: all.length - own, all: all.length } }
      }),
      colours: Object.fromEntries(def.types.map(ty => [ty, colourByType.get(ty) ?? colourOf(undefined)])),
      iteration: sprintOf(iteration, sources.now()),
      readAt: sources.now(),
    }
    details.clear()
    return { key, def, board, ids, mine: mineSet }
  }

  /** The board shown: the copy kept when it is recent enough, else read again, once however many ask. */
  async function current(maxAge: number): Promise<Snapshot> {
    const place = (await savedPlace()) ?? fail({ kind: 'missing', detail: 'place' })
    const key = JSON.stringify(place)
    if (snapshot?.key === key && sources.now() - snapshot.board.readAt < maxAge) return snapshot
    if (reading?.key === key) return reading.done
    const done = read(place, key)
    reading = { key, done }
    try {
      const got = await done
      // A read for a board shown no longer is dropped.
      if (reading?.done === done) {
        snapshot = got
        keepSent(got)
      }
      return got
    } finally {
      if (reading?.done === done) reading = null
    }
  }

  /** An item in the last column, or on the board no longer, is done: where it was sent is forgotten. */
  const keepSent = ({ board, def, ids }: Snapshot) => void send.keep(board.place.board, new Set(def.columns.slice(0, -1).flatMap(c => ids.get(c.name) ?? [])))

  const inScope = (snap: Snapshot, scope: Scope) => (id: number) => scope === 'all' || snap.mine.has(id) === (scope === 'mine')

  /** An item the panel shows. A fresh read of the board forgets the rows, and an item's page may outlive its row: it is read again then. */
  async function itemById(id: number): Promise<Item> {
    const kept = details.get(id)
    if (kept) return kept
    const { def, mine, board } = await current(Infinity)
    const [raw] = await azure.items(board.place.organization, board.place.project, [id], fieldsOf(def))
    const item = itemOf(raw ?? fail({ kind: 'missing', detail: String(id) }), def, board.place, mine)
    details.set(id, item)
    return item
  }

  const { panels } = orca

  panels.handle('connection', async () => {
    const protection: Protection | null = orca.host.has('secrets.protection') ? ((await orca.host.call('secrets.protection', {}).catch(() => null))?.status ?? null) : null
    return { auth: await auth.kind(), protection, place: await savedPlace() }
  })

  panels.handle('token.save', ({ organization, token }) =>
    attempt(async () => {
      const name = organizationName(organization)
      if (!isText(name) || !isText(token)) fail({ kind: 'refused', detail: 'empty' })
      if (!(await azure.check(name, basicHeader(token.trim())))) fail({ kind: 'auth', detail: 'pat' })
      await auth.saveToken(token.trim()).catch(() => fail({ kind: 'refused', detail: 'keyring' }))
      snapshot = null
      me.clear()
      return null
    }),
  )

  panels.handle('token.forget', () =>
    attempt(async () => {
      await auth.forgetToken()
      snapshot = null
      me.clear()
      return null
    }),
  )

  panels.handle('organizations', () => attempt(() => azure.organizations()))
  panels.handle('projects', ({ organization }) => attempt(() => azure.projects(organizationName(organization))))
  panels.handle('teams', ({ organization, project }) => attempt(() => azure.teams(organizationName(organization), project)))
  panels.handle('boards', ({ organization, project, team }) => attempt(() => azure.boards(organizationName(organization), project, team)))

  panels.handle('place.set', place =>
    attempt(async () => {
      const next = { ...place, organization: organizationName(place?.organization ?? '') }
      if (!isPlace(next)) fail({ kind: 'refused', detail: 'place' })
      await orca.storage.set(PLACE_KEY, next)
      return null
    }),
  )

  panels.handle('board', input => attempt(async () => (await current(input?.fresh ? 0 : KEEP_MS)).board))

  panels.handle('items', ({ column, scope, count }) =>
    attempt(async () => {
      const snap = await current(Infinity)
      const shown = (snap.ids.get(column) ?? []).filter(inScope(snap, scope))
      const wanted = shown.slice(0, Math.max(0, Math.min(count, shown.length)))
      const missing = wanted.filter(id => !details.has(id))
      if (missing.length) {
        const { organization: o, project: p } = snap.board.place
        for (const raw of await azure.items(o, p, missing, fieldsOf(snap.def))) details.set(raw.id, itemOf(raw, snap.def, snap.board.place, snap.mine))
      }
      return { items: wanted.flatMap(id => details.get(id) ?? []), total: shown.length }
    }),
  )

  panels.handle('item.move', ({ id, column }) =>
    attempt(async () => {
      const snap = await current(Infinity)
      const { organization: o, project: p } = snap.board.place
      const item = await itemById(id)
      const patch = movePatch(snap.def, item, column) ?? fail({ kind: 'refused', detail: 'type' })
      const moved = itemOf(await azure.update(o, p, id, patch), snap.def, snap.board.place, snap.mine)
      details.set(id, moved)
      // The item leaves its column and heads the new one, as the newest change.
      for (const [name, list] of snap.ids) snap.ids.set(name, name === moved.column ? [id, ...list.filter(n => n !== id)] : list.filter(n => n !== id))
      snap.board = {
        ...snap.board,
        columns: snap.board.columns.map(c => {
          const all = snap.ids.get(c.name) ?? []
          const own = all.filter(n => snap.mine.has(n)).length
          return { ...c, total: { mine: own, team: all.length - own, all: all.length } }
        }),
      }
      keepSent(snap)
      return moved
    }),
  )

  /** Opens an address in a tab of Orca's browser, in the focused workspace. */
  async function openTab(url: string): Promise<null> {
    const workspaceId = (await orca.host.call('workspace.readContext').catch(() => null))?.workspaceId ?? fail({ kind: 'orca', detail: 'noWorkspace' })
    // No host method opens a tab of Orca's browser: its CLI does.
    const selector = workspaceId.startsWith('folder:') ? workspaceId : `id:${workspaceId}`
    const ran = await sources.run(orcaCli(), ['browser', 'tab', 'create', '--url', urlArgument(url), '--worktree', selector, '--focus', '--json'])
    return ran.code === 0 ? null : fail({ kind: 'orca', detail: ran.stderr.trim() || ran.stdout.trim() || 'browser' })
  }

  panels.handle('item.open', ({ id }) => attempt(async () => openTab((await itemById(id)).url)))
  panels.handle('link.open', ({ url }) => attempt(async () => (/^https?:\/\//i.test(url) && URL.canParse(url) ? openTab(new URL(url).href) : fail({ kind: 'refused', detail: url }))))

  panels.handle('item.comments', ({ id, count }) =>
    attempt(async () => {
      const { organization: o, project: p } = (await current(Infinity)).board.place
      const [read, mine] = await Promise.all([azure.comments(o, p, id, Math.max(1, count)), me.get(o) ?? azure.me(o).catch(() => null)])
      if (mine) me.set(o, mine)
      const item = details.get(id)
      if (item) details.set(id, { ...item, comments: read.total })
      return { comments: read.comments.map(c => commentOf(c, mine)), total: read.total }
    }),
  )

  // Answers nothing of the new comment: a failure past the publication would pass for a refusal, and invite to publish twice.
  panels.handle('item.comment', ({ id, text, mentions }) =>
    attempt(async () => {
      if (!isText(text)) fail({ kind: 'refused', detail: 'empty' })
      const { organization: o, project: p } = (await current(Infinity)).board.place
      await azure.addComment(o, p, id, withMentions(text.trim(), mentions))
      return null
    }),
  )

  panels.handle('people', ({ query }) =>
    attempt(async () => {
      if (!isText(query)) return []
      return peopleOf(await azure.people((await current(Infinity)).board.place.organization, query.trim()))
    }),
  )

  panels.handle('item.targets', () => send.targets())
  panels.handle('item.send', ({ id, to, comment }) =>
    attempt(async () => {
      const snap = await current(Infinity)
      const item = details.get(id) ?? fail({ kind: 'missing', detail: String(id) })
      const got = await send.send(item, { id: snap.board.place.board, name: snap.board.name, team: snap.board.place.team }, to, comment)
      return got.ok ? null : fail(got.problem)
    }),
  )
  panels.handle('sent', () => send.view())
  panels.handle('sent.show', ({ url, comment }) => send.show(url, comment))
}
