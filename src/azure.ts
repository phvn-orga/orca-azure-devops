// The Azure DevOps REST calls the worker makes, signed by ./auth. Every failure
// becomes an AzureError carrying a Problem the panel can put in words.

import type { Auth } from './auth'
import type { Problem } from './model'

const VERSION = '7.1'
/** The parts of the API still in preview ask for their own version. */
const COMMENTS_VERSION = '7.1-preview.4'
const PREVIEW_VERSION = '7.1-preview.1'
const TIMEOUT_MS = 30_000
/** The most work item ids one WIQL query returns. */
export const WIQL_MAX = 20_000
/** The most work items one batch read takes. */
export const BATCH_MAX = 200
/** The comments read at a time. */
export const COMMENTS_MAX = 100

export type Fetch = (url: string, init: RequestInit) => Promise<Response>

export class AzureError extends Error {
  constructor(readonly problem: Problem) {
    super(`${problem.kind}: ${problem.detail}`)
  }
}

const part = encodeURIComponent

/** An organization as typed: its name, or an address of it. */
export const organizationName = (typed: string) => {
  const text = typed.trim()
  const fromUrl = /^https?:\/\/(?:dev\.azure\.com\/([^/?#]+)|([^./]+)\.visualstudio\.com)/i.exec(text)
  return decodeURIComponent(fromUrl?.[1] ?? fromUrl?.[2] ?? text.replace(/\/+$/, ''))
}

export const orgUrl = (organization: string) => `https://dev.azure.com/${part(organization)}`

/** The address of a work item in the web portal. */
export const itemUrl = (organization: string, project: string, id: number) => `${orgUrl(organization)}/${part(project)}/_workitems/edit/${id}`

const withVersion = (url: string, version = VERSION) => `${url}${url.includes('?') ? '&' : '?'}api-version=${version}`

/** Azure DevOps answers a refused sign-in with 401, or with its sign-in page: a 203, a redirect, or a page that is not JSON. */
const isSignInRefused = (response: Response) =>
  response.status === 401 || response.status === 203 || (response.status >= 300 && response.status < 400) || (response.ok && !/json/i.test(response.headers.get('content-type') ?? ''))

// ---- What Azure DevOps answers, the fields read only ----

export type Raw = {
  boardColumn: { name: string; columnType: string; isSplit: boolean | null; stateMappings: Record<string, string> }
  board: {
    id: string
    name: string
    columns: Raw['boardColumn'][]
    fields: { columnField: { referenceName: string }; doneField?: { referenceName: string } | null }
  }
  teamFields: { field: { referenceName: string }; values: { value: string; includeChildren: boolean }[] }
  teamSettings: { backlogIteration: { name: string; path: string } | null }
  iteration: { name: string; attributes?: { startDate?: string | null; finishDate?: string | null } }
  type: { name: string; color?: string; xmlForm?: string }
  item: { id: number; rev: number; fields: Record<string, unknown> }
  comment: { id: number; text?: string; renderedText?: string; format?: string; createdBy?: { id?: string; displayName?: string }; createdDate?: string }
  /** `localId` is missing for someone of the directory the organization does not know yet. */
  identity: { localId?: string | null; displayName?: string | null; mail?: string | null; signInAddress?: string | null }
}

export function createAzure(options: { fetch: Fetch; auth: Auth }) {
  const { fetch, auth } = options

  async function call<T>(url: string, init: { method?: string; body?: unknown; contentType?: string; version?: string } = {}): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      const credential = await auth.credential()
      if (!credential) throw new AzureError({ kind: 'auth', detail: 'none' })
      let response: Response
      try {
        response = await fetch(withVersion(url, init.version), {
          method: init.method ?? 'GET',
          headers: {
            Authorization: credential.header,
            Accept: 'application/json',
            ...(init.body === undefined ? {} : { 'Content-Type': init.contentType ?? 'application/json' }),
          },
          body: init.body === undefined ? undefined : JSON.stringify(init.body),
          redirect: 'manual',
          signal: AbortSignal.timeout(TIMEOUT_MS),
        })
      } catch (e) {
        throw new AzureError({ kind: 'network', detail: e instanceof Error ? e.message : String(e) })
      }
      if (isSignInRefused(response)) {
        // A CLI token may have been revoked before it ended: one more try with a new one.
        if (credential.kind === 'cli' && attempt === 0) {
          auth.forget('cli')
          continue
        }
        throw new AzureError({ kind: 'auth', detail: credential.kind })
      }
      const body = (await response.json().catch(() => null)) as { message?: unknown } | null
      if (response.status === 404) throw new AzureError({ kind: 'missing', detail: typeof body?.message === 'string' ? body.message : url })
      if (!response.ok) throw new AzureError({ kind: 'refused', detail: typeof body?.message === 'string' ? body.message : `HTTP ${response.status}` })
      return body as T
    }
  }

  const team = (o: string, p: string, t: string) => `${orgUrl(o)}/${part(p)}/${part(t)}/_apis`

  return {
    call,
    /** The organizations of the signed-in person; empty when the credential may not list them. */
    async organizations(): Promise<string[]> {
      try {
        const me = await call<{ id: string }>('https://app.vssps.visualstudio.com/_apis/profile/profiles/me')
        const accounts = await call<{ value: { accountName: string }[] }>(`https://app.vssps.visualstudio.com/_apis/accounts?memberId=${part(me.id)}`)
        return accounts.value.map(a => a.accountName).sort((a, b) => a.localeCompare(b))
      } catch (e) {
        if (e instanceof AzureError && e.problem.kind !== 'network') return []
        throw e
      }
    },
    /** Checks that a credential reaches an organization, without keeping it. */
    async check(organization: string, header: string): Promise<boolean> {
      try {
        const response = await fetch(`${orgUrl(organization)}/_apis/connectionData`, { headers: { Authorization: header, Accept: 'application/json' }, redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS) })
        return response.ok && !isSignInRefused(response)
      } catch (e) {
        throw new AzureError({ kind: 'network', detail: e instanceof Error ? e.message : String(e) })
      }
    },
    projects: async (o: string) => (await call<{ value: { name: string }[] }>(`${orgUrl(o)}/_apis/projects?$top=500`)).value.map(p => p.name),
    /** The person's teams of the project first; every team when they belong to none. */
    teams: async (o: string, p: string) => {
      const list = async (mine: boolean) => (await call<{ value: { name: string }[] }>(`${orgUrl(o)}/_apis/projects/${part(p)}/teams?$top=500${mine ? '&$mine=true' : ''}`)).value.map(t => t.name)
      const mine = await list(true)
      return mine.length ? mine : list(false)
    },
    boards: async (o: string, p: string, t: string) => (await call<{ value: { id: string; name: string }[] }>(`${team(o, p, t)}/work/boards`)).value.map(b => ({ id: b.id, name: b.name })),
    board: (o: string, p: string, t: string, id: string) => call<Raw['board']>(`${team(o, p, t)}/work/boards/${part(id)}`),
    teamFields: (o: string, p: string, t: string) => call<Raw['teamFields']>(`${team(o, p, t)}/work/teamsettings/teamfieldvalues`),
    teamSettings: (o: string, p: string, t: string) => call<Raw['teamSettings']>(`${team(o, p, t)}/work/teamsettings`),
    currentIteration: async (o: string, p: string, t: string) => (await call<{ value: Raw['iteration'][] }>(`${team(o, p, t)}/work/teamsettings/iterations?$timeframe=current`)).value[0] ?? null,
    types: async (o: string, p: string) => (await call<{ value: Raw['type'][] }>(`${orgUrl(o)}/${part(p)}/_apis/wit/workitemtypes`)).value,
    /** The ids a WIQL query finds, in its order. */
    wiql: async (o: string, p: string, t: string, query: string) =>
      (await call<{ workItems: { id: number }[] }>(`${team(o, p, t)}/wit/wiql?$top=${WIQL_MAX}`, { method: 'POST', body: { query } })).workItems.map(w => w.id),
    /** Reads work items, `BATCH_MAX` at a time, in the order of `ids`; one that is gone is left out. */
    async items(o: string, p: string, ids: number[], fields: string[]): Promise<Raw['item'][]> {
      const read: Raw['item'][] = []
      for (let i = 0; i < ids.length; i += BATCH_MAX) {
        const chunk = ids.slice(i, i + BATCH_MAX)
        const { value } = await call<{ value: Raw['item'][] }>(`${orgUrl(o)}/${part(p)}/_apis/wit/workitemsbatch`, { method: 'POST', body: { ids: chunk, fields, errorPolicy: 'omit' } })
        read.push(...value.filter(Boolean))
      }
      const byId = new Map(read.map(r => [r.id, r]))
      return ids.flatMap(id => byId.get(id) ?? [])
    },
    update: (o: string, p: string, id: number, patch: unknown[]) =>
      call<Raw['item']>(`${orgUrl(o)}/${part(p)}/_apis/wit/workitems/${id}`, { method: 'PATCH', body: patch, contentType: 'application/json-patch+json' }),
    /** The newest `count` comments of an item, newest first, and how many it has. */
    async comments(o: string, p: string, id: number, count: number): Promise<{ comments: Raw['comment'][]; total: number }> {
      const comments: Raw['comment'][] = []
      for (let token = ''; ; ) {
        const top = Math.min(COMMENTS_MAX, count - comments.length)
        const page = await call<{ comments: Raw['comment'][]; totalCount: number; continuationToken?: string | null }>(
          `${orgUrl(o)}/${part(p)}/_apis/wit/workItems/${id}/comments?$top=${top}&$expand=renderedText&order=desc${token ? `&continuationToken=${part(token)}` : ''}`,
          { version: COMMENTS_VERSION },
        )
        comments.push(...page.comments)
        token = page.continuationToken ?? ''
        if (!token || !page.comments.length || comments.length >= count) return { comments, total: page.totalCount }
      }
    },
    addComment: (o: string, p: string, id: number, text: string) =>
      call<Raw['comment']>(`${orgUrl(o)}/${part(p)}/_apis/wit/workItems/${id}/comments?format=markdown`, { method: 'POST', body: { text }, version: COMMENTS_VERSION }),
    /** The id the organization knows the signed-in person by. */
    me: async (o: string) => (await call<{ authenticatedUser: { id: string } }>(`${orgUrl(o)}/_apis/connectionData`, { version: PREVIEW_VERSION })).authenticatedUser.id,
    /** Searches people as the web portal's own picker does; Azure DevOps does not document this call. */
    people: async (o: string, query: string) =>
      (
        await call<{ results: { identities: Raw['identity'][] }[] }>(`${orgUrl(o)}/_apis/IdentityPicker/Identities`, {
          method: 'POST',
          body: { query, identityTypes: ['user'], operationScopes: ['ims', 'source'], options: { MinResults: 5, MaxResults: 40 }, properties: ['DisplayName', 'Mail', 'SignInAddress'] },
          version: PREVIEW_VERSION,
        })
      ).results.flatMap(r => r.identities),
  }
}

export type Azure = ReturnType<typeof createAzure>
