// A board as Azure DevOps defines it, turned into what the worker queries:
// the WIQL that finds each column's items as the board shows them, the fields
// read for a row, and the change that moves an item to another column.

import { itemUrl } from './azure'
import type { Raw } from './azure'
import type { Field, Item, Place } from './model'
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
  /** The short fields each type's form shows, in the order the panel lists them. */
  forms: Record<string, FormField[]>
}

export type FormField = Pick<Field, 'name' | 'label' | 'isDate'>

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

/** Form controls that hold a short value; the others hold long texts, links and the discussion. */
const SHORT_CONTROLS = new Set(['FieldControl', 'DateTimeControl', 'WorkItemClassificationControl'])
/** What a row already shows, or what says nothing more than the state. */
const SHOWN_ELSEWHERE = new Set(['System.Id', 'System.Title', 'System.AssignedTo', 'System.AreaPath', 'System.ChangedDate', 'System.Reason'])
/** Fields worth reading that a form may leave out. */
const ALWAYS = ['Microsoft.VSTS.Common.Priority', 'System.BoardLane', 'System.Tags']

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
const unescapeXml = (value: string) => value.replace(/&(?:#(\d+)|#x([\da-f]+)|(amp|lt|gt|quot|apos));/gi, (_, dec, hex, name) => (name ? ENTITIES[name.toLowerCase()]! : String.fromCodePoint(dec ? Number(dec) : parseInt(hex, 16))))

/**
 * The short fields of a type's form, those the team added (`Custom.`) first,
 * each group in the form's order. In a label, `&` marks the shortcut letter
 * and `&&` stands for the character.
 */
export const formOf = (xml: string | undefined): FormField[] => {
  const found = new Map<string, FormField>()
  for (const [control] of (xml ?? '').matchAll(/<Control\b[^>]*>/g)) {
    const read = (name: string) => unescapeXml(new RegExp(`\\s${name}="([^"]*)"`).exec(control)?.[1] ?? '')
    const name = read('FieldName')
    const label = read('Label').replace(/&(&?)/g, '$1').trim()
    if (!name || !label || found.has(name) || !SHORT_CONTROLS.has(read('Type')) || SHOWN_ELSEWHERE.has(name)) continue
    found.set(name, { name, label, isDate: read('Type') === 'DateTimeControl' })
  }
  for (const name of ALWAYS) if (!found.has(name)) found.set(name, { name, label: null, isDate: false })
  const isCustom = (f: FormField) => f.name.startsWith('Custom.')
  const all = [...found.values()]
  return [...all.filter(isCustom), ...all.filter(f => !isCustom(f))]
}

export const defOf = (project: string, board: Raw['board'], fields: Raw['teamFields'], settings: Raw['teamSettings'], workItemTypes: Raw['type'][]): BoardDef => {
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
    forms: Object.fromEntries(types.map(name => [name, formOf(workItemTypes.find(t => t.name === name)?.xmlForm)])),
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

/** The fields a row and what it unfolds need. */
export const fieldsOf = (def: BoardDef) => [
  ...new Set([
    ...['System.Id', 'System.Title', 'System.WorkItemType', 'System.State', 'System.AreaPath', 'System.AssignedTo', 'System.ChangedDate', 'System.CommentCount', def.columnField],
    ...Object.values(def.forms).flatMap(form => form.map(f => f.name)),
  ]),
]

const text = (v: unknown) => (typeof v === 'string' ? v : '')

/** What a field holds, as the panel shows it; null when it holds nothing. */
const valueOf = (name: string, raw: unknown): Field['value'] | null => {
  if (typeof raw === 'number' || typeof raw === 'boolean') return raw
  const value = text(typeof raw === 'object' && raw ? (raw as { displayName?: unknown }).displayName : raw).trim()
  return (name === 'System.IterationPath' ? value.split('\\').at(-1) : value) || null
}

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
    comments: Number(f['System.CommentCount']) || 0,
    fields: (def.forms[text(f['System.WorkItemType'])] ?? []).flatMap(field => {
      const value = valueOf(field.name, f[field.name])
      return value === null ? [] : [{ ...field, value }]
    }),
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
