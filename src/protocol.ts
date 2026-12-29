// The panel <-> worker contract, declared once: both sides read it.
import type { Board, BoardSummary, Comments, Connection, FromComment, Item, Page, Person, Place, Problem, Result, Scope, SendTargets, SendTo, SentItem } from './model'

export {}

declare module 'orca' {
  interface PluginRequests {
    /** How the worker reaches Azure DevOps, and the board the panel last showed. */
    connection: { output: Connection }
    /** Checks a personal access token against an organization, then keeps it. */
    'token.save': { input: { organization: string; token: string }; output: Result<null> }
    /** Forgets the kept token. */
    'token.forget': { output: Result<null> }
    /** The organizations the signed-in person belongs to; empty when Azure DevOps will not say. */
    organizations: { output: Result<string[]> }
    projects: { input: { organization: string }; output: Result<string[]> }
    teams: { input: { organization: string; project: string }; output: Result<string[]> }
    boards: { input: { organization: string; project: string; team: string }; output: Result<BoardSummary[]> }
    /** Shows another board from now on. */
    'place.set': { input: Place; output: Result<null> }
    /** The board shown, its columns and their counts. `fresh` reads it again instead of the copy kept. */
    board: { input: { fresh?: boolean }; output: Result<Board> }
    /** The first `count` items of a column for a scope, newest change first. */
    items: { input: { column: string; scope: Scope; count: number }; output: Result<Page> }
    /** Moves an item to a column of the board, and to the state the column takes for its type. */
    'item.move': { input: { id: number; column: string }; output: Result<Item> }
    /** Opens an item's page in a tab of Orca's own browser, in the focused workspace. */
    'item.open': { input: { id: number }; output: Result<null> }
    /** Opens a web address a comment links to, the same way. */
    'link.open': { input: { url: string }; output: Result<null> }
    /** The newest `count` comments of an item. */
    'item.comments': { input: { id: number; count: number }; output: Result<Comments> }
    /** Publishes a comment, in Markdown. Each `@Name` of `mentions` in the text becomes a mention of that person. */
    'item.comment': { input: { id: number; text: string; mentions: Pick<Person, 'id' | 'name'>[] }; output: Result<null> }
    /** The people of the organization a comment can mention, by the start of a name or an address. */
    people: { input: { query: string }; output: Result<Person[]> }
    /** What the send menu offers now. */
    'item.targets': { output: SendTargets }
    /** Hands an item to an agent, as a whole or from one of its comments, and keeps where it went. */
    'item.send': { input: { id: number; to: SendTo; comment?: FromComment }; output: Result<null> }
    /** Where the items sent went. */
    sent: { output: SentItem[] }
    /** Brings the agent an item was sent to to the front. */
    'sent.show': { input: { url: string; comment?: number }; output: Result<null> }
  }
  interface PluginPanelEvents {
    /** Posted when where the items went changes. */
    sent: SentItem[]
    /** An item answered as sent could not be, in the end. */
    notSent: { id: number; problem: Problem }
    /** Posted when a Claude Code session says that it moved a card: the board has to be read again. */
    moved: null
  }
}
