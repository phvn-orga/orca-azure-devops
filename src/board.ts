// A board as Azure DevOps defines it, turned into what the worker queries:
// the WIQL that finds each column's items as the board shows them, the fields
// read for a row, and the change that moves an item to another column.

import { itemUrl } from './azure'
import type { Raw } from './azure'
import type { Item, Place } from './model'
import { RECENT_DAYS } from './model'

export type BoardDef = {
  name: string
  /** The field holding the item's column on this board; each team's board has its own. */
  columnField: string
  /** Split columns only: whether the item is in the column's Done half. */
  doneField: string | null
  columns: { name: string; stateOf: Record<string, string> }[]
  /** The work item types the board shows. */
  types: string[]
  /** The WIQL condition on the team's area. */
  area: string
  /** The team's backlog iteration, as WIQL names it; null when it is the whole project. */
  iterationPath: string | null
}

/** A WIQL string literal. */
export const quote = (text: string) => `'${text.replace(/'/g, "''")}'`

/**
 * The WIQL path of the team's backlog iteration. Azure DevOps gives the root as
 * an empty path, and other nodes as a classification path such as
 * `\Project\Iteration\Sprint 1`, which WIQL writes `Project\Sprint 1`.
 */
export const iterationPathOf = (project: string, backlog: Raw['teamSettings']['backlogIteration']): string | null => {
  const path = backlog?.path?.replace(/^\\+/, '') ?? ''
  if (!path) return null
  const parts = path.split('\\').filter(Boolean)
  if (parts[1]?.toLowerCase() === 'iteration') parts.splice(1, 1)
  if (parts[0]?.toLowerCase() !== project.toLowerCase()) parts.unshift(project)
  return parts.length > 1 ? parts.join('\\') : null
}

/** The team's area as a WIQL condition: each value, with what is under it when the team says so. */
export const areaOf = (fields: Raw['teamFields']) => {
  const field = `[${fields.field.referenceName}]`
  const each = fields.values.map(v => `${field} ${v.includeChildren ? 'UNDER' : '='} ${quote(v.value)}`)
  return each.length ? `(${each.join(' OR ')})` : '[System.Id] > 0'
}

export const defOf = (project: string, board: Raw['board'], fields: Raw['teamFields'], settings: Raw['teamSettings']): BoardDef => {
  const columns = board.columns.map(c => ({ name: c.name, stateOf: { ...c.stateMappings } }))
  const types = [...new Set(columns.flatMap(c => Object.keys(c.stateOf)))].sort()
  const isSplit = board.columns.some(c => c.isSplit)
  return {
    name: board.name,
    columnField: board.fields.columnField.referenceName,
    doneField: isSplit ? (board.fields.doneField?.referenceName ?? null) : null,
    columns,
    types,
    area: areaOf(fields),
    iterationPath: iterationPathOf(project, settings.backlogIteration),
  }
}

/** What every query of the board asks: its project, its types, the team's area and backlog iteration. */
const base = (def: BoardDef) =>
  [
    '[System.TeamProject] = @project',
    `[System.WorkItemType] IN (${def.types.map(quote).join(', ')})`,
    def.area,
    ...(def.iterationPath ? [`[System.IterationPath] UNDER ${quote(def.iterationPath)}`] : []),
  ].join(' AND ')

/** The items of one column, newest change first. The last column keeps the recent ones only, as a board does. */
export const columnQuery = (def: BoardDef, column: string) => {
  const isLast = def.columns.at(-1)?.name === column
  const recent = isLast ? ` AND [System.ChangedDate] >= @Today - ${RECENT_DAYS}` : ''
  return `SELECT [System.Id] FROM WorkItems WHERE ${base(def)} AND [${def.columnField}] = ${quote(column)}${recent} ORDER BY [System.ChangedDate] DESC`
}

/** The person's items on the board, whatever the column. */
export const mineQuery = (def: BoardDef) => `SELECT [System.Id] FROM WorkItems WHERE ${base(def)} AND [${def.columnField}] <> '' AND [System.AssignedTo] = @Me`

/** The fields a row needs. */
export const fieldsOf = (def: BoardDef) => ['System.Id', 'System.Title', 'System.WorkItemType', 'System.State', 'System.AreaPath', 'System.AssignedTo', 'System.ChangedDate', def.columnField]

const text = (v: unknown) => (typeof v === 'string' ? v : '')

export const itemOf = (raw: Raw['item'], def: BoardDef, place: Place, mine: ReadonlySet<number>): Item => {
  const f = raw.fields
  const person = f['System.AssignedTo'] as { displayName?: unknown } | undefined
  return {
    id: raw.id,
    rev: raw.rev,
    title: text(f['System.Title']),
    type: text(f['System.WorkItemType']),
    state: text(f['System.State']),
    column: text(f[def.columnField]),
    area: text(f['System.AreaPath']),
    assignee: person && typeof person.displayName === 'string' ? person.displayName : null,
    isMine: mine.has(raw.id),
    changedAt: Date.parse(text(f['System.ChangedDate'])) || 0,
    url: itemUrl(place.organization, place.project, raw.id),
  }
}

export type PatchOp = { op: 'add' | 'test'; path: string; value: unknown }

/**
 * The change that moves `item` to `column`: the board's column field, and the
 * state the column takes for the item's type when it differs. The revision is
 * tested first, so a change made meanwhile is refused rather than overwritten.
 * Null when the column takes no item of that type.
 */
export const movePatch = (def: BoardDef, item: Pick<Item, 'rev' | 'type' | 'state'>, column: string): PatchOp[] | null => {
  const state = def.columns.find(c => c.name === column)?.stateOf[item.type]
  if (!state) return null
  return [
    { op: 'test', path: '/rev', value: item.rev },
    { op: 'add', path: `/fields/${def.columnField}`, value: column },
    ...(state === item.state ? [] : [{ op: 'add' as const, path: '/fields/System.State', value: state }]),
    ...(def.doneField ? [{ op: 'add' as const, path: `/fields/${def.doneField}`, value: false }] : []),
  ]
}
