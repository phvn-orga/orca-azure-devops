// The local HTTP API the Claude Code mod talks to (the contract is ../plugin/hooks/api):
// it listens on 127.0.0.1 on a free port, checks its random token, and writes
// where it listens to a file only the user can read. Taken from orca-cockpit.

import { randomBytes, timingSafeEqual } from 'node:crypto'
import { chmod, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { dirname } from 'node:path'

import { API_HOST, API_VERSION, MOVED_PATH, TOKEN_HEADER, addressFrom } from '../plugin/hooks/api'
import type { Address } from '../plugin/hooks/api'

export type ApiServer = {
  address: Address
  /** Stops listening and removes the address file. */
  close(): Promise<void>
}

const isToken = (given: unknown, token: string) => {
  if (typeof given !== 'string') return false
  const a = Buffer.from(given)
  const b = Buffer.from(token)
  return a.length === b.length && timingSafeEqual(a, b)
}

/** `file` is where the address goes; `onMoved` is called when a session moved a card. */
export async function startApi({ file, onMoved }: { file: string; onMoved: () => void }): Promise<ApiServer> {
  const token = randomBytes(32).toString('hex')
  const server = createServer((request, response) => {
    // Nothing is read of a body: the request says it all.
    request.resume()
    const isKnown = request.method === 'POST' && request.url === MOVED_PATH
    const status = !isToken(request.headers[TOKEN_HEADER], token) ? 401 : isKnown ? 204 : 404
    if (status === 204) onMoved()
    response.writeHead(status, { connection: 'close' }).end()
  })
  await new Promise<void>((done, fail) => {
    server.once('error', fail)
    server.listen(0, API_HOST, done)
  })
  const address: Address = { version: API_VERSION, port: (server.address() as AddressInfo).port, token }

  // Written beside, then moved: a session never reads half a file. The mode is
  // set again since writeFile only applies it to a file it creates.
  await mkdir(dirname(file), { recursive: true })
  const draft = `${file}.${process.pid}.tmp`
  await writeFile(draft, JSON.stringify(address), { mode: 0o600 })
  await chmod(draft, 0o600)
  await rename(draft, file)

  return {
    address,
    async close() {
      // Another worker may have started since and written its own address: that one stays.
      const text = await readFile(file, 'utf8').catch(() => '')
      if (addressFrom(text)?.token === token) await rm(file, { force: true }).catch(() => {})
      await new Promise<void>(done => {
        server.close(() => done())
        server.closeAllConnections()
      })
    },
  }
}
