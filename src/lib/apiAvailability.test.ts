import test from 'node:test'
import assert from 'node:assert/strict'
import { probeApi } from './apiAvailability'

const fetcher = (impl: () => Promise<Response>) => (async () => impl()) as unknown as typeof fetch

test('probeApi reports ready when health answers', async () => {
  assert.deepEqual(await probeApi(fetcher(async () => Response.json({ ok: true, discordConfigured: true }))), { state: 'ready' })
})

test('probeApi reports unconfigured when Discord is off', async () => {
  assert.deepEqual(await probeApi(fetcher(async () => Response.json({ ok: true, discordConfigured: false }))), { state: 'unconfigured' })
})

test('probeApi reports a network failure', async () => {
  assert.deepEqual(await probeApi(fetcher(async () => { throw new TypeError('Failed to fetch') })), { state: 'unavailable', reason: 'network' })
})

test('probeApi reports a blocked response', async () => {
  assert.deepEqual(await probeApi(fetcher(async () => new Response('<html>portal</html>', { status: 200, headers: { 'content-type': 'text/html' } }))), { state: 'unavailable', reason: 'blocked' })
})

test('probeApi reports an http error', async () => {
  assert.deepEqual(await probeApi(fetcher(async () => new Response('nope', { status: 403 }))), { state: 'unavailable', reason: 'http' })
})

test('probeApi times out a hanging request', async () => {
  const hanging = ((_url: string, init?: RequestInit) => new Promise((_resolve, reject) => {
    init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')))
  })) as unknown as typeof fetch
  assert.deepEqual(await probeApi(hanging, 20), { state: 'unavailable', reason: 'timeout' })
})
