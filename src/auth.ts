// How the worker signs its calls to Azure DevOps. The Azure CLI first, when it
// is signed in: its token is asked for when needed and kept in memory only. A
// personal access token the person typed in the panel otherwise, kept in the
// plugin's encrypted secrets. Neither is ever logged nor sent to the panel.

import type { AuthKind } from './model'
import type { Ran } from './run'

/** Azure DevOps, as Microsoft Entra ID names it. */
export const DEVOPS_RESOURCE = '499b84ac-1321-427f-aa17-267ca6975798'
/** The secret the personal access token is kept under. */
export const TOKEN_KEY = 'token'
/** A CLI token is asked for again this long before it ends. */
const MARGIN_MS = 5 * 60_000
/** After the CLI could not give a token, it is not asked again before this. */
const CLI_RETRY_MS = 60_000

export type Secrets = {
  get(key: string): Promise<string | null>
  set(key: string, value: string): Promise<void>
  delete(key: string): Promise<void>
}

export type Run = (command: string, args: string[]) => Promise<Ran>

export type Credential = { kind: Exclude<AuthKind, 'none'>; header: string }

export const basicHeader = (token: string) => `Basic ${Buffer.from(`:${token}`).toString('base64')}`

/** When the CLI's token ends, from what `az account get-access-token` prints; null when it does not say. */
export const expiryOf = (answer: { expires_on?: unknown; expiresOn?: unknown }): number | null => {
  if (typeof answer.expires_on === 'number') return answer.expires_on * 1000
  if (typeof answer.expires_on === 'string' && /^\d+$/.test(answer.expires_on)) return Number(answer.expires_on) * 1000
  // Older CLIs print the local time only.
  const at = typeof answer.expiresOn === 'string' ? Date.parse(answer.expiresOn.replace(' ', 'T')) : NaN
  return Number.isNaN(at) ? null : at
}

export function createAuth(options: { run: Run; secrets: Secrets; now?: () => number }) {
  const { run, secrets } = options
  const now = options.now ?? Date.now
  const az = process.platform === 'win32' ? 'az.cmd' : 'az'
  let cli: { header: string; until: number } | null = null
  let cliRefusedAt = -Infinity
  let asking: Promise<Credential | null> | null = null

  const fromCli = async (): Promise<Credential | null> => {
    if (cli && cli.until > now()) return { kind: 'cli', header: cli.header }
    if (now() - cliRefusedAt < CLI_RETRY_MS) return null
    const ran = await run(az, ['account', 'get-access-token', '--resource', DEVOPS_RESOURCE, '--output', 'json'])
    try {
      if (ran.code !== 0) throw new Error('refused')
      const answer = JSON.parse(ran.stdout) as { accessToken?: unknown; tokenType?: unknown; expires_on?: unknown; expiresOn?: unknown }
      if (typeof answer.accessToken !== 'string' || !answer.accessToken) throw new Error('no token')
      const ends = expiryOf(answer) ?? now() + 30 * 60_000
      cli = { header: `Bearer ${answer.accessToken}`, until: ends - MARGIN_MS }
      return { kind: 'cli', header: cli.header }
    } catch {
      cli = null
      cliRefusedAt = now()
      return null
    }
  }

  const fromSecrets = async (): Promise<Credential | null> => {
    const token = await secrets.get(TOKEN_KEY).catch(() => null)
    return token ? { kind: 'pat', header: basicHeader(token) } : null
  }

  return {
    /** What to sign the next call with; null when the person has to give a token. One CLI call at a time. */
    credential(): Promise<Credential | null> {
      asking ??= (async () => (await fromCli()) ?? (await fromSecrets()))().finally(() => (asking = null))
      return asking
    },
    /** Azure DevOps refused a CLI token: the next call asks the CLI for another. */
    forget(kind: Credential['kind']) {
      if (kind === 'cli') cli = null
    },
    async kind(): Promise<AuthKind> {
      return (await this.credential())?.kind ?? 'none'
    },
    saveToken: (token: string) => secrets.set(TOKEN_KEY, token),
    forgetToken: () => secrets.delete(TOKEN_KEY),
  }
}

export type Auth = ReturnType<typeof createAuth>
