// The contract of the local HTTP API between the Orca worker, which serves it,
// and the Claude Code mod, its client: the mod says that it moved a card, so
// that the panel reads the board again at once.
//
// Both sides load this file: it stands here since a mod can import nothing
// outside its own folder, and imports nothing, so that it loads in Orca too.
//
// The worker listens on 127.0.0.1, on a free port, and writes where to an
// address file only the user can read. The one request says nothing of the card
// nor of the session, so an address file left by a worker that was killed gives
// nothing away to whatever took its port.
//
//   POST /v1/moved    TOKEN_HEADER: the address file's token    -> 204

/** Raised by any change an older reader would misread: an address file of another version is left alone. */
export const API_VERSION = 1

/** The only address the worker binds. */
export const API_HOST = '127.0.0.1'

/** A header of its own also keeps web pages out: a browser asks before it sends one to another site. */
export const TOKEN_HEADER = 'x-azure-boards-token'

export const MOVED_PATH = '/v1/moved'

/** What the worker writes once it listens, and removes when it stops. */
export type Address = { version: number; port: number; token: string }

/** Where the address file is, under the home folder. XDG_CACHE_HOME is not followed: Orca does not hand it to its plugins, so the two sides would look in different places. */
export const addressPath = (home: string): string => `${home}/.cache/orca-azure-boards/api.json`

/** The address a file's text holds, or null when it is not one this version speaks to. */
export const addressFrom = (text: string): Address | null => {
  try {
    const a = JSON.parse(text)
    if (a?.version !== API_VERSION || !Number.isInteger(a.port) || a.port < 1 || a.port > 65535) return null
    if (typeof a.token !== 'string' || a.token === '') return null
    return { version: a.version, port: a.port, token: a.token }
  } catch {
    return null
  }
}

export const movedUrl = (a: Address): string => `http://${API_HOST}:${a.port}${MOVED_PATH}`
