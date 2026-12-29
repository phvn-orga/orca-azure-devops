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
  /** How many comments it has. */
  comments: number
  /** Its short fields that hold something, the ones the team added first. */
  fields: Field[]
}

/** A field of an item, as its form shows it. */
export type Field = {
  /** Its reference name, such as `Custom.Module`. */
  name: string
  /** The form's label; null for a field the form does not show, which the panel names. */
  label: string | null
  value: string | number | boolean
  /** Whether `value` is an ISO date. */
  isDate: boolean
}

export type Comment = {
  id: number
  author: string
  /** What a reply mentions them by; empty when Azure DevOps does not say. */
  authorId: string
  isMine: boolean
  /** When it was written, epoch milliseconds. */
  at: number
  /** What Azure DevOps rendered. Anyone wrote it: the panel cleans it before it draws it. */
  html: string
}

/** An item's newest comments, newest first: the first `comments.length` of `total`. */
export type Comments = { comments: Comment[]; total: number }

/** Someone a comment can mention. `id` is what Azure DevOps knows them by in the organization. */
export type Person = { id: string; name: string; mail: string }

/** One column's items for one scope: the first `items.length` of `total`. */
export type Page = { items: Item[]; total: number }

export type AgentState = 'working' | 'blocked' | 'waiting' | 'done'

/** What the send menu offers: the agents open in the focused workspace, the agent types installed, the Git projects a workspace can be created in. */
export type SendTargets = {
  agents: { terminalId: string; title: string; state: AgentState; stateStartedAt: number }[]
  types: { id: string; name: string }[]
  projects: { id: string; name: string }[]
}

/** Where to send an item: an open agent, a new one in the focused workspace, or a new workspace of a project with an agent started in it. */
export type SendTo = { kind: 'agent'; terminalId: string } | { kind: 'newAgent'; type: string } | { kind: 'newWorkspace'; type: string; projectId: string }

/** The comment of an item an agent is started from. */
export type FromComment = Pick<Comment, 'id' | 'author'>

/** Where an item was sent, as a whole or from one of its comments. Its URL names it: numbers repeat from one organization to another. */
export type SentItem = {
  id: number
  url: string
  /** The id of the board it was sent from. */
  board: string
  /** What the panel names it by: the agent's title, or the workspace's name. */
  title: string
  workspaceId: string
  terminalId: string | null
  /** The comment it was sent from; absent when the item was sent as a whole. */
  comment?: number
}

/** Comments an item's page loads at a time. */
export const COMMENTS_PAGE = 20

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
  /** Orca's side of handing an item over: a code `sayProblem` knows, or Orca's own words. */
  | { kind: 'orca'; detail: string }

export type Result<T> = { ok: true; value: T } | { ok: false; problem: Problem }
