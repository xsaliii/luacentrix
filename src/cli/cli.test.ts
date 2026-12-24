import test from 'node:test'
import assert from 'node:assert/strict'
import { parseArgs, resolveConnection, runCli, type CliConfig, type CliContext } from './luacentrix.js'

function harness(options: { config?: CliConfig; env?: Record<string, string | undefined>; fetch?: typeof fetch } = {}) {
  const lines: string[] = []
  const errors: string[] = []
  let saved: CliConfig = options.config ?? {}
  const ctx: Partial<CliContext> = {
    env: options.env ?? {},
    fetch: options.fetch ?? (async () => new Response('{}', { status: 200 })),
    loadConfig: async () => saved,
    saveConfig: async config => { saved = config },
    out: line => lines.push(line),
    err: line => errors.push(line),
  }
  return { ctx, lines, errors, config: () => saved }
}

test('parseArgs splits the command, positionals, and flags', () => {
  assert.deepEqual(parseArgs(['lookup', 'lc_key', '--base=https://x.test', '--verbose']), { command: 'lookup', positional: ['lc_key'], flags: { base: 'https://x.test', verbose: 'true' } })
})

test('resolveConnection prefers flags, then env, then the saved config', () => {
  assert.deepEqual(resolveConnection({ apiKey: 'file-key', baseUrl: 'https://file.test' }, { LUACENTRIX_API_KEY: 'env-key' }, {}), { apiKey: 'env-key', baseUrl: 'https://file.test' })
  assert.deepEqual(resolveConnection({ apiKey: 'file-key' }, {}, { 'api-key': 'flag-key', base: 'https://flag.test/' }), { apiKey: 'flag-key', baseUrl: 'https://flag.test' })
})

test('usage prints the server quota', async () => {
  const fetch = async () => Response.json({ period: '2026-12', used: 2, limit: 50, remaining: 48, unlimited: false })
  const h = harness({ config: { apiKey: 'k' }, fetch: fetch as typeof globalThis.fetch })
  assert.equal(await runCli(['usage'], h.ctx), 0)
  assert.deepEqual(h.lines, ['2026-12: 2/50 used (48 left)'])
})

test('lookup posts the license key and prints the watermark order', async () => {
  let captured: { url?: string; init?: RequestInit } = {}
  const fetch = async (url: string | URL | Request, init?: RequestInit) => {
    captured = { url: String(url), init }
    return Response.json({ ok: true, key: { masked: 'lc_k…a91f', projectName: 'Hub', status: 'active', hwidBound: true, hwidMasked: 'hw…c9', firstUsedAt: 1, lastUsedAt: 2, originOrderId: 'order-1', expiresAt: null } })
  }
  const h = harness({ config: { apiKey: 'k' }, fetch: fetch as typeof globalThis.fetch })
  assert.equal(await runCli(['lookup', 'lc_key_value'], h.ctx), 0)
  assert.equal(captured.url, 'https://getcentrix.online/api/key/lookup')
  assert.equal((captured.init?.headers as Record<string, string>).authorization, 'Bearer k')
  assert.equal(captured.init?.body, JSON.stringify({ key: 'lc_key_value' }))
  assert.ok(h.lines.includes('redeemed yes'))
  assert.ok(h.lines.includes('order    order-1'))
})

test('commands that need a key fail with guidance', async () => {
  const h = harness()
  assert.equal(await runCli(['usage'], h.ctx), 2)
  assert.match(h.errors[0]!, /No API key/)
})

test('key-check calls the public check endpoint', async () => {
  let url = ''
  const fetch = async (input: string | URL | Request) => { url = String(input); return Response.json({ status: 'DENIED', reason: 'HWID_MISMATCH' }) }
  const h = harness({ fetch: fetch as typeof globalThis.fetch })
  assert.equal(await runCli(['key-check', 'lc_key', 'scr1', '--hwid=dev1'], h.ctx), 0)
  assert.match(url, /\/api\/key\/check\?key=lc_key&scriptid=scr1&hwid=dev1/)
  assert.deepEqual(h.lines, ['DENIED · HWID_MISMATCH'])
})

test('login saves the key and logout removes it', async () => {
  const h = harness()
  assert.equal(await runCli(['login', 'lc_key_1'], h.ctx), 0)
  assert.equal(h.config().apiKey, 'lc_key_1')
  assert.equal(await runCli(['logout'], h.ctx), 0)
  assert.equal(h.config().apiKey, undefined)
})
