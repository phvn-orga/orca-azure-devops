// What the mod knows without the engine: the card a launch prompt names, what
// the agent is told and answered, and the change that moves a card.

/** A card handed to the session from the panel. */
export type Card = {
  id: number
  title: string
  organization: string
  project: string
  team: string
  /** The board's name. */
  board: string
  /** The column the agent last heard the card is in; null until it read the board. */
  column: string | null
}

const one = (text: string) => decodeURIComponent(text)

/**
 * The card named by the first sentence of the panel's prompt, which its
 * promptFor writes (src/send.ts): change both together. Null for any other prompt.
 */
export const cardFrom = (prompt: string): Card | null => {
  const m = /^Work on the Azure DevOps work item #(\d+) "(.*)" \(https:\/\/dev\.azure\.com\/([^/\s]+)\/([^/\s]+)\/_workitems\/edit\/(\d+)\), on the board "(.+)" of the team "(.+?)"\. Read its /.exec(prompt.trimStart())
  if (!m || m[1] !== m[5]) return null
  try {
    return { id: Number(m[1]), title: m[2]!, organization: one(m[3]!), project: one(m[4]!), team: m[7]!, board: m[6]!, column: null }
  } catch {
    return null
  }
}

const isSame = (a: Card, b: Card) => a.id === b.id && a.organization === b.organization

/** The session's cards with one more, last; the same one handed again keeps what the agent knows of it. */
export const withCard = (cards: readonly Card[], card: Card): Card[] => {
  const kept = cards.find(c => isSame(c, card) && c.board === card.board && c.team === card.team)
  return [...cards.filter(c => !isSame(c, card)), { ...card, column: kept?.column ?? null }]
}

/** Whether `session.load` resumes a saved conversation, bound by its id alone; a clear, a branch and a rewind give rows. */
export const isResume = (e: { id?: string; messages?: readonly unknown[] }) => e.id !== undefined && e.messages === undefined

export const isCard = (v: unknown): v is Card => {
  const c = v as Partial<Record<keyof Card, unknown>> | null
  return !!c && typeof c.id === 'number' && [c.title, c.organization, c.project, c.team, c.board].every(x => typeof x === 'string') && (c.column === null || typeof c.column === 'string')
}

// ---- The tool ----

export const TOOL = {
  name: 'move_card',
  title: 'Move the card',
  description: [
    'Reads or moves the Azure Boards card this session was launched for, so that the board shows where the work stands.',
    'Without column: answers the column the card is in, and every column of its board in order, each with what the team wrote of it. Call it that way first.',
    'With column: moves the card there, and to the state that column takes.',
    'Move it when the work enters another stage, at that moment, never several stages at once at the end.',
    'The card was moved by someone else since you last heard of it: nothing moves, the answer says where it is now, and you decide again.',
  ].join(' '),
  inputSchema: {
    type: 'object',
    properties: {
      item: { type: 'integer', description: "The work item's number." },
      column: { type: 'string', description: "The column to move the card to, by its exact name. Left out, the board is read and nothing moves." },
    },
    required: ['item'],
  },
}

const named = (c: Card) => `#${c.id} "${c.title}" (board "${c.board}", team "${c.team}")`

/** What the agent is told when a card is handed over, and again once a compaction took that away. */
export const instruction = (cards: readonly Card[]) =>
  [
    `The person launched this work from their Azure Boards panel: ${cards.map(named).join(', ')}. Keep ${cards.length > 1 ? 'each card' : 'its card'} in the column where the work stands, with the ${TOOL.name} tool. They asked for it by launching the work there: move it without asking, and say so in a few words.`,
    '',
    '- Read the board with the tool before you start: the columns and what the team wrote of them say what each stage means. Where nothing is written, go by the name and the order.',
    '- Move the card as soon as the work enters another stage, and only on what you have seen: a pull request that is open, a review that was given, a check that passed.',
    '- A column where someone else acts (a review, a validation) is where the card waits for them: bring it there once your part is ready, and take it further only once you have seen that they did theirs. Work sent back moves the card back.',
    '- The last column means delivered, in production. Bring the card there only once you have seen the deployment to production that carries this work succeed, its CI green: a merge is not enough.',
    '- When a move is refused, say why, and go on with the work.',
    '- If the conversation is about other work than this, leave the card alone. A subagent does not move it.',
  ].join('\n')

// ---- The board ----

/** What Azure DevOps answers, the fields read only. */
export type RawBoard = {
  columns: { name: string; description?: string | null; isSplit: boolean | null; stateMappings: Record<string, string> }[]
  fields: { columnField: { referenceName: string }; doneField?: { referenceName: string } | null }
}
export type RawItem = { id: number; rev: number; fields: Record<string, unknown> }

const text = (v: unknown) => (typeof v === 'string' ? v : '')
export const typeOf = (item: RawItem) => text(item.fields['System.WorkItemType'])
export const columnOf = (board: RawBoard, item: RawItem) => text(item.fields[board.fields.columnField.referenceName])
export const assigneeOf = (item: RawItem) => text((item.fields['System.AssignedTo'] as { displayName?: unknown } | undefined)?.displayName) || 'nobody'

/** The column a name means: the exact one, else the only one that differs by case or spaces around. */
export const columnNamed = (board: RawBoard, name: string) => {
  const loose = (s: string) => s.trim().toLowerCase()
  const near = board.columns.filter(c => loose(c.name) === loose(name))
  return board.columns.find(c => c.name === name) ?? (near.length === 1 ? near[0] : undefined)
}

/** The most kept of what the team wrote of one column. */
export const DESCRIPTION_MAX = 1500

/** Where the card is, and the board's columns with what the team wrote of each. */
export const boardText = (card: Card, board: RawBoard, item: RawItem): string => {
  const at = columnOf(board, item)
  const type = typeOf(item)
  const columns = board.columns.map((c, i) => {
    const written = (c.description ?? '').trim()
    const shown = written.length > DESCRIPTION_MAX ? `${written.slice(0, DESCRIPTION_MAX)} [cut]` : written
    const notes = [...(c.name === at ? ['the card is here'] : []), ...(c.stateMappings[type] ? [] : [`takes no ${type}`])]
    return `${i + 1}. ${c.name}${notes.length ? ` (${notes.join(', ')})` : ''}${shown ? `\n${shown.replace(/^/gm, '   ')}` : ''}`
  })
  return `#${card.id}, a ${type} assigned to ${assigneeOf(item)}, is in ${at ? `"${at}"` : 'no column of this board'}. The columns of "${card.board}", in order, with what the team wrote of them:\n${columns.join('\n')}`
}

export type PatchOp = { op: 'add' | 'test'; path: string; value: unknown }

/**
 * The change that moves the card, the panel's own (movePatch in src/board.ts):
 * the board's column field, and the state the column takes for the item's type
 * when it differs. The revision is tested first, so a change made meanwhile is
 * refused rather than overwritten. Null when the column takes no item of that type.
 */
export const movePatch = (board: RawBoard, item: RawItem, column: RawBoard['columns'][number]): PatchOp[] | null => {
  const state = column.stateMappings[typeOf(item)]
  if (!state) return null
  const doneField = board.columns.some(c => c.isSplit) ? board.fields.doneField?.referenceName : undefined
  return [
    { op: 'test', path: '/rev', value: item.rev },
    { op: 'add', path: `/fields/${board.fields.columnField.referenceName}`, value: column.name },
    ...(state === item.fields['System.State'] ? [] : [{ op: 'add' as const, path: '/fields/System.State', value: state }]),
    ...(doneField ? [{ op: 'add' as const, path: `/fields/${doneField}`, value: false }] : []),
  ]
}
