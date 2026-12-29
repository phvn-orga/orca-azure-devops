import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assert, test } from 'orca/testing'

import { API_VERSION, TOKEN_HEADER, addressFrom, movedUrl } from '../plugin/hooks/api'
import { startApi } from '../src/server'

/** A server on a file of its own, and how many moves it heard of. */
const serve = async () => {
  const dir = await mkdtemp(join(tmpdir(), 'azure-boards-'))
  const file = join(dir, 'cache', 'api.json')
  const heard = { moves: 0 }
  const api = await startApi({ file, onMoved: () => heard.moves++ })
  const done = async () => {
    await api.close()
    await rm(dir, { recursive: true, force: true })
  }
  return { api, file, heard, done }
}

test('writes its address to a file only the user can read, and removes it when it stops', async () => {
  const s = await serve()
  assert.deepEqual(addressFrom(await readFile(s.file, 'utf8')), s.api.address)
  // Windows has no such mode: the file is under the user's own folder there.
  if (process.platform !== 'win32') assert.equal((await stat(s.file)).mode & 0o777, 0o600)
  assert.ok(s.api.address.token.length >= 32)
  await s.api.close()
  await assert.rejects(stat(s.file))
  await assert.rejects(fetch(movedUrl(s.api.address), { method: 'POST' }))
  await s.done()
})

test('hears of a move from who has the token, and nothing else', async () => {
  const s = await serve()
  const url = movedUrl(s.api.address)
  const ask = async (to: string, method: string, token?: string) => (await fetch(to, { method, headers: token ? { [TOKEN_HEADER]: token } : {} })).status
  const { token } = s.api.address
  assert.deepEqual([await ask(url, 'POST'), await ask(url, 'POST', 'x'.repeat(token.length)), await ask(url, 'POST', 'short')], [401, 401, 401])
  assert.deepEqual([await ask(url, 'GET', token), await ask(`${url}/more`, 'POST', token)], [404, 404])
  assert.equal(s.heard.moves, 0)
  assert.equal(await ask(url, 'POST', token), 204)
  assert.equal(s.heard.moves, 1)
  await s.done()
})

test('leaves the address another worker wrote since', async () => {
  const s = await serve()
  const other = JSON.stringify({ ...s.api.address, token: 'other' })
  await writeFile(s.file, other)
  await s.api.close()
  assert.equal(await readFile(s.file, 'utf8'), other)
  await s.done()
})

test('an address of another version, or that does not read, is no address', () => {
  const good = { version: API_VERSION, port: 41234, token: 't' }
  assert.deepEqual(addressFrom(JSON.stringify(good)), good)
  for (const bad of ['', '{', 'null', JSON.stringify({ ...good, version: API_VERSION + 1 }), JSON.stringify({ ...good, port: 0 }), JSON.stringify({ ...good, token: '' })]) assert.equal(addressFrom(bad), null)
})
