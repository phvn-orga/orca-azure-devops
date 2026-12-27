// Opens the real panel in a browser, on invented data and without Orca:
//
//   node tests/harness.mjs [port]     then http://127.0.0.1:4871/
//
// The address takes `theme` (dark, light), `lang` (en, fr), `width` in px (the
// whole window without it), `scene` (board, setup, signin, problem) and `slow`
// (how long each answer takes, in ms). It serves the plugin folder, turning
// TypeScript into JavaScript as Orca does, and stands for Orca's frame API
// with tests/sample.ts. `asked` keeps the requests of the panel.

import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { stripTypeScriptTypes } from 'node:module'
import { extname, join, normalize } from 'node:path'

const ROOT = join(import.meta.dirname, '..')
const TYPES = { '.ts': 'text/javascript', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2' }

// Orca's own dark and light themes, as it hands them to a frame.
const THEMES = {
  dark: { background: '#0a0a0a', foreground: '#f0f0f0', card: '#171717', popover: '#171717', 'popover-foreground': '#f0f0f0', primary: '#e5e5e5', 'primary-foreground': '#171717', muted: '#262626', 'muted-foreground': '#acacac', accent: '#404040', 'accent-foreground': '#f0f0f0', destructive: '#ff6568', border: '#ffffff12', input: '#ffffff26', ring: '#737373' },
  light: { background: '#ffffff', foreground: '#0a0a0a', card: '#ffffff', popover: '#ffffff', 'popover-foreground': '#0a0a0a', primary: '#171717', 'primary-foreground': '#fafafa', muted: '#f5f5f5', 'muted-foreground': '#696969', accent: '#f5f5f5', 'accent-foreground': '#171717', destructive: '#e40014', border: '#e5e5e5', input: '#e5e5e5', ring: '#a1a1a1' },
}

const page = query => {
  const theme = Object.hasOwn(THEMES, query.get('theme') ?? '') ? query.get('theme') : 'dark'
  const variables = Object.entries(THEMES[theme]).map(([name, value]) => `--orca-${name}:${value}`)
  const width = Number(query.get('width'))
  const text = name => JSON.stringify(query.get(name) ?? '').replace(/</g, '\\u003c')
  return `<!doctype html><html lang="en" class="${theme}"><meta charset="utf-8"><title>Azure Boards harness</title>
<style>:root{${variables.join(';')};--orca-radius:10px;--orca-font-sans:Geist,system-ui,sans-serif;--orca-font-mono:ui-monospace,monospace}${width ? `body{width:${width}px;border-right:1px solid #333}` : ''}</style><body>
<script type="module">
import { sampleWorker } from '/tests/sample.ts'
const worker = sampleWorker(Date.now(), { scene: ${text('scene')}, slowMs: Number(${text('slow')}) || undefined })
const kept = {}
const heard = {}
Object.assign(window, { asked: worker.asked })
window.orca = {
  locale: ${text('lang')} || 'en-US',
  on: (event, handler) => ((heard[event] = handler), { dispose() {} }),
  plugin: { request: (name, input) => worker.request(name, input), on: () => ({ dispose() {} }) },
  storage: { get: async key => kept[key] ?? null, set: async (key, value) => void (kept[key] = value) },
  shell: { openExternal: async url => (console.log('open', url), { opened: true }) },
}
await import('/src/panel.ts')
</script></body></html>`
}

const find = async path => {
  // A module is named without its extension, as Orca resolves it.
  const file = extname(path) ? path : `${path}.ts`
  const content = await readFile(join(ROOT, file))
  return { type: TYPES[extname(file)] ?? 'application/octet-stream', body: extname(file) === '.ts' ? stripTypeScriptTypes(String(content)) : content }
}

const port = Number(process.argv[2] ?? 4871)
createServer(async (request, response) => {
  const url = new URL(request.url, 'http://harness')
  try {
    const { type, body } = url.pathname === '/' ? { type: 'text/html', body: page(url.searchParams) } : await find(normalize(url.pathname))
    response.writeHead(200, { 'content-type': type, 'cache-control': 'no-store' }).end(body)
  } catch (error) {
    response.writeHead(error.code === 'ENOENT' ? 404 : 500).end(String(error))
  }
}).listen(port, '127.0.0.1', () => console.log(`http://127.0.0.1:${port}/`))
