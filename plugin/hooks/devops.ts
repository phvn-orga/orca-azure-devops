// The Azure DevOps calls of the mod, signed by the Azure CLI: its token is
// asked for when needed, kept in memory only, and never logged nor shown to
// the agent. The panel's personal access token stays in Orca's secrets, out of
// reach here.

import type { EngineInterface } from 'claude-code'

import type { Card, PatchOp, RawBoard, RawItem } from './rules'

type $ = EngineInterface

/** Azure DevOps, as Microsoft Entra ID names it. */
const RESOURCE = '499b84ac-1321-427f-aa17-267ca6975798'
/** A token is asked for again this long before it ends, and kept this long when its end is unknown (ms). */
const MARGIN_MS = 5 * 60_000
const KEEP_MS = 10 * 60_000

/** What went wrong, in words for the agent. */
export class DevOpsError extends Error {}

let token: { value: string; until: number } | null = null

function isWindows($: $): boolean {
  return !$.plugin.root.startsWith('/')
}

/** The home folder, as the panel's worker finds it: on Windows the profile's, whatever `HOME` a shell set. */
export async function homeOf($: $): Promise<string> {
  return (isWindows($) ? await $.env.get('USERPROFILE') : await $.env.get('HOME')) ?? ''
}

async function tokenOf($: $): Promise<string> {
  const now = await $.clock.now()
  if (token && token.until > now) return token.value
  token = null
  const args = ['account', 'get-access-token', '--resource', RESOURCE, '--output', 'json']
  // On Windows the CLI is a batch file, which only cmd.exe runs.
  const ran = await $.process.run(isWindows($) ? ['cmd.exe', '/d', '/c', 'az', ...args] : ['az', ...args]).catch(() => null)
  if (!ran) throw new DevOpsError('the Azure CLI (az) did not run: it has to be installed, and signed in with az login')
  try {
    if (ran.exitCode !== 0) throw new Error()
    const answer = JSON.parse(ran.stdout) as { accessToken?: unknown; expires_on?: unknown }
    if (typeof answer.accessToken !== 'string' || !answer.accessToken) throw new Error()
    const ends = Number(answer.expires_on) * 1000
    token = { value: answer.accessToken, until: ends > now ? ends - MARGIN_MS : now + KEEP_MS }
    return token.value
  } catch {
    // What the CLI printed is not repeated: it may hold more than the agent needs.
    throw new DevOpsError('the Azure CLI gave no token for Azure DevOps: the person has to sign in with az login')
  }
}

async function call<T>($: $, url: string, patch?: PatchOp[]): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const headers = { Authorization: `Bearer ${await tokenOf($)}`, Accept: 'application/json', ...(patch ? { 'Content-Type': 'application/json-patch+json' } : {}) }
    const response = await $.http
      .fetch(`${url}?api-version=7.1`, { method: patch ? 'PATCH' : 'GET', headers, ...(patch ? { body: JSON.stringify(patch) } : {}), redirect: 'manual' })
      .catch(() => null)
    if (!response) throw new DevOpsError(patch ? 'Azure DevOps did not answer: the card may have moved, read the board again' : 'Azure DevOps did not answer')
    let body: { message?: unknown } | null = null
    try {
      body = JSON.parse(response.text)
    } catch {}
    // A refused sign-in is a 401, or the sign-in page: a 203, a redirect, or a page that is not JSON.
    if (response.status === 401 || response.status === 203 || (response.status >= 300 && response.status < 400) || (response.ok && !body)) {
      token = null
      // The token may have been revoked before it ended: one more try with a new one.
      if (attempt === 0) continue
      throw new DevOpsError('Azure DevOps refused the account the Azure CLI is signed in with')
    }
    if (!response.ok) throw new DevOpsError(`Azure DevOps refused: ${typeof body?.message === 'string' ? body.message : `HTTP ${response.status}`}`)
    return body as T
  }
}

const base = (c: Card) => `https://dev.azure.com/${encodeURIComponent(c.organization)}/${encodeURIComponent(c.project)}`
const itemUrl = (c: Card) => `${base(c)}/_apis/wit/workitems/${c.id}`

export async function readCard($: $, card: Card): Promise<{ board: RawBoard; item: RawItem }> {
  // One after the other: the first call may have to ask the CLI for a token.
  const board = await call<RawBoard>($, `${base(card)}/${encodeURIComponent(card.team)}/_apis/work/boards/${encodeURIComponent(card.board)}`)
  return { board, item: await call<RawItem>($, itemUrl(card)) }
}

export function patchCard($: $, card: Card, patch: PatchOp[]): Promise<RawItem> {
  return call<RawItem>($, itemUrl(card), patch)
}
