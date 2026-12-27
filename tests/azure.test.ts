import { assert, test } from 'orca/testing'

import { basicHeader, createAuth, expiryOf } from '../src/auth'
import type { Run } from '../src/auth'
import { AzureError, createAzure, itemUrl, organizationName } from '../src/azure'

const memory = (kept: Record<string, string> = {}) => ({
  kept,
  get: async (k: string) => kept[k] ?? null,
  set: async (k: string, v: string) => void (kept[k] = v),
  delete: async (k: string) => void delete kept[k],
})

const cliGives = (token: string, endsInS = 3600): Run => async () => ({ code: 0, stdout: JSON.stringify({ accessToken: token, expires_on: Math.floor(Date.now() / 1000) + endsInS }), stderr: '', isMissing: false })
const cliFails: Run = async () => ({ code: 1, stdout: '', stderr: 'Please run az login', isMissing: false })

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

test('an organization as typed', () => {
  assert.equal(organizationName(' acme '), 'acme')
  assert.equal(organizationName('https://dev.azure.com/acme/'), 'acme')
  assert.equal(organizationName('https://dev.azure.com/my%20org/Shop'), 'my org')
  assert.equal(organizationName('https://acme.visualstudio.com/Shop'), 'acme')
  assert.equal(itemUrl('acme', 'Shop', 3), 'https://dev.azure.com/acme/Shop/_workitems/edit/3')
})

test("when the CLI's token ends", () => {
  assert.equal(expiryOf({ expires_on: 1700000000 }), 1700000000000)
  assert.equal(expiryOf({ expires_on: '1700000000' }), 1700000000000)
  assert.equal(expiryOf({ expiresOn: '2030-01-02 03:04:05.000000' }), Date.parse('2030-01-02T03:04:05.000000'))
  assert.equal(expiryOf({}), null)
})

test('the CLI first, kept until it nearly ends; a token otherwise; nothing when neither', async () => {
  let asked = 0
  const run: Run = async (c, a) => (asked++, cliGives('t')(c, a))
  const auth = createAuth({ run, secrets: memory({ token: 'pat' }) })
  assert.deepEqual(await auth.credential(), { kind: 'cli', header: 'Bearer t' })
  await auth.credential()
  assert.equal(asked, 1)
  auth.forget('cli')
  await auth.credential()
  assert.equal(asked, 2)

  const ending = createAuth({ run: cliGives('t', 60), secrets: memory() })
  await ending.credential()
  assert.equal((await ending.credential())?.kind, 'cli')

  const pat = createAuth({ run: cliFails, secrets: memory({ token: 'pat' }) })
  assert.deepEqual(await pat.credential(), { kind: 'pat', header: basicHeader('pat') })
  assert.equal(basicHeader('pat'), `Basic ${Buffer.from(':pat').toString('base64')}`)
  assert.equal(await createAuth({ run: cliFails, secrets: memory() }).kind(), 'none')
})

test('a CLI that refused is not asked again for a minute', async () => {
  let now = 0
  let asked = 0
  const auth = createAuth({ run: async () => (asked++, { code: 1, stdout: '', stderr: '', isMissing: false }), secrets: memory(), now: () => now })
  await auth.credential()
  await auth.credential()
  assert.equal(asked, 1)
  now += 61_000
  await auth.credential()
  assert.equal(asked, 2)
})

const azureWith = (fetch: (url: string, init: RequestInit) => Promise<Response>, run: Run = cliGives('t')) => createAzure({ fetch, auth: createAuth({ run, secrets: memory() }) })

test('a refused CLI token is asked for again once; a sign-in page is a refusal', async () => {
  let n = 0
  const azure = azureWith(async () => (n++ === 0 ? new Response('', { status: 401 }) : json({ value: [{ name: 'Shop' }] })))
  assert.deepEqual(await azure.projects('acme'), ['Shop'])
  assert.equal(n, 2)
  const page = azureWith(async () => new Response('<html>', { status: 203, headers: { 'content-type': 'text/html' } }))
  await assert.rejects(page.projects('acme'), (e: unknown) => e instanceof AzureError && e.problem.kind === 'auth' && e.problem.detail === 'cli')
})

test('missing, refused and unreachable, each told apart', async () => {
  await assert.rejects(azureWith(async () => new Response('<html>404</html>', { status: 404, headers: { 'content-type': 'text/html' } })).projects('acme'), (e: unknown) => e instanceof AzureError && e.problem.kind === 'missing')
  await assert.rejects(azureWith(async () => json({ message: 'TF401: no' }, 400)).projects('acme'), (e: unknown) => e instanceof AzureError && e.problem.kind === 'refused' && e.problem.detail === 'TF401: no')
  await assert.rejects(
    azureWith(async () => {
      throw new TypeError('fetch failed')
    }).projects('acme'),
    (e: unknown) => e instanceof AzureError && e.problem.kind === 'network',
  )
  await assert.rejects(azureWith(async () => json({}), cliFails).projects('acme'), (e: unknown) => e instanceof AzureError && e.problem.kind === 'auth' && e.problem.detail === 'none')
})

test('reads items 200 at a time, in the order asked, without the ones gone', async () => {
  const asked: number[][] = []
  const azure = azureWith(async (_url, init) => {
    const { ids } = JSON.parse(String(init.body)) as { ids: number[] }
    asked.push(ids)
    return json({ value: ids.filter(id => id !== 3).reverse().map(id => ({ id, rev: 1, fields: {} })) })
  })
  const ids = Array.from({ length: 450 }, (_, i) => i + 1)
  const read = await azure.items('acme', 'Shop', ids, ['System.Id'])
  assert.deepEqual(asked.map(a => a.length), [200, 200, 50])
  assert.equal(read.length, 449)
  assert.deepEqual(read.slice(0, 3).map(r => r.id), [1, 2, 4])
})

test('the version and the signature on every call, and a JSON patch for an update', async () => {
  const seen: { url: string; init: RequestInit }[] = []
  const azure = azureWith(async (url, init) => (seen.push({ url, init }), json({ id: 1, rev: 2, fields: {} })))
  await azure.update('acme', 'Shop', 1, [{ op: 'add', path: '/fields/System.State', value: 'Active' }])
  const { url, init } = seen[0]!
  assert.equal(url, 'https://dev.azure.com/acme/Shop/_apis/wit/workitems/1?api-version=7.1')
  assert.equal(init.method, 'PATCH')
  const headers = new Headers(init.headers)
  assert.equal(headers.get('authorization'), 'Bearer t')
  assert.equal(headers.get('content-type'), 'application/json-patch+json')
})

test('an organization list Azure DevOps will not give is empty, not an error', async () => {
  const azure = azureWith(async () => new Response('', { status: 401 }))
  assert.deepEqual(await azure.organizations(), [])
})
