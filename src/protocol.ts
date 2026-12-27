// The panel <-> worker contract, declared once: both sides read it.
import type { Board, BoardSummary, Connection, Item, Page, Place, Result, Scope } from './model'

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
  }
}
