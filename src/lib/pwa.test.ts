import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const root = join(import.meta.dirname, '..', '..')
const read = (path: string) => readFileSync(join(root, path), 'utf8')

test('web app manifest is installable', () => {
  const manifest = JSON.parse(read('public/manifest.webmanifest')) as {
    name: string
    start_url: string
    display: string
    scope: string
    icons: Array<{ sizes: string; type: string }>
    shortcuts: Array<{ url: string }>
  }
  assert.equal(manifest.name, 'LuaCentrix')
  assert.equal(manifest.start_url, '/')
  assert.equal(manifest.scope, '/')
  assert.equal(manifest.display, 'standalone')
  assert.ok(manifest.icons.some(icon => icon.sizes === '192x192' && icon.type === 'image/png'))
  assert.ok(manifest.icons.some(icon => icon.sizes === '512x512' && icon.type === 'image/png'))
  assert.ok(manifest.shortcuts.some(shortcut => shortcut.url === '/app/keys'))
})

test('service worker bypasses the API and bounds its cache', () => {
  const sw = read('public/sw.js')
  assert.match(sw, /const BYPASS = \[[^\]]*'\/api\/'/)
  assert.match(sw, /const MAX_ENTRIES = \d+/)
  assert.match(sw, /url\.origin !== self\.location\.origin \|\| isBypass\(url\.pathname\)/)
  assert.match(sw, /keys\.length - MAX_ENTRIES/)
})
