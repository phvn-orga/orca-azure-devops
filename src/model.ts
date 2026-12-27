// What the panel and the worker share about a board: where it lives, its
// columns as the board defines them, and the work items shown in them.

/** The board the panel shows, as the person picked it. */
export type Place = {
  organization: string
  project: string
  team: string
  /** The board's id; null until one is picked, then the team's first board. */
  board: string | null
}

/** Who the counts and rows are about. */
export type Scope = 'mine' | 'team' | 'all'
export const SCOPES: readonly Scope[] = ['mine', 'team', 'all']

/** How the worker reaches Azure DevOps: the Azure CLI's sign-in, a personal access token, or neither yet. */
export type AuthKind = 'cli' | 'pat' | 'none'

/** Where secrets would be kept: `unavailable` means Orca cannot store a token on this machine. */
export type Protection = 'os-keyring' | 'unavailable'

export type Connection = {
  auth: AuthKind
  protection: Protection | null
  place: Place | null
}

export type Column = {
  name: string
  /** The state each work item type takes in this column. */
  stateOf: Record<string, string>
  /** How many items the column holds for each scope; the last column counts recent ones only. */
  total: Record<Scope, number>
}

export type BoardSummary = { id: string; name: string }

export type Board = {
  place: Place & { board: string }
  name: string
  boards: BoardSummary[]
  columns: Column[]
  /** The colour of each work item type, `#rrggbb`. */
  colours: Record<string, string>
  /** The team's sprint today, when it has one. */
  iteration: string | null
  /** When the worker read it, epoch milliseconds. */
  readAt: number
}

export type Item = {
  id: number
  rev: number
  title: string
  type: string
  state: string
  column: string
  area: string
  /** Display name of the person it is assigned to; null when nobody. */
  assignee: string | null
  isMine: boolean
  /** Last change, epoch milliseconds. */
  changedAt: number
  url: string
}

/** One column's items for one scope: the first `items.length` of `total`. */
export type Page = { items: Item[]; total: number }

/** Items a column loads at a time. */
export const PAGE = 20

/** The last column shows the items that reached it within this many days. */
export const RECENT_DAYS = 14

/** Why a request failed, for the person to act on. */
export type Problem =
  | { kind: 'auth'; detail: string }
  | { kind: 'missing'; detail: string }
  | { kind: 'network'; detail: string }
  | { kind: 'refused'; detail: string }

export type Result<T> = { ok: true; value: T } | { ok: false; problem: Problem }
