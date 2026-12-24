import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash, createHmac, randomBytes } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import Database from 'better-sqlite3'
import { createBackendRuntime, InMemoryRateLimiterNamespace, SqliteD1, SqliteKv, type BackendRuntime } from './main'
import worker from '../worker/src/index'
import { hashToken, sha256hex } from '../src/lib/api-core'
import { LuauState } from 'luau-web'

function withDatabase(run: (database: Database.Database, db: SqliteD1, kv: SqliteKv) => Promise<void> | void) {
  return async () => {
    const directory = mkdtempSync(join(tmpdir(), 'luacentrix-server-test-'))
    const database = new Database(join(directory, 'test.db'))
    try {
      database.exec('CREATE TABLE items (id TEXT PRIMARY KEY, value TEXT)')
      await run(database, new SqliteD1(database), new SqliteKv(database))
    } finally {
      database.close()
      rmSync(directory, { recursive: true, force: true })
    }
  }
}

test('first returns null for an empty result', withDatabase(async (_database, db) => {
  const row = await db.prepare('SELECT id FROM items WHERE id = ?').bind('missing').first()
  assert.equal(row, null)
}))

test('all returns a results array', withDatabase(async (_database, db) => {
  await db.prepare('INSERT INTO items (id, value) VALUES (?, ?)').bind('one', 'a').run()
  const result = await db.prepare('SELECT id, value FROM items').all<{ id: string; value: string }>()
  assert.deepEqual(result.results, [{ id: 'one', value: 'a' }])
}))

test('insert or ignore reports changes for replay checks', withDatabase(async (_database, db) => {
  const first = await db.prepare('INSERT OR IGNORE INTO items (id, value) VALUES (?, ?)').bind('one', 'a').run()
  const second = await db.prepare('INSERT OR IGNORE INTO items (id, value) VALUES (?, ?)').bind('one', 'b').run()
  assert.equal(first.meta.changes, 1)
  assert.equal(second.meta.changes, 0)
}))

test('batch rolls back earlier statements when a later statement fails', withDatabase(async (_database, db) => {
  const statements = [
    db.prepare('INSERT INTO items (id, value) VALUES (?, ?)').bind('one', 'a'),
    db.prepare('INSERT INTO items (id, value) VALUES (?, ?)').bind('one', 'dup'),
  ]
  await assert.rejects(() => db.batch(statements))
  const row = await db.prepare('SELECT id FROM items WHERE id = ?').bind('one').first()
  assert.equal(row, null)
}))

test('kv persists values without a ttl and expires values with a ttl', withDatabase(async (database, _db, kv) => {
  database.exec('CREATE TABLE kv (key TEXT PRIMARY KEY, value TEXT NOT NULL, expires_at INTEGER)')
  await kv.put('forever', 'kept')
  await kv.put('short', 'gone', { expirationTtl: 1 })
  assert.equal(await kv.get('forever'), 'kept')
  assert.equal(await kv.get('short'), 'gone')
  await new Promise(resolvePromise => setTimeout(resolvePromise, 1100))
  assert.equal(await kv.get('short'), null)
  assert.equal(await kv.get('forever'), 'kept')
}))

test('rate limiter allows requests up to the limit and then denies', async () => {
  const namespace = new InMemoryRateLimiterNamespace()
  try {
    const stub = namespace.get(namespace.idFromName('scope:subject'))
    const first = await (await stub.fetch('https://rate-limit/check', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ key: 'bucket', limit: 2, windowSeconds: 60 }) })).json() as { allowed: boolean }
    const second = await (await stub.fetch('https://rate-limit/check', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ key: 'bucket', limit: 2, windowSeconds: 60 }) })).json() as { allowed: boolean }
    const third = await (await stub.fetch('https://rate-limit/check', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ key: 'bucket', limit: 2, windowSeconds: 60 }) })).json() as { allowed: boolean }
    assert.deepEqual([first.allowed, second.allowed, third.allowed], [true, true, false])
  } finally {
    namespace.close()
  }
})

test('grouped rate limiter breaks on denial without incrementing later checks', async () => {
  const namespace = new InMemoryRateLimiterNamespace()
  try {
    const stub = namespace.get(namespace.idFromName('ip:127.0.0.1'))
    const call = async (body: unknown) => {
      const response = await stub.fetch('https://rate-limit/check', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
      return await response.json() as { allowed?: boolean; results?: boolean[] }
    }
    assert.deepEqual(await call({ checks: [{ key: 'first', limit: 1, windowSeconds: 60 }, { key: 'second', limit: 1, windowSeconds: 60 }] }), { results: [true, true] })
    assert.deepEqual(await call({ checks: [{ key: 'first', limit: 1, windowSeconds: 60 }, { key: 'third', limit: 1, windowSeconds: 60 }] }), { results: [false] })
    assert.deepEqual(await call({ key: 'third', limit: 1, windowSeconds: 60 }), { allowed: true })
  } finally {
    namespace.close()
  }
})

async function encryptForTest(value: string, secretKey: string): Promise<string> {
  const material = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(secretKey))
  const key = await crypto.subtle.importKey('raw', material, 'AES-GCM', false, ['encrypt'])
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(value))
  const encode = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes))
  return `${encode(iv)}.${encode(new Uint8Array(data))}`
}

interface ExternalSetup {
  runtime: BackendRuntime
  calls: Array<{ url: string; init?: RequestInit }>
  setValid: (valid: boolean) => void
  restoreFetch: () => void
}

async function setupExternal(): Promise<ExternalSetup> {
  const directory = mkdtempSync(join(tmpdir(), 'luacentrix-external-test-'))
  const runtime = createBackendRuntime({
    DATABASE_PATH: join(directory, 'test.db'),
    SIGNING_SECRET: 'external-test-signing-secret',
    INTEGRATION_ENCRYPTION_KEY: 'external-test-encryption-key',
    OWNER_DISCORD_ID: 'owner1',
    REQUIRE_VERIFY: 'false',
    PORT: '3100',
  })
  const schema = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'worker', 'schema.sql'), 'utf8')
  runtime.database.exec(schema)
  const now = Date.now()
  runtime.database.prepare("INSERT INTO projects (id, owner_id, name, webhook_url, hwid_cooldown, checkpoints, reward_hours, place_ids, lootlabs_tier, lootlabs_tasks, created_at) VALUES ('extproj1', 'owner1', 'ExtProj', '', 24, '[]', 24, '', 1, 3, ?)").run(now)
  runtime.database.prepare("INSERT INTO scripts (id, project_id, name, source, enabled, versions, created_at, updated_at) VALUES ('extscript1', 'extproj1', 'Ext', 'return 7', 1, '[]', ?, ?)").run(now, now)
  runtime.database.prepare('INSERT INTO project_integrations (project_id, provider, token_encrypted, secret_encrypted, enabled, updated_at) VALUES (?, ?, ?, ?, 1, ?)').run('extproj1', 'ExternalKeySystem', await encryptForTest('https://keys.example.test/check', 'external-test-encryption-key'), await encryptForTest('shared-secret', 'external-test-encryption-key'), now)
  runtime.database.prepare("INSERT INTO users (id, name, email, password_hash, discord_id, role, plan, api_key, created_at) VALUES ('owner1', 'Owner', 'owner@example.com', NULL, NULL, 'owner', 'Advance', 'owner-key', ?)").run(now)
  let valid = true
  const calls: ExternalSetup['calls'] = []
  const originalFetch = globalThis.fetch
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    if (url.startsWith('https://keys.example.test/')) {
      calls.push({ url, init })
      return Response.json({ valid, expires_at: Date.now() + 3600000 })
    }
    return originalFetch(input, init)
  }) as typeof fetch
  return {
    runtime,
    calls,
    setValid: (next: boolean) => { valid = next },
    restoreFetch: () => { globalThis.fetch = originalFetch },
  }
}

test('external key system mirrors a valid external key and serves its payload', async () => {
  const setup = await setupExternal()
  try {
    const verify = await worker.fetch(new Request('https://getcentrix.online/api/key/verify?key=EXTKEY1&scriptid=extscript1&hwid=hw1&placeid=1', { headers: { 'cf-connecting-ip': '203.0.113.9' } }), setup.runtime.env)
    const text = await verify.text()
    assert.match(text, /^ACTIVE\|/)
    assert.equal(setup.calls.length, 1)
    const headers = setup.calls[0].init?.headers as Record<string, string>
    assert.equal(typeof headers['x-luacentrix-signature'], 'string')
    assert.ok((headers['x-luacentrix-signature'] as string).length > 16)
    const token = text.split('|')[2]
    const payload = await worker.fetch(new Request('https://getcentrix.online/p/extscript1?token=' + encodeURIComponent(token) + '&hwid=hw1&placeid=1', { headers: { 'cf-connecting-ip': '203.0.113.9' } }), setup.runtime.env)
    const payloadText = await payload.text()
    assert.ok(payloadText.includes('return 7'))
    const mirrored = setup.runtime.database.prepare('SELECT status, project_id FROM keys WHERE value = ?').get('EXTKEY1') as { status: string; project_id: string }
    assert.equal(mirrored.status, 'active')
    assert.equal(mirrored.project_id, 'extproj1')
  } finally {
    setup.restoreFetch()
    setup.runtime.close()
  }
})

test('external revocation denies the key and cuts off payload access', async () => {
  const setup = await setupExternal()
  try {
    const first = await worker.fetch(new Request('https://getcentrix.online/api/key/verify?key=EXTKEY1&scriptid=extscript1&hwid=hw1&placeid=1', { headers: { 'cf-connecting-ip': '203.0.113.9' } }), setup.runtime.env)
    const firstText = await first.text()
    assert.match(firstText, /^ACTIVE\|/)
    const token = firstText.split('|')[2]
    setup.setValid(false)
    const second = await worker.fetch(new Request('https://getcentrix.online/api/key/verify?key=EXTKEY1&scriptid=extscript1&hwid=hw1&placeid=1', { headers: { 'cf-connecting-ip': '203.0.113.9' } }), setup.runtime.env)
    assert.match(await second.text(), /^DENIED\|/)
    const payload = await worker.fetch(new Request('https://getcentrix.online/p/extscript1?token=' + encodeURIComponent(token) + '&hwid=hw1&placeid=1', { headers: { 'cf-connecting-ip': '203.0.113.9' } }), setup.runtime.env)
    assert.ok(!(await payload.text()).includes('return 7'))
  } finally {
    setup.restoreFetch()
    setup.runtime.close()
  }
})

test('external key system settings reject non-HTTPS and private targets', async () => {
  const setup = await setupExternal()
  try {
    const save = (externalKeySystem: unknown) => worker.fetch(new Request('https://getcentrix.online/api/project/settings', { method: 'POST', headers: { 'cf-connecting-ip': '203.0.113.9', authorization: 'Bearer owner-key', 'content-type': 'application/json' }, body: JSON.stringify({ projectId: 'extproj1', externalKeySystem }) }), setup.runtime.env)
    const loopback = await save({ url: 'http://127.0.0.1:3000/check', secret: 'x' })
    assert.equal(loopback.status, 500)
    const metadata = await save({ url: 'https://169.254.169.254/latest/meta-data', secret: 'x' })
    assert.equal(metadata.status, 500)
    const good = await save({ url: 'https://keys.example.test/check', secret: 'new-secret' })
    assert.equal(good.status, 200)
    const body = await good.json() as { externalKeySystemConfigured?: boolean }
    assert.equal(body.externalKeySystemConfigured, true)
  } finally {
    setup.restoreFetch()
    setup.runtime.close()
  }
})

test('worker loader kicks on denied heartbeat', async () => {
  const setup = await setupExternal()
  try {
    const loader = await worker.fetch(new Request('https://getcentrix.online/l/extscript1', { headers: { 'cf-connecting-ip': '203.0.113.9' } }), setup.runtime.env)
    const text = await loader.text()
    assert.match(text, /api\/key\/heartbeat\?format=json/)
    assert.match(text, /decoded\.scriptVersion~=LC\._scriptVersion/)
    assert.match(text, /LocalPlayer:Kick\("LuaCentrix: access denied"\)/)
  } finally {
    setup.restoreFetch()
    setup.runtime.close()
  }
})

test('heartbeat keeps a live session and seller kick ends it', async () => {
  const setup = await setupExternal()
  try {
    const headers = { 'cf-connecting-ip': '203.0.113.9' }
    const first = await worker.fetch(new Request('https://getcentrix.online/api/key/verify?key=EXTKEY1&scriptid=extscript1&hwid=hw1&placeid=1', { headers }), setup.runtime.env)
    assert.match(await first.text(), /^ACTIVE\|/)
    const heartbeat = await worker.fetch(new Request('https://getcentrix.online/api/key/heartbeat?key=EXTKEY1&scriptid=extscript1&hwid=hw1&placeid=1', { headers }), setup.runtime.env)
    assert.match(await heartbeat.text(), /^ACTIVE\|/)
    const sessions = await worker.fetch(new Request('https://getcentrix.online/api/key/sessions?key=EXTKEY1', { headers: { authorization: 'Bearer owner-key' } }), setup.runtime.env)
    assert.equal(sessions.status, 200)
    const sessionBody = await sessions.json() as { sessions: Array<{ ended_at: number | null }> }
    assert.equal(sessionBody.sessions.length, 1)
    assert.equal(sessionBody.sessions[0].ended_at, null)
    const kick = await worker.fetch(new Request('https://getcentrix.online/api/key/kick', { method: 'POST', headers: { authorization: 'Bearer owner-key', 'content-type': 'application/json' }, body: JSON.stringify({ key: 'EXTKEY1' }) }), setup.runtime.env)
    assert.equal(kick.status, 200)
    assert.equal(((await kick.json()) as { ended: number }).ended, 1)
    const afterKick = await worker.fetch(new Request('https://getcentrix.online/api/key/heartbeat?key=EXTKEY1&scriptid=extscript1&hwid=hw1&placeid=1', { headers }), setup.runtime.env)
    assert.match(await afterKick.text(), /^DENIED\|/)
    const denied = await worker.fetch(new Request('https://getcentrix.online/api/key/check?key=EXTKEY1&scriptid=extscript1&hwid=wrong&placeid=1', { headers }), setup.runtime.env)
    const deniedBody = await denied.json() as { status: string; reason?: string }
    assert.equal(deniedBody.status, 'DENIED')
    assert.equal(deniedBody.reason, 'HWID_MISMATCH')
    const again = await worker.fetch(new Request('https://getcentrix.online/api/key/verify?key=EXTKEY1&scriptid=extscript1&hwid=hw1&placeid=1', { headers }), setup.runtime.env)
    assert.match(await again.text(), /^ACTIVE\|/)
    const timeline = await worker.fetch(new Request('https://getcentrix.online/api/key/timeline?key=EXTKEY1', { headers: { authorization: 'Bearer owner-key' } }), setup.runtime.env)
    assert.equal(timeline.status, 200)
    const timelineBody = await timeline.json() as { events: Array<{ status: string; reason: string }> }
    assert.ok(timelineBody.events.some(event => event.reason === 'ACTIVE'))
    assert.ok(timelineBody.events.some(event => event.reason === 'HWID_MISMATCH'))
    const status = await worker.fetch(new Request('https://getcentrix.online/api/key/status', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ key: 'EXTKEY1', projectId: 'extproj1' }) }), setup.runtime.env)
    assert.equal(status.status, 200)
    const statusBody = await status.json() as { status: string; bound: boolean; scripts: Array<{ id: string }> }
    assert.equal(statusBody.status, 'ACTIVE')
    assert.equal(statusBody.bound, true)
    assert.deepEqual(statusBody.scripts.map(row => row.id), ['extscript1'])
    const wrongProject = await worker.fetch(new Request('https://getcentrix.online/api/key/status', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ key: 'EXTKEY1', projectId: 'other' }) }), setup.runtime.env)
    assert.equal(((await wrongProject.json()) as { status: string }).status, 'INVALID')
    const portal = await worker.fetch(new Request('https://getcentrix.online/key/extproj1', { headers }), setup.runtime.env)
    assert.equal(portal.status, 200)
    const portalText = await portal.text()
    assert.match(portalText, /key portal/)
    assert.match(portalText, /ExtProj/)
    assert.match(portalText, /extscript1/)
  } finally {
    setup.restoreFetch()
    setup.runtime.close()
  }
})

test('script rollout serves the active version by percent and rollback restores head', async () => {
  const setup = await setupExternal()
  try {
    const headers = { 'cf-connecting-ip': '203.0.113.9' }
    const verify = await worker.fetch(new Request('https://getcentrix.online/api/key/verify?key=EXTKEY1&scriptid=extscript1&hwid=hw1&placeid=1', { headers }), setup.runtime.env)
    const verifyText = await verify.text()
    assert.match(verifyText, /^ACTIVE\|/)
    const token = verifyText.split('|')[2]!
    const now = Date.now()
    setup.runtime.database.prepare("UPDATE scripts SET versions=?, active_version_id='v2', rollout_percent=100 WHERE id='extscript1'").run(JSON.stringify([{ id: 'v2', source: 'return 8', createdAt: now, channel: 'stable' }]))
    const payloadAt100 = await worker.fetch(new Request(`https://getcentrix.online/p/extscript1?token=${encodeURIComponent(token)}&hwid=hw1&placeid=1`, { headers }), setup.runtime.env)
    assert.equal(payloadAt100.headers.get('x-lc-version'), 'v2')
    assert.ok((await payloadAt100.text()).includes('return 8'))
    const ownerHeaders = { authorization: 'Bearer owner-key', 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.9' }
    const pauseRollout = await worker.fetch(new Request('https://getcentrix.online/api/script/rollout', { method: 'POST', headers: ownerHeaders, body: JSON.stringify({ scriptId: 'extscript1', versionId: 'v2', percent: 0 }) }), setup.runtime.env)
    assert.equal(pauseRollout.status, 200)
    const payloadAt0 = await worker.fetch(new Request(`https://getcentrix.online/p/extscript1?token=${encodeURIComponent(token)}&hwid=hw1&placeid=1`, { headers }), setup.runtime.env)
    assert.equal(payloadAt0.headers.get('x-lc-version'), 'head')
    assert.ok((await payloadAt0.text()).includes('return 7'))
    const heartbeatHead = await worker.fetch(new Request('https://getcentrix.online/api/key/heartbeat?format=json&key=EXTKEY1&scriptid=extscript1&hwid=hw1&placeid=1', { headers }), setup.runtime.env)
    const heartbeatHeadBody = await heartbeatHead.json() as { status: string; scriptVersion?: string }
    assert.equal(heartbeatHeadBody.status, 'ACTIVE')
    assert.equal(heartbeatHeadBody.scriptVersion, 'head')
    const resume = await worker.fetch(new Request('https://getcentrix.online/api/script/rollout', { method: 'POST', headers: ownerHeaders, body: JSON.stringify({ scriptId: 'extscript1', versionId: 'v2', percent: 100 }) }), setup.runtime.env)
    assert.equal(resume.status, 200)
    const heartbeatV2 = await worker.fetch(new Request('https://getcentrix.online/api/key/heartbeat?format=json&key=EXTKEY1&scriptid=extscript1&hwid=hw1&placeid=1', { headers }), setup.runtime.env)
    assert.equal(((await heartbeatV2.json()) as { scriptVersion?: string }).scriptVersion, 'v2')
    const rollback = await worker.fetch(new Request('https://getcentrix.online/api/script/rollback', { method: 'POST', headers: ownerHeaders, body: JSON.stringify({ scriptId: 'extscript1' }) }), setup.runtime.env)
    assert.equal(rollback.status, 200)
    assert.equal(((await rollback.json()) as { activeVersionId: string }).activeVersionId, '')
    const payloadAfterRollback = await worker.fetch(new Request(`https://getcentrix.online/p/extscript1?token=${encodeURIComponent(token)}&hwid=hw1&placeid=1`, { headers }), setup.runtime.env)
    assert.ok((await payloadAfterRollback.text()).includes('return 7'))
    const badPercent = await worker.fetch(new Request('https://getcentrix.online/api/script/rollout', { method: 'POST', headers: ownerHeaders, body: JSON.stringify({ scriptId: 'extscript1', versionId: 'v2', percent: 140 }) }), setup.runtime.env)
    assert.equal(badPercent.status, 400)
    const badVersion = await worker.fetch(new Request('https://getcentrix.online/api/script/rollout', { method: 'POST', headers: ownerHeaders, body: JSON.stringify({ scriptId: 'extscript1', versionId: 'nope', percent: 50 }) }), setup.runtime.env)
    assert.equal(badVersion.status, 404)
  } finally {
    setup.restoreFetch()
    setup.runtime.close()
  }
})

test('crash spike auto-rolls back the active version', async () => {
  const setup = await setupExternal()
  try {
    const headers = { 'cf-connecting-ip': '203.0.113.9' }
    const verify = await worker.fetch(new Request('https://getcentrix.online/api/key/verify?key=EXTKEY1&scriptid=extscript1&hwid=hw1&placeid=1', { headers }), setup.runtime.env)
    assert.match(await verify.text(), /^ACTIVE\|/)
    const now = Date.now()
    setup.runtime.database.prepare("UPDATE scripts SET versions=?, active_version_id='v2', rollout_percent=50 WHERE id='extscript1'")
      .run(JSON.stringify([{ id: 'v1', source: 'return 7', createdAt: now, channel: 'stable' }, { id: 'v2', source: 'return 8', createdAt: now, channel: 'stable' }]))
    const hash = await sha256hex('extproj1|extscript1|boom1')
    setup.runtime.database.prepare('INSERT INTO bug_reports (id,project_id,script_id,owner_id,username,place_id,executor,title,message,traceback,line_info,msg_hash,count,status,created_at,last_seen_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
      .run('seed1', 'extproj1', 'extscript1', 'owner1', 'tester', 1, 'TestExec', 'Runtime error', 'boom1', '', '', hash, 19, 'open', now, now)
    const report = await worker.fetch(new Request('https://getcentrix.online/api/script/report', { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify({ key: 'EXTKEY1', scriptid: 'extscript1', hwid: 'hw1', title: 'Runtime error', message: 'boom1', username: 'tester', placeId: 1, executor: 'TestExec' }) }), setup.runtime.env)
    assert.equal(report.status, 200)
    const script = setup.runtime.database.prepare("SELECT active_version_id, rollout_percent FROM scripts WHERE id='extscript1'").get() as { active_version_id: string; rollout_percent: number }
    assert.equal(script.active_version_id, 'v1')
    assert.equal(script.rollout_percent, 100)
  } finally {
    setup.restoreFetch()
    setup.runtime.close()
  }
})

test('wallet add list and remove track a seller key with live status', async () => {
  const setup = await setupExternal()
  try {
    setup.runtime.database.prepare("INSERT INTO users (id, name, email, password_hash, discord_id, role, plan, api_key, created_at) VALUES ('buyer9', 'Wallet User', 'w9@example.com', NULL, NULL, 'member', 'Free', 'wallet-user-key', ?)").run(Date.now())
    const headers = { 'cf-connecting-ip': '203.0.113.9' }
    const early = await worker.fetch(new Request('https://getcentrix.online/api/wallet/add', { method: 'POST', headers: { ...headers, authorization: 'Bearer wallet-user-key', 'content-type': 'application/json' }, body: JSON.stringify({ key: 'EXTKEY1' }) }), setup.runtime.env)
    assert.equal(early.status, 404)
    const verify = await worker.fetch(new Request('https://getcentrix.online/api/key/verify?key=EXTKEY1&scriptid=extscript1&hwid=hw1&placeid=1', { headers }), setup.runtime.env)
    assert.match(await verify.text(), /^ACTIVE\|/)
    const authHeaders = { ...headers, authorization: 'Bearer wallet-user-key', 'content-type': 'application/json' }
    const add = await worker.fetch(new Request('https://getcentrix.online/api/wallet/add', { method: 'POST', headers: authHeaders, body: JSON.stringify({ key: 'EXTKEY1', label: 'Main key' }) }), setup.runtime.env)
    assert.equal(add.status, 200)
    const addBody = await add.json() as { ok: boolean; id: string }
    assert.equal(addBody.ok, true)
    const duplicate = await worker.fetch(new Request('https://getcentrix.online/api/wallet/add', { method: 'POST', headers: authHeaders, body: JSON.stringify({ key: 'EXTKEY1', label: 'Again' }) }), setup.runtime.env)
    assert.equal(((await duplicate.json()) as { id: string }).id, addBody.id)
    const list = await worker.fetch(new Request('https://getcentrix.online/api/wallet', { headers: authHeaders }), setup.runtime.env)
    const listBody = await list.json() as { entries: Array<{ id: string; projectName: string; status: string; label: string; bound: boolean }> }
    assert.equal(listBody.entries.length, 1)
    assert.equal(listBody.entries[0].projectName, 'ExtProj')
    assert.equal(listBody.entries[0].status, 'ACTIVE')
    assert.equal(listBody.entries[0].bound, true)
    const otherUserRemove = await worker.fetch(new Request('https://getcentrix.online/api/wallet/remove', { method: 'POST', headers: { ...headers, authorization: 'Bearer owner-key', 'content-type': 'application/json' }, body: JSON.stringify({ id: addBody.id }) }), setup.runtime.env)
    assert.equal(otherUserRemove.status, 404)
    const remove = await worker.fetch(new Request('https://getcentrix.online/api/wallet/remove', { method: 'POST', headers: authHeaders, body: JSON.stringify({ id: addBody.id }) }), setup.runtime.env)
    assert.equal(remove.status, 200)
    const afterRemove = await worker.fetch(new Request('https://getcentrix.online/api/wallet', { headers: authHeaders }), setup.runtime.env)
    assert.equal(((await afterRemove.json()) as { entries: unknown[] }).entries.length, 0)
  } finally {
    setup.restoreFetch()
    setup.runtime.close()
  }
})

test('test keys work for checks but stay out of events and analytics', async () => {
  const setup = await setupExternal()
  try {
    const ownerHeaders = { authorization: 'Bearer owner-key', 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.9' }
    const created = await worker.fetch(new Request('https://getcentrix.online/api/key/test-generate', { method: 'POST', headers: ownerHeaders, body: JSON.stringify({ projectId: 'extproj1', amount: 1, hours: 24 }) }), setup.runtime.env)
    assert.equal(created.status, 200)
    const createdBody = await created.json() as { keys: string[] }
    assert.equal(createdBody.keys.length, 1)
    const testKey = createdBody.keys[0]!
    const row = setup.runtime.database.prepare('SELECT is_test FROM keys WHERE value=?').get(testKey) as { is_test: number }
    assert.equal(row.is_test, 1)
    const analyticsBefore = await worker.fetch(new Request('https://getcentrix.online/api/analytics?days=7', { headers: ownerHeaders }), setup.runtime.env)
    const totalsBefore = ((await analyticsBefore.json()) as { totals: { checks: number } }).totals.checks
    const check = await worker.fetch(new Request(`https://getcentrix.online/api/key/check?key=${encodeURIComponent(testKey)}&scriptid=extscript1&hwid=testhw&placeid=1`, { headers: { 'cf-connecting-ip': '203.0.113.9' } }), setup.runtime.env)
    assert.equal(((await check.json()) as { status: string }).status, 'ACTIVE')
    const events = setup.runtime.database.prepare("SELECT COUNT(*) AS c FROM key_check_events WHERE status='ACTIVE'").get() as { c: number }
    assert.equal(events.c, 0)
    const analyticsAfter = await worker.fetch(new Request('https://getcentrix.online/api/analytics?days=7', { headers: ownerHeaders }), setup.runtime.env)
    assert.equal(((await analyticsAfter.json()) as { totals: { checks: number } }).totals.checks, totalsBefore)
    const forbidden = await worker.fetch(new Request('https://getcentrix.online/api/key/test-generate', { method: 'POST', headers: { authorization: 'Bearer nobody-key', 'content-type': 'application/json' }, body: JSON.stringify({ projectId: 'extproj1' }) }), setup.runtime.env)
    assert.equal(forbidden.status, 401)
  } finally {
    setup.restoreFetch()
    setup.runtime.close()
  }
})

test('migration imports keys and scripts skipping duplicates with reissue mappings', async () => {
  const setup = await setupExternal()
  try {
    setup.runtime.database.prepare("INSERT INTO users (id, name, email, password_hash, discord_id, role, plan, api_key, created_at) VALUES ('buyer9', 'Mig User', 'm9@example.com', NULL, NULL, 'member', 'Free', 'mig-user-key', ?)").run(Date.now())
    const ownerHeaders = { authorization: 'Bearer owner-key', 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.9' }
    const future = Date.now() + 86400000
    const payload = {
      keys: [
        { value: 'OLD-KEY-1' },
        { value: 'OLD-KEY-2', status: 'paused', expiresAt: future, note: 'vip' },
        { value: 'OLD-KEY-1' },
        { value: '' },
      ],
      scripts: [{ name: 'Mig.lua', source: 'return 9' }, { name: '', source: 'return 0' }],
    }
    const migrated = await worker.fetch(new Request('https://getcentrix.online/api/project/migrate', { method: 'POST', headers: ownerHeaders, body: JSON.stringify({ projectId: 'extproj1', ...payload, reissue: false }) }), setup.runtime.env)
    assert.equal(migrated.status, 200)
    const migratedBody = await migrated.json() as { inserted: number; skipped: number; scriptsCreated: number; mappings: unknown[] }
    assert.equal(migratedBody.inserted, 2)
    assert.equal(migratedBody.skipped, 2)
    assert.equal(migratedBody.scriptsCreated, 1)
    assert.deepEqual(migratedBody.mappings, [])
    const second = await worker.fetch(new Request('https://getcentrix.online/api/project/migrate', { method: 'POST', headers: ownerHeaders, body: JSON.stringify({ projectId: 'extproj1', keys: [{ value: 'OLD-KEY-1' }], reissue: true }) }), setup.runtime.env)
    const secondBody = await second.json() as { inserted: number; skipped: number }
    assert.equal(secondBody.inserted, 0)
    assert.equal(secondBody.skipped, 1)
    const reissued = await worker.fetch(new Request('https://getcentrix.online/api/project/migrate', { method: 'POST', headers: ownerHeaders, body: JSON.stringify({ projectId: 'extproj1', keys: [{ value: 'OLD-KEY-3' }], reissue: true }) }), setup.runtime.env)
    const reissuedBody = await reissued.json() as { inserted: number; mappings: Array<{ oldValue: string; newValue: string }> }
    assert.equal(reissuedBody.inserted, 1)
    assert.equal(reissuedBody.mappings[0].oldValue, 'OLD-KEY-3')
    assert.ok(reissuedBody.mappings[0].newValue.startsWith('lc_key_'))
    const pausedRow = setup.runtime.database.prepare("SELECT status, expires_at FROM keys WHERE value='OLD-KEY-2'").get() as { status: string; expires_at: number }
    assert.equal(pausedRow.status, 'paused')
    assert.equal(pausedRow.expires_at, future)
    const forbidden = await worker.fetch(new Request('https://getcentrix.online/api/project/migrate', { method: 'POST', headers: { authorization: 'Bearer mig-user-key', 'content-type': 'application/json' }, body: JSON.stringify({ projectId: 'extproj1', keys: [] }) }), setup.runtime.env)
    assert.equal(forbidden.status, 403)
    const invalid = await worker.fetch(new Request('https://getcentrix.online/api/project/migrate', { method: 'POST', headers: ownerHeaders, body: JSON.stringify({ projectId: 'extproj1', keys: 'nope' }) }), setup.runtime.env)
    assert.equal(invalid.status, 400)
  } finally {
    setup.restoreFetch()
    setup.runtime.close()
  }
})

test('hub page stats and verified reviews require recent active use', async () => {
  const setup = await setupExternal()
  try {
    const headers = { 'cf-connecting-ip': '203.0.113.9' }
    const verify = await worker.fetch(new Request('https://getcentrix.online/api/key/verify?key=EXTKEY1&scriptid=extscript1&hwid=hw1&placeid=1', { headers }), setup.runtime.env)
    assert.match(await verify.text(), /^ACTIVE\|/)
    setup.runtime.database.prepare("INSERT INTO keys (id,project_id,value,status,created_at,expires_at,note,hwid,last_reset_at,executions,plan) VALUES ('unused1','extproj1','UNUSED1','active',?,NULL,'',NULL,NULL,0,'Starter')").run(Date.now())
    const hub = await worker.fetch(new Request('https://getcentrix.online/api/hub/extproj1', { headers }), setup.runtime.env)
    assert.equal(hub.status, 200)
    const hubBody = await hub.json() as { project: { name: string }; scripts: Array<{ id: string }>; stats: { activeKeys: number; reviewCount: number }; reviews: unknown[] }
    assert.equal(hubBody.project.name, 'ExtProj')
    assert.deepEqual(hubBody.scripts.map(row => row.id), ['extscript1'])
    assert.ok(hubBody.stats.activeKeys >= 2)
    assert.equal(hubBody.stats.reviewCount, 0)
    const review = (key: string, rating: number, body: string) => worker.fetch(new Request('https://getcentrix.online/api/hub/extproj1/reviews', { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify({ key, rating, body, name: 'Buyer' }) }), setup.runtime.env)
    assert.equal((await review('UNUSED1', 5, 'never ran')).status, 403)
    assert.equal((await review('NOPE', 5, 'bad key')).status, 404)
    assert.equal((await review('EXTKEY1', 9, 'bad rating')).status, 400)
    assert.equal((await review('EXTKEY1', 5, 'Works great')).status, 200)
    assert.equal((await review('EXTKEY1', 4, 'Updated: still good')).status, 200)
    const hubAfter = await worker.fetch(new Request('https://getcentrix.online/api/hub/extproj1', { headers }), setup.runtime.env)
    const afterBody = await hubAfter.json() as { stats: { reviewCount: number; averageRating: number }; reviews: Array<{ rating: number; body: string; reviewerName: string }> }
    assert.equal(afterBody.stats.reviewCount, 1)
    assert.equal(afterBody.stats.averageRating, 4)
    assert.equal(afterBody.reviews[0].body, 'Updated: still good')
    assert.equal(afterBody.reviews[0].reviewerName, 'Buyer')
    const page = await worker.fetch(new Request('https://getcentrix.online/hub/extproj1', { headers }), setup.runtime.env)
    assert.equal(page.status, 200)
    const pageText = await page.text()
    assert.match(pageText, /Write a verified review/)
    assert.match(pageText, /extproj1/)
  } finally {
    setup.restoreFetch()
    setup.runtime.close()
  }
})

test('agency consolidated invoice upgrades all clients on approval', async () => {
  const setup = await setupExternal()
  try {
    const now = Date.now()
    setup.runtime.database.prepare("INSERT INTO users (id, name, email, password_hash, discord_id, role, plan, api_key, created_at) VALUES ('client1', 'Client One', 'c1@example.com', NULL, NULL, 'member', 'Free', 'client1-key', ?)").run(now)
    setup.runtime.database.prepare("INSERT INTO users (id, name, email, password_hash, discord_id, role, plan, api_key, created_at) VALUES ('client2', 'Client Two', 'c2@example.com', NULL, NULL, 'member', 'Free', 'client2-key', ?)").run(now)
    const agencyOwner = { authorization: 'Bearer owner-key', 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.9' }
    const created = await worker.fetch(new Request('https://getcentrix.online/api/agency', { method: 'POST', headers: agencyOwner, body: JSON.stringify({ name: 'Test Agency' }) }), setup.runtime.env)
    assert.equal(created.status, 200)
    const agencyId = ((await created.json()) as { id: string }).id
    const addClient = (userId: string) => worker.fetch(new Request('https://getcentrix.online/api/agency/clients', { method: 'POST', headers: agencyOwner, body: JSON.stringify({ agencyId, userId }) }), setup.runtime.env)
    assert.equal((await addClient('client1')).status, 200)
    assert.equal((await addClient('client2')).status, 200)
    assert.equal((await addClient('missing-user')).status, 404)
    const outsiderInvoice = await worker.fetch(new Request('https://getcentrix.online/api/agency/invoices', { method: 'POST', headers: agencyOwner, body: JSON.stringify({ agencyId, plan: 'Starter', months: 1, clientUserIds: ['client1', 'owner1'] }) }), setup.runtime.env)
    assert.equal(outsiderInvoice.status, 400)
    const invoice = await worker.fetch(new Request('https://getcentrix.online/api/agency/invoices', { method: 'POST', headers: agencyOwner, body: JSON.stringify({ agencyId, plan: 'Starter', months: 1, clientUserIds: ['client1', 'client2'] }) }), setup.runtime.env)
    assert.equal(invoice.status, 200)
    const invoiceBody = await invoice.json() as { id: string; paymentRef: string }
    assert.match(invoiceBody.paymentRef, /^AGENCY-/)
    const duplicate = await worker.fetch(new Request('https://getcentrix.online/api/agency/invoices', { method: 'POST', headers: agencyOwner, body: JSON.stringify({ agencyId, plan: 'Starter', months: 1, clientUserIds: ['client1'] }) }), setup.runtime.env)
    assert.equal(duplicate.status, 409)
    const approve = await worker.fetch(new Request('https://getcentrix.online/api/owner/purchase-requests/decide', { method: 'POST', headers: agencyOwner, body: JSON.stringify({ id: invoiceBody.id, decision: 'approve' }) }), setup.runtime.env)
    assert.equal(approve.status, 200)
    assert.equal(((await approve.json()) as { clientsApplied: number }).clientsApplied, 2)
    for (const clientId of ['client1', 'client2']) {
      const row = setup.runtime.database.prepare('SELECT plan, plan_expires_at FROM users WHERE id=?').get(clientId) as { plan: string; plan_expires_at: number }
      assert.equal(row.plan, 'Starter')
      assert.ok(row.plan_expires_at > now + 20 * 86400000)
    }
    const ownerRow = setup.runtime.database.prepare("SELECT plan FROM users WHERE id='owner1'").get() as { plan: string }
    assert.equal(ownerRow.plan, 'Advance')
    const overview = await worker.fetch(new Request('https://getcentrix.online/api/agency', { headers: agencyOwner }), setup.runtime.env)
    assert.equal(overview.status, 200)
    const overviewBody = await overview.json() as { clients: Array<{ user_id: string }>; invoices: Array<{ status: string }> }
    assert.equal(overviewBody.clients.length, 2)
    assert.equal(overviewBody.invoices[0].status, 'approved')
  } finally {
    setup.restoreFetch()
    setup.runtime.close()
  }
})

test('lifecycle journeys send once per key on matching triggers', async () => {
  const setup = await setupExternal()
  try {
    const ownerHeaders = { authorization: 'Bearer owner-key', 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.9' }
    const create = (name: string, trigger: string, message: string) => worker.fetch(new Request('https://getcentrix.online/api/journeys', { method: 'POST', headers: ownerHeaders, body: JSON.stringify({ projectId: 'extproj1', name, trigger, message }) }), setup.runtime.env)
    assert.equal((await create('Welcome', 'first_login', 'Welcome aboard!')).status, 200)
    assert.equal((await create('Bad', 'whenever', 'nope')).status, 400)
    const check = () => worker.fetch(new Request('https://getcentrix.online/api/key/check?key=EXTKEY1&scriptid=extscript1&hwid=hw1&placeid=1', { headers: { 'cf-connecting-ip': '203.0.113.9' } }), setup.runtime.env)
    const first = await check()
    const firstBody = await first.json() as { status: string; announcements?: string[] }
    assert.equal(firstBody.status, 'ACTIVE')
    assert.deepEqual(firstBody.announcements, ['Welcome aboard!'])
    const second = await check()
    assert.deepEqual(((await second.json()) as { announcements?: string[] }).announcements, [])
    assert.equal((await create('Expiring soon', 'expiry_soon', 'Your key expires soon — renew today!')).status, 200)
    const third = await check()
    assert.deepEqual(((await third.json()) as { announcements?: string[] }).announcements, ['Your key expires soon — renew today!'])
    const list = await worker.fetch(new Request('https://getcentrix.online/api/journeys?projectId=extproj1', { headers: ownerHeaders }), setup.runtime.env)
    const listBody = await list.json() as { journeys: Array<{ id: string; name: string; enabled: number }> }
    assert.equal(listBody.journeys.length, 2)
    const welcome = listBody.journeys.find(journey => journey.name === 'Welcome')!
    const toggle = await worker.fetch(new Request('https://getcentrix.online/api/journeys/toggle', { method: 'POST', headers: ownerHeaders, body: JSON.stringify({ id: welcome.id, enabled: false }) }), setup.runtime.env)
    assert.equal(toggle.status, 200)
    const unauthenticated = await worker.fetch(new Request('https://getcentrix.online/api/journeys?projectId=extproj1', { headers: { 'cf-connecting-ip': '203.0.113.9' } }), setup.runtime.env)
    assert.equal(unauthenticated.status, 401)
  } finally {
    setup.restoreFetch()
    setup.runtime.close()
  }
})

test('scoped api keys are enforced and entitlements plus remote config reach key checks', async () => {
  const setup = await setupExternal()
  try {
    const ownerHeaders = { authorization: 'Bearer owner-key', 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.9' }
    const save = await worker.fetch(new Request('https://getcentrix.online/api/project/settings', { method: 'POST', headers: ownerHeaders, body: JSON.stringify({ projectId: 'extproj1', entitlements: [{ name: 'aimbot' }, { name: 'premium_hub', premiumOnly: true }], remoteConfig: { speed: 2, enabled: true } }) }), setup.runtime.env)
    assert.equal(save.status, 200)
    const check = await worker.fetch(new Request('https://getcentrix.online/api/key/check?key=EXTKEY1&scriptid=extscript1&hwid=hw1&placeid=1', { headers: { 'cf-connecting-ip': '203.0.113.9' } }), setup.runtime.env)
    const checkBody = await check.json() as { status: string; features?: string[]; config?: Record<string, unknown>; configVersion?: number }
    assert.equal(checkBody.status, 'ACTIVE')
    assert.deepEqual(checkBody.features, ['aimbot', 'premium_hub'])
    assert.equal(checkBody.config?.speed, 2)
    assert.equal(checkBody.config?.enabled, true)
    assert.ok((checkBody.configVersion ?? 0) >= 2)
    const statusBefore = await worker.fetch(new Request('https://getcentrix.online/api/key/status', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ key: 'EXTKEY1' }) }), setup.runtime.env)
    const executionsBefore = ((await statusBefore.json()) as { executions: number }).executions
    const configOnly = await worker.fetch(new Request('https://getcentrix.online/api/key/config?key=EXTKEY1&scriptid=extscript1&hwid=hw1&placeid=1', { headers: { 'cf-connecting-ip': '203.0.113.9' } }), setup.runtime.env)
    const configBody = await configOnly.json() as { status: string; features?: string[]; config?: Record<string, unknown> }
    assert.equal(configBody.status, 'ACTIVE')
    assert.deepEqual(configBody.features, ['aimbot', 'premium_hub'])
    assert.equal(configBody.config?.speed, 2)
    const statusAfter = await worker.fetch(new Request('https://getcentrix.online/api/key/status', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ key: 'EXTKEY1' }) }), setup.runtime.env)
    assert.equal(((await statusAfter.json()) as { executions: number }).executions, executionsBefore)
    const readPlain = 'lc_readonly_test_key_123'
    setup.runtime.database.prepare('INSERT INTO api_keys (id,user_id,key,plan,created_at,label,key_prefix,expires_at,revoked_at,scopes,created_by,last_used_at,use_count) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,0)')
      .run('readonly1', 'owner1', await sha256hex(readPlain), 'Starter', Date.now(), 'read-only', readPlain.slice(0, 12), null, null, 'keys:read', 'owner1', null)
    const readHeaders = { authorization: `Bearer ${readPlain}`, 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.9' }
    const workspace = await worker.fetch(new Request('https://getcentrix.online/api/workspace', { headers: readHeaders }), setup.runtime.env)
    assert.equal(workspace.status, 200)
    const sessions = await worker.fetch(new Request('https://getcentrix.online/api/key/sessions?key=EXTKEY1', { headers: readHeaders }), setup.runtime.env)
    assert.equal(sessions.status, 200)
    const settings = await worker.fetch(new Request('https://getcentrix.online/api/project/settings', { method: 'POST', headers: readHeaders, body: JSON.stringify({ projectId: 'extproj1', maxSessions: 3 }) }), setup.runtime.env)
    assert.equal(settings.status, 403)
    const kick = await worker.fetch(new Request('https://getcentrix.online/api/key/kick', { method: 'POST', headers: readHeaders, body: JSON.stringify({ key: 'EXTKEY1' }) }), setup.runtime.env)
    assert.equal(kick.status, 403)
    const selfCreate = await worker.fetch(new Request('https://getcentrix.online/api/me/api-keys', { method: 'POST', headers: ownerHeaders, body: JSON.stringify({ label: 'scoped', scopes: ['owner', 'keys:read', 'bogus'] }) }), setup.runtime.env)
    assert.equal(selfCreate.status, 200)
    const selfBody = await selfCreate.json() as { key: string }
    const stored = setup.runtime.database.prepare('SELECT scopes FROM api_keys WHERE key_prefix=?').get(selfBody.key.slice(0, 12)) as { scopes: string }
    assert.equal(stored.scopes, 'keys:read')
  } finally {
    setup.restoreFetch()
    setup.runtime.close()
  }
})

test('key freeze extends expiry, blocks reuse while frozen, and unfreeze restores elapsed-only time', async () => {
  const setup = await setupExternal()
  try {
    const headers = { 'cf-connecting-ip': '203.0.113.9', 'content-type': 'application/json' }
    const verify = await worker.fetch(new Request('https://getcentrix.online/api/key/verify?key=EXTKEY1&scriptid=extscript1&hwid=hw1&placeid=1', { headers: { 'cf-connecting-ip': '203.0.113.9' } }), setup.runtime.env)
    assert.match(await verify.text(), /^ACTIVE\|/)
    const statusOf = async (key: string) => {
      const response = await worker.fetch(new Request('https://getcentrix.online/api/key/status', { method: 'POST', headers, body: JSON.stringify({ key }) }), setup.runtime.env)
      return await response.json() as { status: string; expiresAt?: number | null; frozenUntil?: number }
    }
    const before = await statusOf('EXTKEY1')
    assert.equal(before.status, 'ACTIVE')
    assert.ok(before.expiresAt && before.expiresAt > Date.now())
    const freeze = await worker.fetch(new Request('https://getcentrix.online/api/key/freeze', { method: 'POST', headers, body: JSON.stringify({ key: 'EXTKEY1', days: 7 }) }), setup.runtime.env)
    assert.equal(freeze.status, 200)
    const freezeBody = await freeze.json() as { ok: boolean; frozenUntil: number; expiresAt: number }
    assert.equal(freezeBody.ok, true)
    assert.ok(Math.abs(freezeBody.expiresAt - (before.expiresAt! + 7 * 86400000)) < 5000)
    assert.ok(freezeBody.frozenUntil > Date.now())
    const frozenStatus = await statusOf('EXTKEY1')
    assert.equal(frozenStatus.status, 'FROZEN')
    const again = await worker.fetch(new Request('https://getcentrix.online/api/key/freeze', { method: 'POST', headers, body: JSON.stringify({ key: 'EXTKEY1', days: 1 }) }), setup.runtime.env)
    assert.equal(again.status, 409)
    const badDays = await worker.fetch(new Request('https://getcentrix.online/api/key/freeze', { method: 'POST', headers, body: JSON.stringify({ key: 'EXTKEY1', days: 99 }) }), setup.runtime.env)
    assert.equal(badDays.status, 400)
    const unfreeze = await worker.fetch(new Request('https://getcentrix.online/api/key/unfreeze', { method: 'POST', headers, body: JSON.stringify({ key: 'EXTKEY1' }) }), setup.runtime.env)
    assert.equal(unfreeze.status, 200)
    const unfreezeBody = await unfreeze.json() as { ok: boolean; expiresAt: number }
    assert.equal(unfreezeBody.ok, true)
    assert.ok(unfreezeBody.expiresAt >= before.expiresAt!)
    assert.ok(unfreezeBody.expiresAt < before.expiresAt! + 120000)
    const after = await statusOf('EXTKEY1')
    assert.equal(after.status, 'ACTIVE')
    setup.runtime.database.prepare("INSERT INTO keys (id,project_id,value,status,created_at,expires_at,note,hwid,last_reset_at,executions,plan) VALUES ('unlim1','extproj1','UNLIM1','active',?,NULL,'',NULL,NULL,0,'Starter')").run(Date.now())
    const unlimited = await worker.fetch(new Request('https://getcentrix.online/api/key/freeze', { method: 'POST', headers, body: JSON.stringify({ key: 'UNLIM1', days: 1 }) }), setup.runtime.env)
    assert.equal(unlimited.status, 409)
    assert.match(((await unlimited.json()) as { reason?: string }).reason ?? '', /Unlimited/)
  } finally {
    setup.restoreFetch()
    setup.runtime.close()
  }
})

test('duplicate slip is rejected across purchase requests and approval consumes it', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'luacentrix-slip-test-'))
  const runtime = createBackendRuntime({
    DATABASE_PATH: join(directory, 'test.db'),
    SIGNING_SECRET: 'slip-test-signing-secret-value',
    INTEGRATION_ENCRYPTION_KEY: 'slip-test-encryption-key',
    OWNER_DISCORD_ID: 'owner1',
    REQUIRE_VERIFY: 'false',
    SLIPOK_API_KEY: 'test-slipok-key',
    PLATFORM_BANK_INFO: 'Test Bank 1234567890',
    PORT: '3101',
  })
  const schema = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'worker', 'schema.sql'), 'utf8')
  runtime.database.exec(schema)
  const now = Date.now()
  runtime.database.prepare("INSERT INTO users (id, name, email, password_hash, discord_id, role, plan, api_key, created_at) VALUES ('owner1', 'Owner', 'owner@example.com', NULL, NULL, 'owner', 'Advance', 'owner-key', ?)").run(now)
  runtime.database.prepare("INSERT INTO users (id, name, email, password_hash, discord_id, role, plan, api_key, created_at) VALUES ('buyer1', 'Buyer One', 'b1@example.com', NULL, NULL, 'member', 'Free', 'buyer1-key', ?)").run(now)
  runtime.database.prepare("INSERT INTO users (id, name, email, password_hash, discord_id, role, plan, api_key, created_at) VALUES ('buyer2', 'Buyer Two', 'b2@example.com', NULL, NULL, 'member', 'Free', 'buyer2-key', ?)").run(now)
  runtime.database.prepare("INSERT INTO purchase_requests (id,user_id,plan,months,payment_ref,discord_id,status,created_at) VALUES ('pr1','buyer1','Starter',1,'ref1','', 'pending', ?)").run(now)
  runtime.database.prepare("INSERT INTO purchase_requests (id,user_id,plan,months,payment_ref,discord_id,status,created_at) VALUES ('pr2','buyer2','Starter',1,'ref2','', 'pending', ?)").run(now)
  const originalFetch = globalThis.fetch
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    if (url.startsWith('https://api.slipok.com/')) {
      const headers = init?.headers as Record<string, string>
      assert.equal(headers['x-authorization'], 'test-slipok-key')
      return Response.json({ data: { amount: 359.07, transRef: 'TXN-DUP-1', dateTime: new Date().toISOString(), receiver: { account: { value: '1234567890' } } } })
    }
    return originalFetch(input, init)
  }) as typeof fetch
  const slipForm = () => {
    const form = new FormData()
    form.append('slip', new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])], 'slip.png', { type: 'image/png' }))
    return form
  }
  const upload = (id: string, key: string) => worker.fetch(new Request(`https://getcentrix.online/api/purchase-request/${id}/slip`, { method: 'POST', headers: { authorization: `Bearer ${key}` }, body: slipForm() }), runtime.env)
  try {
    const first = await upload('pr1', 'buyer1-key')
    assert.equal(first.status, 200)
    const firstBody = await first.json() as { ok: boolean; verified: boolean; amountMinor: number; slipAt: number }
    assert.equal(firstBody.ok, true)
    assert.equal(firstBody.verified, true)
    assert.equal(firstBody.amountMinor, 35907)
    assert.ok(firstBody.slipAt > 0)
    const second = await upload('pr2', 'buyer2-key')
    const secondBody = await second.json() as { ok: boolean; reason?: string }
    assert.equal(secondBody.ok, false)
    assert.match(secondBody.reason ?? '', /already/)
    const blockedApprove = await worker.fetch(new Request('https://getcentrix.online/api/owner/purchase-requests/decide', { method: 'POST', headers: { authorization: 'Bearer owner-key', 'content-type': 'application/json' }, body: JSON.stringify({ id: 'pr2', decision: 'approve' }) }), runtime.env)
    assert.equal(blockedApprove.status, 409)
    const approve = await worker.fetch(new Request('https://getcentrix.online/api/owner/purchase-requests/decide', { method: 'POST', headers: { authorization: 'Bearer owner-key', 'content-type': 'application/json' }, body: JSON.stringify({ id: 'pr1', decision: 'approve' }) }), runtime.env)
    assert.equal(approve.status, 200)
    const buyer = runtime.database.prepare("SELECT plan FROM users WHERE id='buyer1'").get() as { plan: string }
    assert.equal(buyer.plan, 'Starter')
    const ledger = runtime.database.prepare("SELECT status, consumed_by_id FROM used_slips").all() as Array<{ status: string; consumed_by_id: string }>
    assert.deepEqual(ledger, [{ status: 'consumed', consumed_by_id: 'pr1' }])
    const overrideApprove = await worker.fetch(new Request('https://getcentrix.online/api/owner/purchase-requests/decide', { method: 'POST', headers: { authorization: 'Bearer owner-key', 'content-type': 'application/json' }, body: JSON.stringify({ id: 'pr2', decision: 'approve', overrideReason: 'checked bank app' }) }), runtime.env)
    assert.equal(overrideApprove.status, 200)
  } finally {
    globalThis.fetch = originalFetch
    runtime.close()
  }
})

function setupQr(requireVerify = false): BackendRuntime {
  const directory = mkdtempSync(join(tmpdir(), 'luacentrix-qr-test-'))
  const runtime = createBackendRuntime({
    DATABASE_PATH: join(directory, 'test.db'),
    SIGNING_SECRET: 'qr-test-signing-secret-value',
    INTEGRATION_ENCRYPTION_KEY: 'qr-test-encryption-key-value',
    OWNER_DISCORD_ID: 'owner1',
    REQUIRE_VERIFY: requireVerify ? 'true' : 'false',
    PORT: '3100',
  })
  const schema = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'worker', 'schema.sql'), 'utf8')
  runtime.database.exec(schema)
  runtime.database.prepare("INSERT INTO users (id, name, email, password_hash, discord_id, role, plan, api_key, created_at) VALUES ('owner1', 'Owner', 'owner@example.com', NULL, NULL, 'owner', 'Advance', 'owner-key', ?)").run(Date.now())
  return runtime
}

async function startQrSession(runtime: BackendRuntime): Promise<{ sessionId: string; pollSecret: string; expiresAt: number }> {
  const response = await worker.fetch(new Request('https://getcentrix.online/api/auth/qr/start', { method: 'POST', headers: { 'cf-connecting-ip': '203.0.113.9', 'user-agent': 'QrTestBrowser/1.0' } }), runtime.env)
  assert.equal(response.status, 200)
  return await response.json() as { sessionId: string; pollSecret: string; expiresAt: number }
}

function pollQrSession(runtime: BackendRuntime, sessionId: string, pollSecret: string): Promise<Response> {
  return worker.fetch(new Request(`https://getcentrix.online/api/auth/qr/poll?session=${encodeURIComponent(sessionId)}`, { headers: { 'cf-connecting-ip': '203.0.113.9', 'x-qr-poll-secret': pollSecret } }), runtime.env)
}

function approveQrSession(runtime: BackendRuntime, sessionId: string, options: { auth?: boolean; verifyToken?: string } = {}): Promise<Response> {
  const headers: Record<string, string> = { 'cf-connecting-ip': '203.0.113.9', 'content-type': 'application/json' }
  if (options.auth !== false) headers.authorization = 'Bearer owner-key'
  if (options.verifyToken) headers['x-verify-token'] = options.verifyToken
  return worker.fetch(new Request('https://getcentrix.online/api/auth/qr/approve', { method: 'POST', headers, body: JSON.stringify({ sessionId }) }), runtime.env)
}

test('qr poll rejects a wrong secret and reports pending with the correct secret', async () => {
  const runtime = setupQr()
  try {
    const started = await startQrSession(runtime)
    const wrong = await pollQrSession(runtime, started.sessionId, 'wrong-secret')
    assert.equal(wrong.status, 403)
    const pending = await pollQrSession(runtime, started.sessionId, started.pollSecret)
    assert.deepEqual(await pending.json(), { status: 'pending' })
  } finally { runtime.close() }
})

test('qr approve requires authentication and proof of work', async () => {
  const runtime = setupQr(true)
  try {
    const started = await startQrSession(runtime)
    const unauthenticated = await approveQrSession(runtime, started.sessionId, { auth: false })
    assert.equal(unauthenticated.status, 401)
    const noProof = await approveQrSession(runtime, started.sessionId)
    assert.equal(noProof.status, 403)
    const badProof = await approveQrSession(runtime, started.sessionId, { verifyToken: 'bad.token' })
    assert.equal(badProof.status, 403)
  } finally { runtime.close() }
})

test('qr approval is consumable exactly once', async () => {
  const runtime = setupQr()
  try {
    const started = await startQrSession(runtime)
    const approved = await approveQrSession(runtime, started.sessionId)
    assert.equal(approved.status, 200)
    const secondApprove = await approveQrSession(runtime, started.sessionId)
    assert.equal(secondApprove.status, 409)
    const first = await pollQrSession(runtime, started.sessionId, started.pollSecret)
    const firstBody = await first.json() as { status: string; apiKey?: string; user?: { id: string } }
    assert.equal(firstBody.status, 'approved')
    assert.equal(firstBody.apiKey, 'owner-key')
    assert.equal(firstBody.user?.id, 'owner1')
    const second = await pollQrSession(runtime, started.sessionId, started.pollSecret)
    const secondBody = await second.json() as { status: string; apiKey?: string }
    assert.equal(secondBody.status, 'consumed')
    assert.equal(secondBody.apiKey, undefined)
  } finally { runtime.close() }
})

test('qr deny stops the session and blocks later approval', async () => {
  const runtime = setupQr()
  try {
    const started = await startQrSession(runtime)
    const denied = await worker.fetch(new Request('https://getcentrix.online/api/auth/qr/deny', { method: 'POST', headers: { 'cf-connecting-ip': '203.0.113.9', authorization: 'Bearer owner-key', 'content-type': 'application/json' }, body: JSON.stringify({ sessionId: started.sessionId }) }), runtime.env)
    assert.equal(denied.status, 200)
    const pending = await pollQrSession(runtime, started.sessionId, started.pollSecret)
    assert.deepEqual(await pending.json(), { status: 'denied' })
    const lateApprove = await approveQrSession(runtime, started.sessionId)
    assert.equal(lateApprove.status, 409)
  } finally { runtime.close() }
})

test('qr sessions expire and session details require authentication', async () => {
  const runtime = setupQr()
  try {
    const started = await startQrSession(runtime)
    const unauthenticated = await worker.fetch(new Request(`https://getcentrix.online/api/auth/qr/session?session=${encodeURIComponent(started.sessionId)}`, { headers: { 'cf-connecting-ip': '203.0.113.9' } }), runtime.env)
    assert.equal(unauthenticated.status, 401)
    const details = await worker.fetch(new Request(`https://getcentrix.online/api/auth/qr/session?session=${encodeURIComponent(started.sessionId)}`, { headers: { 'cf-connecting-ip': '203.0.113.9', authorization: 'Bearer owner-key' } }), runtime.env)
    assert.equal(details.status, 200)
    const detailBody = await details.json() as { status: string; ip: string; userAgent: string }
    assert.equal(detailBody.status, 'pending')
    assert.equal(detailBody.ip, '203.0.113.9')
    assert.equal(detailBody.userAgent, 'QrTestBrowser/1.0')
    runtime.database.prepare("UPDATE qr_login_sessions SET expires_at = ? WHERE id = ?").run(Date.now() - 1000, started.sessionId)
    const expired = await pollQrSession(runtime, started.sessionId, started.pollSecret)
    assert.deepEqual(await expired.json(), { status: 'expired' })
    const lateApprove = await approveQrSession(runtime, started.sessionId)
    assert.equal(lateApprove.status, 409)
  } finally { runtime.close() }
})

let discordProfile: { id: string; username: string; global_name: string; avatar: string | null; email: string } = { id: 'member-discord-1', username: 'member1', global_name: 'Member One', avatar: null, email: 'member1@example.com' }

function base32Bytes(value: string): Buffer {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
  const clean = value.toUpperCase().replace(/[^A-Z2-7]/g, '')
  const out: number[] = []
  let bits = 0
  let buffer = 0
  for (const char of clean) {
    buffer = (buffer << 5) | alphabet.indexOf(char)
    bits += 5
    if (bits >= 8) {
      out.push((buffer >>> (bits - 8)) & 255)
      bits -= 8
    }
  }
  return Buffer.from(out)
}

function totpCode(secret: string, time = Date.now()): string {
  const message = Buffer.alloc(8)
  message.writeBigUInt64BE(BigInt(Math.floor(time / 30000)))
  const digest = createHmac('sha1', base32Bytes(secret)).update(message).digest()
  const offset = digest[digest.length - 1]! & 15
  const binary = ((digest[offset]! & 127) << 24) | (digest[offset + 1]! << 16) | (digest[offset + 2]! << 8) | digest[offset + 3]!
  return String(binary % 1000000).padStart(6, '0')
}

function sha256Bytes(value: Buffer | string): Buffer {
  return createHash('sha256').update(value).digest()
}

function cborHead(major: number, length: number): Buffer {
  if (length < 24) return Buffer.from([(major << 5) | length])
  if (length < 256) return Buffer.from([(major << 5) | 24, length])
  return Buffer.from([(major << 5) | 25, (length >> 8) & 255, length & 255])
}

function cborText(value: string): Buffer {
  const bytes = Buffer.from(value)
  return Buffer.concat([cborHead(3, bytes.length), bytes])
}

function cborBytes(value: Buffer): Buffer {
  return Buffer.concat([cborHead(2, value.length), value])
}

function cborMap(entries: Array<[Buffer, Buffer]>): Buffer {
  return Buffer.concat([cborHead(5, entries.length), ...entries.flatMap(([key, value]) => [key, value])])
}

function coseEc2(jwk: { x: string; y: string }): Buffer {
  return cborMap([
    [Buffer.from([0x01]), Buffer.from([0x02])],
    [Buffer.from([0x03]), Buffer.from([0x26])],
    [Buffer.from([0x20]), Buffer.from([0x01])],
    [Buffer.from([0x21]), cborBytes(Buffer.from(jwk.x, 'base64url'))],
    [Buffer.from([0x22]), cborBytes(Buffer.from(jwk.y, 'base64url'))],
  ])
}

function rawToDer(raw: Buffer): Buffer {
  const trim = (value: Buffer) => {
    let index = 0
    while (index < value.length - 1 && value[index] === 0) index++
    let out = value.slice(index)
    if ((out[0]! & 0x80) !== 0) out = Buffer.concat([Buffer.from([0]), out])
    return out
  }
  const r = trim(raw.slice(0, 32))
  const s = trim(raw.slice(32))
  const body = Buffer.concat([Buffer.from([0x02, r.length]), r, Buffer.from([0x02, s.length]), s])
  return Buffer.concat([Buffer.from([0x30, body.length]), body])
}

function setupDiscord(): BackendRuntime {
  const directory = mkdtempSync(join(tmpdir(), 'luacentrix-discord-test-'))
  const runtime = createBackendRuntime({
    DATABASE_PATH: join(directory, 'test.db'),
    SIGNING_SECRET: 'discord-test-signing-secret',
    INTEGRATION_ENCRYPTION_KEY: 'discord-test-encryption-key',
    OWNER_DISCORD_ID: 'owner-discord-1',
    ALLOWED_ORIGIN: 'https://getcentrix.online',
    DISCORD_CLIENT_ID: 'test-client-id',
    DISCORD_CLIENT_SECRET: 'test-client-secret',
    REQUIRE_VERIFY: 'false',
    PORT: '3100',
  })
  const schema = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'worker', 'schema.sql'), 'utf8')
  runtime.database.exec(schema)
  return runtime
}

function stubDiscordFetch() {
  const originalFetch = globalThis.fetch
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    if (url.startsWith('https://discord.com/api/oauth2/token')) return Response.json({ access_token: 'test-access-token' })
    if (url.startsWith('https://discord.com/api/users/@me')) return Response.json(discordProfile)
    return originalFetch(input, init)
  }) as typeof fetch
  return () => { globalThis.fetch = originalFetch }
}

async function runDiscordCallback(runtime: BackendRuntime, from: string): Promise<Response> {
  const authorize = await worker.fetch(new Request(`https://getcentrix.online/api/auth/discord?from=${encodeURIComponent(from)}`, { headers: { 'cf-connecting-ip': '203.0.113.9' } }), runtime.env)
  assert.equal(authorize.status, 302)
  const state = new URL(authorize.headers.get('location') ?? '').searchParams.get('state') ?? ''
  assert.ok(state)
  return worker.fetch(new Request(`https://getcentrix.online/api/auth/discord/callback?code=oauth-code&state=${encodeURIComponent(state)}`, { headers: { 'cf-connecting-ip': '203.0.113.10' } }), runtime.env)
}

function consumeDiscordCode(runtime: BackendRuntime, code: string): Promise<Response> {
  return worker.fetch(new Request('https://getcentrix.online/api/auth/discord/consume', { method: 'POST', headers: { 'cf-connecting-ip': '203.0.113.9', 'content-type': 'application/json' }, body: JSON.stringify({ code }) }), runtime.env)
}

function completeCode(callback: Response): string {
  const location = new URL(callback.headers.get('location') ?? '')
  const code = location.searchParams.get('code') ?? ''
  assert.ok(code.startsWith('dcode_'))
  return code
}

test('discord callback redirects with a one-time code and creates a member', async () => {
  const runtime = setupDiscord()
  const restoreFetch = stubDiscordFetch()
  discordProfile = { id: 'member-discord-1', username: 'member1', global_name: 'Member One', avatar: null, email: 'member1@example.com' }
  try {
    const callback = await runDiscordCallback(runtime, '/app/keys')
    assert.equal(callback.status, 302)
    const location = new URL(callback.headers.get('location') ?? '')
    assert.equal(`${location.origin}${location.pathname}`, 'https://getcentrix.online/auth/discord/complete')
    assert.equal(location.searchParams.get('next'), '/app/keys')
    assert.ok(!(await callback.text()).includes('apiKey'))
    const code = completeCode(callback)
    const consumed = await consumeDiscordCode(runtime, code)
    assert.equal(consumed.status, 200)
    const body = await consumed.json() as { apiKey: string; user: { id: string; discord_id: string; role: string; plan: string } }
    assert.equal(body.user.discord_id, 'member-discord-1')
    assert.equal(body.user.role, 'member')
    assert.equal(body.user.plan, 'Free')
    assert.ok(body.apiKey.startsWith('lc_key_'))
    const replayed = await consumeDiscordCode(runtime, code)
    assert.equal(replayed.status, 401)
  } finally { restoreFetch(); runtime.close() }
})

test('discord callback forces owner role and Advance plan for the env owner', async () => {
  const runtime = setupDiscord()
  const restoreFetch = stubDiscordFetch()
  discordProfile = { id: 'owner-discord-1', username: 'boss', global_name: 'Boss', avatar: null, email: 'boss@example.com' }
  try {
    const callback = await runDiscordCallback(runtime, '/app')
    assert.equal(callback.status, 302)
    const consumed = await consumeDiscordCode(runtime, completeCode(callback))
    assert.equal(consumed.status, 200)
    const body = await consumed.json() as { apiKey: string; user: { role: string; plan: string } }
    assert.equal(body.user.role, 'owner')
    assert.equal(body.user.plan, 'Advance')
    assert.ok(body.apiKey.startsWith('lc_owner_'))
  } finally { restoreFetch(); runtime.close() }
})

test('discord callback promotes an existing env-owner member without rotating the key', async () => {
  const runtime = setupDiscord()
  const restoreFetch = stubDiscordFetch()
  discordProfile = { id: 'owner-discord-1', username: 'boss', global_name: 'Boss', avatar: null, email: 'boss@example.com' }
  runtime.database.prepare("INSERT INTO users (id, name, email, password_hash, discord_id, role, plan, api_key, created_at) VALUES ('u-existing', 'Old Name', NULL, NULL, 'owner-discord-1', 'member', 'Free', 'existing-key', ?)").run(Date.now())
  try {
    const callback = await runDiscordCallback(runtime, '/app')
    const consumed = await consumeDiscordCode(runtime, completeCode(callback))
    assert.equal(consumed.status, 200)
    const body = await consumed.json() as { apiKey: string; user: { role: string; plan: string; name: string } }
    assert.equal(body.apiKey, 'existing-key')
    assert.equal(body.user.role, 'owner')
    assert.equal(body.user.plan, 'Advance')
    assert.equal(body.user.name, 'Boss')
  } finally { restoreFetch(); runtime.close() }
})

test('discord callback does not change role or plan for other existing users', async () => {
  const runtime = setupDiscord()
  const restoreFetch = stubDiscordFetch()
  discordProfile = { id: 'member-discord-9', username: 'member9', global_name: 'Member Nine', avatar: null, email: 'member9@example.com' }
  runtime.database.prepare("INSERT INTO users (id, name, email, password_hash, discord_id, role, plan, api_key, created_at) VALUES ('u-member', 'Old Nine', NULL, NULL, 'member-discord-9', 'member', 'Starter', 'member-key', ?)").run(Date.now())
  try {
    const callback = await runDiscordCallback(runtime, '/app')
    const consumed = await consumeDiscordCode(runtime, completeCode(callback))
    assert.equal(consumed.status, 200)
    const body = await consumed.json() as { apiKey: string; user: { role: string; plan: string } }
    assert.equal(body.apiKey, 'member-key')
    assert.equal(body.user.role, 'member')
    assert.equal(body.user.plan, 'Starter')
  } finally { restoreFetch(); runtime.close() }
})

test('discord callback falls back to /app for unsafe from targets', async () => {
  const runtime = setupDiscord()
  const restoreFetch = stubDiscordFetch()
  discordProfile = { id: 'member-discord-1', username: 'member1', global_name: 'Member One', avatar: null, email: 'member1@example.com' }
  try {
    for (const from of ['https://evil.example/phish', '//evil.example/phish', '/\\evil.example']) {
      const callback = await runDiscordCallback(runtime, from)
      assert.equal(callback.status, 302)
      assert.equal(new URL(callback.headers.get('location') ?? '').searchParams.get('next'), '/app')
    }
  } finally { restoreFetch(); runtime.close() }
})

test('discord consume rejects expired and unknown codes', async () => {
  const runtime = setupDiscord()
  const restoreFetch = stubDiscordFetch()
  discordProfile = { id: 'member-discord-1', username: 'member1', global_name: 'Member One', avatar: null, email: 'member1@example.com' }
  try {
    const callback = await runDiscordCallback(runtime, '/app')
    const code = completeCode(callback)
    runtime.database.prepare('UPDATE discord_login_codes SET expires_at = ?').run(Date.now() - 1000)
    assert.equal((await consumeDiscordCode(runtime, code)).status, 401)
    assert.equal((await consumeDiscordCode(runtime, 'dcode_bogus')).status, 401)
    assert.equal((await consumeDiscordCode(runtime, '')).status, 401)
  } finally { restoreFetch(); runtime.close() }
})

test('api me does not expose the password hash', async () => {
  const runtime = setupDiscord()
  try {
    runtime.database.prepare("INSERT INTO users (id, name, email, password_hash, discord_id, role, plan, api_key, created_at) VALUES ('u-me', 'Me', 'me@example.com', 'salt-secret:hash-secret', NULL, 'member', 'Free', 'me-key', ?)").run(Date.now())
    const response = await worker.fetch(new Request('https://getcentrix.online/api/me', { headers: { 'cf-connecting-ip': '203.0.113.9', authorization: 'Bearer me-key' } }), runtime.env)
    assert.equal(response.status, 200)
    const text = await response.text()
    assert.ok(!text.includes('password_hash'))
    assert.ok(!text.includes('hash-secret'))
  } finally { runtime.close() }
})

test('health and status report discord configuration without secrets', async () => {
  const runtime = setupDiscord()
  try {
    const health = await worker.fetch(new Request('https://getcentrix.online/api/health', { headers: { 'cf-connecting-ip': '203.0.113.9' } }), runtime.env)
    assert.equal(health.status, 200)
    assert.equal(((await health.json()) as { discordConfigured?: boolean }).discordConfigured, true)
    const status = await worker.fetch(new Request('https://getcentrix.online/api/status', { headers: { 'cf-connecting-ip': '203.0.113.9' } }), runtime.env)
    assert.equal(((await status.json()) as { discordConfigured?: boolean }).discordConfigured, true)
    ;(runtime.env as unknown as Record<string, unknown>).DISCORD_CLIENT_ID = undefined
    const unconfigured = await worker.fetch(new Request('https://getcentrix.online/api/health', { headers: { 'cf-connecting-ip': '203.0.113.9' } }), runtime.env)
    assert.equal(((await unconfigured.json()) as { discordConfigured?: boolean }).discordConfigured, false)
  } finally { runtime.close() }
})

test('discord callback recognizes comma-separated env owners', async () => {
  const runtime = setupDiscord()
  const restoreFetch = stubDiscordFetch()
  ;(runtime.env as unknown as Record<string, unknown>).OWNER_DISCORD_ID = 'other-owner-id, owner-discord-1'
  try {
    for (const id of ['owner-discord-1', 'other-owner-id']) {
      discordProfile = { id, username: id, global_name: id, avatar: null, email: `${id}@example.com` }
      const callback = await runDiscordCallback(runtime, '/app')
      assert.equal(callback.status, 302)
      const consumed = await consumeDiscordCode(runtime, completeCode(callback))
      assert.equal(consumed.status, 200)
      const body = await consumed.json() as { user: { discord_id: string; role: string; plan: string } }
      assert.equal(body.user.discord_id, id)
      assert.equal(body.user.role, 'owner')
      assert.equal(body.user.plan, 'Advance')
    }
  } finally { restoreFetch(); runtime.close() }
})

test('workspace treats a comma-listed discord id as owner', async () => {
  const runtime = setupDiscord()
  try {
    ;(runtime.env as unknown as Record<string, unknown>).OWNER_DISCORD_ID = 'first-id,second-owner-id'
    runtime.database.prepare("INSERT INTO users (id, name, email, password_hash, discord_id, role, plan, api_key, created_at) VALUES ('u-alt', 'Alt', NULL, NULL, 'second-owner-id', 'member', 'Free', 'alt-key', ?)").run(Date.now())
    runtime.database.prepare("INSERT INTO users (id, name, email, password_hash, discord_id, role, plan, api_key, created_at) VALUES ('u-other', 'Other', NULL, NULL, NULL, 'member', 'Free', 'other-key', ?)").run(Date.now())
    const response = await worker.fetch(new Request('https://getcentrix.online/api/workspace', { headers: { 'cf-connecting-ip': '203.0.113.9', authorization: 'Bearer alt-key' } }), runtime.env)
    assert.equal(response.status, 200)
    const body = await response.json() as { users: Array<{ id: string }> }
    assert.equal(body.users.length, 2)
    assert.ok(body.users.some(u => u.id === 'u-other'))
  } finally { runtime.close() }
})

test('discord callback stores and returns the profile avatar', async () => {
  const runtime = setupDiscord()
  const restoreFetch = stubDiscordFetch()
  discordProfile = { id: 'member-discord-1', username: 'member1', global_name: 'Member One', avatar: 'a_abc123', email: 'member1@example.com' }
  try {
    const first = await runDiscordCallback(runtime, '/app')
    assert.equal(first.status, 302)
    const firstConsumed = await consumeDiscordCode(runtime, completeCode(first))
    assert.equal(firstConsumed.status, 200)
    const firstBody = await firstConsumed.json() as { user: { avatar?: string } }
    assert.equal(firstBody.user.avatar, 'https://cdn.discordapp.com/avatars/member-discord-1/a_abc123.gif')
    discordProfile = { id: 'member-discord-1', username: 'member1', global_name: 'Member One', avatar: null, email: 'member1@example.com' }
    const second = await runDiscordCallback(runtime, '/app')
    const secondConsumed = await consumeDiscordCode(runtime, completeCode(second))
    assert.equal(secondConsumed.status, 200)
    const secondBody = await secondConsumed.json() as { user: { avatar?: string } }
    assert.equal(secondBody.user.avatar, 'https://cdn.discordapp.com/avatars/member-discord-1/a_abc123.gif')
  } finally { restoreFetch(); runtime.close() }
})

function seedRewardFixture(runtime: BackendRuntime) {
  const now = Date.now()
  runtime.database.prepare("INSERT INTO users (id, name, email, password_hash, discord_id, role, plan, api_key, created_at) VALUES ('owner1', 'Owner', 'owner@example.com', NULL, NULL, 'owner', 'Advance', 'owner-key', ?)").run(now)
  runtime.database.prepare("INSERT INTO projects (id,owner_id,name,webhook_url,hwid_cooldown,checkpoints,reward_hours,place_ids,lootlabs_tier,lootlabs_tasks,created_at) VALUES ('proj1','owner1','Smoke Project','',24,'[]',24,'',1,3,?)").run(now)
  runtime.database.prepare("INSERT INTO scripts (id,project_id,name,source,enabled,versions,created_at,updated_at) VALUES ('scr1','proj1','main.lua','return 42',1,'[]',?,?)").run(now, now)
  runtime.database.prepare("INSERT INTO scripts (id,project_id,name,source,enabled,versions,created_at,updated_at) VALUES ('scr2','proj1','second.lua','return 43',1,'[]',?,?)").run(now, now)
  runtime.database.prepare("INSERT INTO scripts (id,project_id,name,source,enabled,versions,created_at,updated_at) VALUES ('scr3','proj1','disabled.lua','return 44',0,'[]',?,?)").run(now, now)
}

async function startRewardSession(runtime: BackendRuntime): Promise<{ sessionId: string; token: string }> {
  const started = await worker.fetch(new Request('https://getcentrix.online/api/reward/start', { method: 'POST', headers: { 'cf-connecting-ip': '203.0.113.9', authorization: 'Bearer owner-key', 'content-type': 'application/json' }, body: JSON.stringify({ projectId: 'proj1', provider: 'Custom' }) }), runtime.env)
  assert.equal(started.status, 200)
  const startBody = await started.json() as { sessionId: string }
  const steps = await worker.fetch(new Request(`https://getcentrix.online/api/reward/steps?session=${startBody.sessionId}`, { headers: { 'cf-connecting-ip': '203.0.113.9' } }), runtime.env)
  assert.equal(steps.status, 200)
  const stepsBody = await steps.json() as { steps: Array<{ token: string }> }
  return { sessionId: startBody.sessionId, token: stepsBody.steps[0]!.token }
}

function completeReward(runtime: BackendRuntime, token: string, hwid?: string): Promise<Response> {
  return worker.fetch(new Request('https://getcentrix.online/api/reward/complete', { method: 'POST', headers: { 'cf-connecting-ip': '203.0.113.9', 'content-type': 'application/json' }, body: JSON.stringify({ token, index: 0, ...(hwid ? { hwid } : {}) }) }), runtime.env)
}

test('bundle loader serves all enabled scripts of a project', async () => {
  const runtime = setupDiscord()
  try {
    seedRewardFixture(runtime)
    const bundle = await worker.fetch(new Request('https://getcentrix.online/l/proj1/all', { headers: { 'cf-connecting-ip': '203.0.113.9' } }), runtime.env)
    assert.equal(bundle.status, 200)
    const bundleText = await bundle.text()
    assert.ok(bundleText.includes('"scr1"'))
    assert.ok(bundleText.includes('"scr2"'))
    assert.ok(!bundleText.includes('"scr3"'))
    const missing = await worker.fetch(new Request('https://getcentrix.online/l/unknown-proj/all', { headers: { 'cf-connecting-ip': '203.0.113.9' } }), runtime.env)
    assert.equal(missing.status, 200)
    assert.ok((await missing.text()).startsWith('error("LuaCentrix: project not found"'))
    const missingScript = await worker.fetch(new Request('https://getcentrix.online/l/no-such-script', { headers: { 'cf-connecting-ip': '203.0.113.9' } }), runtime.env)
    assert.equal(missingScript.status, 200)
    assert.ok((await missingScript.text()).startsWith('error("LuaCentrix: script not found or not enabled"'))
  } finally { runtime.close() }
})

test('reward key is only issued once an HWID is stored', async () => {
  const runtime = setupDiscord()
  try {
    seedRewardFixture(runtime)
    const first = await startRewardSession(runtime)
    const blocked = await completeReward(runtime, first.token)
    assert.equal(blocked.status, 400)
    assert.match(await blocked.text(), /HWID required/)
    const stepsAfterBlock = await worker.fetch(new Request(`https://getcentrix.online/api/reward/steps?session=${first.sessionId}`, { headers: { 'cf-connecting-ip': '203.0.113.9' } }), runtime.env)
    const stepsBody = await stepsAfterBlock.json() as { key: string | null; steps: Array<{ status: string }> }
    assert.equal(stepsBody.key, null)
    assert.equal(stepsBody.steps[0]!.status, 'completed')
    const hwidSubmit = await worker.fetch(new Request('https://getcentrix.online/api/reward/hwid', { method: 'POST', headers: { 'cf-connecting-ip': '203.0.113.9', 'content-type': 'application/json' }, body: JSON.stringify({ token: first.token, hwid: 'dev-9' }) }), runtime.env)
    assert.equal(hwidSubmit.status, 200)
    const issued = await completeReward(runtime, first.token, 'dev-9')
    assert.equal(issued.status, 200)
    const issuedBody = await issued.json() as { key: string }
    assert.ok(issuedBody.key.startsWith('lc_key_'))
    const keyRow = runtime.database.prepare('SELECT hwid FROM keys WHERE value=?').get(issuedBody.key) as { hwid: string }
    assert.equal(keyRow.hwid, 'dev-9')

    const second = await startRewardSession(runtime)
    const go = await worker.fetch(new Request(`https://getcentrix.online/go/${hashToken('proj1|0')}`, { headers: { 'cf-connecting-ip': '203.0.113.9' } }), runtime.env)
    assert.equal(go.status, 302)
    const stepsAfterGo = await worker.fetch(new Request(`https://getcentrix.online/api/reward/steps?session=${second.sessionId}`, { headers: { 'cf-connecting-ip': '203.0.113.9' } }), runtime.env)
    const goStepsBody = await stepsAfterGo.json() as { key: string | null; steps: Array<{ status: string }> }
    assert.equal(goStepsBody.key, null)
    assert.equal(goStepsBody.steps[0]!.status, 'completed')
    const goHwidSubmit = await worker.fetch(new Request('https://getcentrix.online/api/reward/hwid', { method: 'POST', headers: { 'cf-connecting-ip': '203.0.113.9', 'content-type': 'application/json' }, body: JSON.stringify({ token: second.token, hwid: 'dev-7' }) }), runtime.env)
    assert.equal(goHwidSubmit.status, 200)
    const goIssued = await completeReward(runtime, second.token, 'dev-7')
    assert.equal(goIssued.status, 200)
    const goIssuedBody = await goIssued.json() as { key: string }
    const goKeyRow = runtime.database.prepare('SELECT hwid FROM keys WHERE value=?').get(goIssuedBody.key) as { hwid: string }
    assert.equal(goKeyRow.hwid, 'dev-7')
  } finally { runtime.close() }
})

test('malformed store order status body returns 400 not 500', async () => {
  const runtime = setupDiscord()
  try {
    const now = Date.now()
    runtime.database.prepare("INSERT INTO users (id, name, email, password_hash, discord_id, role, plan, api_key, created_at) VALUES ('owner1', 'Owner', 'owner@example.com', NULL, NULL, 'owner', 'Advance', 'owner-key', ?)").run(now)
    runtime.database.prepare("INSERT INTO stores (id,owner_id,slug,name,logo,currency,status,bank_info,stripe_secret_enc,stripe_webhook_secret_enc,paypal_client_id,paypal_secret_enc,paypal_webhook_id,slipok_key_enc,created_at) VALUES ('store1','owner1','smokeshop','Smoke','','THB','active','','','','','','','',?)").run(now)
    const response = await worker.fetch(new Request('https://getcentrix.online/api/store/orders/status', { method: 'POST', headers: { 'cf-connecting-ip': '203.0.113.9', authorization: 'Bearer owner-key', 'content-type': 'application/json' }, body: JSON.stringify({ action: 'confirm-paid' }) }), runtime.env)
    assert.equal(response.status, 400)
  } finally { runtime.close() }
})

test('project key prefix applies to reward and store license keys', async () => {
  const runtime = setupDiscord()
  try {
    seedRewardFixture(runtime)
    const now = Date.now()
    runtime.database.prepare("INSERT INTO stores (id,owner_id,slug,name,logo,currency,status,bank_info,stripe_secret_enc,stripe_webhook_secret_enc,paypal_client_id,paypal_secret_enc,paypal_webhook_id,slipok_key_enc,created_at) VALUES ('store1','owner1','smokeshop','Smoke Shop','','THB','active','Test Bank 1234','','','','','','',?)").run(now)
    runtime.database.prepare("INSERT INTO store_products (id,store_id,project_id,type,title,description,price_minor,currency,image,fields_json,tier,duration_hours,active,sold_count,created_at) VALUES ('prod1','store1','proj1','license','Smoke License','',500,'THB','','[]','free',24,1,0,?)").run(now)
    const saveSettings = (body: Record<string, unknown>) => worker.fetch(new Request('https://getcentrix.online/api/project/settings', { method: 'POST', headers: { 'cf-connecting-ip': '203.0.113.9', authorization: 'Bearer owner-key', 'content-type': 'application/json' }, body: JSON.stringify({ projectId: 'proj1', ...body }) }), runtime.env)
    const saved = await saveSettings({ keyPrefix: 'MYAPP' })
    assert.equal(saved.status, 200)
    assert.equal(((await saved.json()) as { keyPrefix: string }).keyPrefix, 'MYAPP')
    const paySettings = await worker.fetch(new Request('https://getcentrix.online/api/store/payment-settings', { method: 'POST', headers: { 'cf-connecting-ip': '203.0.113.9', authorization: 'Bearer owner-key', 'content-type': 'application/json' }, body: JSON.stringify({ slipokKey: 'dummy-slipok-key' }) }), runtime.env)
    assert.equal(paySettings.status, 200)
    const session = await startRewardSession(runtime)
    const completed = await completeReward(runtime, session.token, 'dev-9')
    assert.equal(completed.status, 200)
    const completedBody = await completed.json() as { key: string }
    assert.ok(completedBody.key.startsWith('MYAPP_'))
    const orderResponse = await worker.fetch(new Request('https://getcentrix.online/api/store/smokeshop/orders', { method: 'POST', headers: { 'cf-connecting-ip': '203.0.113.9', 'content-type': 'application/json' }, body: JSON.stringify({ productId: 'prod1', quantity: 1, form: {}, method: 'slip' }) }), runtime.env)
    assert.equal(orderResponse.status, 200)
    const orderBody = await orderResponse.json() as { orderId: string; receiptToken: string }
    const confirm = await worker.fetch(new Request('https://getcentrix.online/api/store/orders/status', { method: 'POST', headers: { 'cf-connecting-ip': '203.0.113.9', authorization: 'Bearer owner-key', 'content-type': 'application/json' }, body: JSON.stringify({ id: orderBody.orderId, action: 'confirm-paid' }) }), runtime.env)
    assert.equal(confirm.status, 200)
    assert.equal(((await confirm.json()) as { delivered: boolean }).delivered, true)
    const receipt = await worker.fetch(new Request(`https://getcentrix.online/api/store/smokeshop/order/${orderBody.orderId}?t=${encodeURIComponent(orderBody.receiptToken)}`, { headers: { 'cf-connecting-ip': '203.0.113.9' } }), runtime.env)
    assert.equal(receipt.status, 200)
    assert.ok((await receipt.text()).includes('MYAPP_'))
    const invalid = await saveSettings({ keyPrefix: 'x' })
    assert.equal(invalid.status, 400)
  } finally { runtime.close() }
})

test('store order evidence packet carries payment delivery and usage proof', async () => {
  const runtime = setupDiscord()
  try {
    seedRewardFixture(runtime)
    const now = Date.now()
    runtime.database.prepare("INSERT INTO stores (id,owner_id,slug,name,logo,currency,status,bank_info,stripe_secret_enc,stripe_webhook_secret_enc,paypal_client_id,paypal_secret_enc,paypal_webhook_id,slipok_key_enc,created_at) VALUES ('store1','owner1','smokeshop','Smoke Shop','','THB','active','Test Bank 1234','','','','','','',?)").run(now)
    runtime.database.prepare("INSERT INTO store_products (id,store_id,project_id,type,title,description,price_minor,currency,image,fields_json,tier,duration_hours,active,sold_count,created_at) VALUES ('prod1','store1','proj1','license','Smoke License','',500,'THB','','[]','free',24,1,0,?)").run(now)
    const paySettings = await worker.fetch(new Request('https://getcentrix.online/api/store/payment-settings', { method: 'POST', headers: { 'cf-connecting-ip': '203.0.113.9', authorization: 'Bearer owner-key', 'content-type': 'application/json' }, body: JSON.stringify({ slipokKey: 'dummy-slipok-key' }) }), runtime.env)
    assert.equal(paySettings.status, 200)
    const orderResponse = await worker.fetch(new Request('https://getcentrix.online/api/store/smokeshop/orders', { method: 'POST', headers: { 'cf-connecting-ip': '203.0.113.9', 'content-type': 'application/json' }, body: JSON.stringify({ productId: 'prod1', quantity: 1, form: {}, method: 'slip' }) }), runtime.env)
    assert.equal(orderResponse.status, 200)
    const orderBody = await orderResponse.json() as { orderId: string; receiptToken: string }
    const confirm = await worker.fetch(new Request('https://getcentrix.online/api/store/orders/status', { method: 'POST', headers: { 'cf-connecting-ip': '203.0.113.9', authorization: 'Bearer owner-key', 'content-type': 'application/json' }, body: JSON.stringify({ id: orderBody.orderId, action: 'confirm-paid' }) }), runtime.env)
    assert.equal(confirm.status, 200)
    const receipt = await worker.fetch(new Request(`https://getcentrix.online/api/store/smokeshop/order/${orderBody.orderId}?t=${encodeURIComponent(orderBody.receiptToken)}`, { headers: { 'cf-connecting-ip': '203.0.113.9' } }), runtime.env)
    assert.equal(receipt.status, 200)
    const delivered = ((await receipt.json()) as { delivered: string[] }).delivered
    runtime.database.prepare('INSERT INTO used_slips (trans_ref_hash,status,consumed_by_type,consumed_by_id,amount_minor,receiver_hash,slip_at,reserved_until,created_at) VALUES (?,?,?,?,?,?,?,?,?)')
      .run(await sha256hex('TXN-EVIDENCE-1'), 'consumed', 'store_order', orderBody.orderId, 500, '', now, now, now)
    const keyRow = runtime.database.prepare('SELECT id, origin_order_id FROM keys WHERE value=?').get(delivered[0]) as { id: string; origin_order_id: string }
    assert.equal(keyRow.origin_order_id, orderBody.orderId)
    runtime.database.prepare('INSERT INTO key_check_events (id,project_id,script_id,key_id,status,reason,hwid,ip,place_id,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
      .run('ev1', 'proj1', 'scr1', keyRow.id, 'ACTIVE', 'ACTIVE', 'hw-1', '203.0.113.9', 1, now)
    const evidence = await worker.fetch(new Request(`https://getcentrix.online/api/store/orders/evidence?id=${orderBody.orderId}`, { headers: { authorization: 'Bearer owner-key', 'cf-connecting-ip': '203.0.113.9' } }), runtime.env)
    assert.equal(evidence.status, 200)
    const body = await evidence.json() as { evidence: { order: { status: string; amountMinor: number }; payment: { slipVerified: boolean; slip: { amountMinor: number } | null }; delivery: { count: number; maskedCodes: string[] }; licenseUsage: { keyEvents: number; lastActiveAt: number | null } } }
    assert.equal(body.evidence.order.status, 'delivered')
    assert.equal(body.evidence.order.amountMinor, 500)
    assert.equal(body.evidence.payment.slipVerified, true)
    assert.equal(body.evidence.payment.slip?.amountMinor, 500)
    assert.equal(body.evidence.delivery.count, 1)
    assert.ok(body.evidence.delivery.maskedCodes[0].includes('…'))
    assert.ok(!body.evidence.delivery.maskedCodes[0].includes(delivered[0]))
    assert.equal(body.evidence.licenseUsage.keyEvents, 1)
    assert.equal(body.evidence.licenseUsage.lastActiveAt, now)
    const unauthenticated = await worker.fetch(new Request(`https://getcentrix.online/api/store/orders/evidence?id=${orderBody.orderId}`, { headers: { 'cf-connecting-ip': '203.0.113.9' } }), runtime.env)
    assert.equal(unauthenticated.status, 404)
  } finally { runtime.close() }
})

test('key system toggle and custom key UI gate the loader and payload', async () => {
  const runtime = setupDiscord()
  try {
    seedRewardFixture(runtime)
    const saveSettings = (body: Record<string, unknown>) => worker.fetch(new Request('https://getcentrix.online/api/project/settings', { method: 'POST', headers: { 'cf-connecting-ip': '203.0.113.9', authorization: 'Bearer owner-key', 'content-type': 'application/json' }, body: JSON.stringify({ projectId: 'proj1', ...body }) }), runtime.env)
    const saved = await saveSettings({ keySystemEnabled: false, customKeyUiSource: 'getgenv().LuaCentrixKeyReady = true' })
    assert.equal(saved.status, 200)
    const savedBody = await saved.json() as { keySystemEnabled: boolean; hasCustomKeyUi: boolean; customKeyUiUpdatedAt: number | null }
    assert.equal(savedBody.keySystemEnabled, false)
    assert.equal(savedBody.hasCustomKeyUi, true)
    assert.ok(savedBody.customKeyUiUpdatedAt)
    const keyui = await worker.fetch(new Request('https://getcentrix.online/keyui/proj1', { headers: { 'cf-connecting-ip': '203.0.113.9' } }), runtime.env)
    assert.equal(keyui.status, 200)
    assert.equal(await keyui.text(), 'getgenv().LuaCentrixKeyReady = true')
    const loader = await worker.fetch(new Request('https://getcentrix.online/l/scr1', { headers: { 'cf-connecting-ip': '203.0.113.9' } }), runtime.env)
    assert.equal(loader.status, 200)
    const loaderText = await loader.text()
    assert.ok(loaderText.includes('/keyui/proj1?v='))
    assert.ok(!loaderText.includes('/api/key/verify'))
    assert.ok(loaderText.includes('local status,expiry,token="open",0,""'))
    const payload = await worker.fetch(new Request('https://getcentrix.online/p/scr1?hwid=dev-1&placeid=1', { headers: { 'cf-connecting-ip': '203.0.113.9' } }), runtime.env)
    assert.equal(payload.status, 200)
    assert.ok((await payload.text()).includes('return 42'))
    const restored = await saveSettings({ keySystemEnabled: true })
    assert.equal(restored.status, 200)
    const loaderOn = await worker.fetch(new Request('https://getcentrix.online/l/scr1', { headers: { 'cf-connecting-ip': '203.0.113.9' } }), runtime.env)
    const loaderOnText = await loaderOn.text()
    assert.ok(loaderOnText.includes('/api/key/verify'))
    assert.ok(loaderOnText.includes('/keyui/proj1?v='))
    const payloadNoToken = await worker.fetch(new Request('https://getcentrix.online/p/scr1?hwid=dev-1', { headers: { 'cf-connecting-ip': '203.0.113.9' } }), runtime.env)
    assert.ok(!(await payloadNoToken.text()).includes('return 42'))
    const removed = await saveSettings({ customKeyUiRemove: true })
    assert.equal(removed.status, 200)
    assert.equal(((await removed.json()) as { hasCustomKeyUi: boolean }).hasCustomKeyUi, false)
    const goneUi = await worker.fetch(new Request('https://getcentrix.online/keyui/proj1', { headers: { 'cf-connecting-ip': '203.0.113.9' } }), runtime.env)
    assert.equal(goneUi.status, 404)
    const invalid = await saveSettings({ keySystemEnabled: 'yes' })
    assert.equal(invalid.status, 400)
  } finally { runtime.close() }
})

test('default key UI template, icon, and getkey link gate the loader', async () => {
  const runtime = setupDiscord()
  try {
    seedRewardFixture(runtime)
    const saveSettings = (body: Record<string, unknown>) => worker.fetch(new Request('https://getcentrix.online/api/project/settings', { method: 'POST', headers: { 'cf-connecting-ip': '203.0.113.9', authorization: 'Bearer owner-key', 'content-type': 'application/json' }, body: JSON.stringify({ projectId: 'proj1', ...body }) }), runtime.env)
    const templateResponse = await worker.fetch(new Request('https://getcentrix.online/keyui-template?download=1', { headers: { 'cf-connecting-ip': '203.0.113.9' } }), runtime.env)
    assert.equal(templateResponse.status, 200)
    assert.match(templateResponse.headers.get('content-disposition') ?? '', /CentrixUI_KeyUI\.luau/)
    const templateText = await templateResponse.text()
    assert.ok(templateText.includes('LuaCentrixKeyReady'))
    assert.ok(templateText.includes('LuaCentrixKeyCancelled'))
    assert.ok(templateText.includes('getcustomasset'))
    assert.ok(templateText.includes('CentrixUI'))
    assert.ok(templateText.includes('GetClientId'))
    assert.ok(templateText.includes('hwid='))
    assert.ok(templateText.includes('Check Key'))
    assert.ok(!templateText.split('\n').some(line => line.trimStart().startsWith('--')))
    const libResponse = await worker.fetch(new Request('https://getcentrix.online/lib/centrixui.luau', { headers: { 'cf-connecting-ip': '203.0.113.9' } }), runtime.env)
    assert.equal(libResponse.status, 200)
    assert.ok((await libResponse.text()).includes('function CentrixUI:CreateWindow'))
    const loaderDefault = await worker.fetch(new Request('https://getcentrix.online/l/scr1', { headers: { 'cf-connecting-ip': '203.0.113.9' } }), runtime.env)
    assert.equal(loaderDefault.status, 200)
    const loaderDefaultText = await loaderDefault.text()
    assert.ok(!loaderDefaultText.includes('/keyui-template?v='))
    assert.ok(loaderDefaultText.includes('building window'))
    assert.ok(loaderDefaultText.includes('LuaCentrixKeyUiConfig='))
    assert.ok(loaderDefaultText.includes('/api/key/verify'))
    assert.ok(loaderDefaultText.indexOf('presetKey') < loaderDefaultText.indexOf('building window'))
    const savedUi = await saveSettings({ keyUiTitle: 'My "Shop', keyUiDescription: 'Line one\nLine two', checkpoints: [{ label: 'Step 1', providers: ['Custom'], adLinks: {} }], lootlabsTier: 2, lootlabsTasks: 2 })
    assert.equal(savedUi.status, 200)
    const savedUiBody = await savedUi.json() as { keyUiTitle?: string; keyUiEnabled?: boolean }
    assert.equal(savedUiBody.keyUiTitle, 'My "Shop')
    assert.equal(savedUiBody.keyUiEnabled, true)
    const loaderConfigured = await worker.fetch(new Request('https://getcentrix.online/l/scr1', { headers: { 'cf-connecting-ip': '203.0.113.9' } }), runtime.env)
    const loaderConfiguredText = await loaderConfigured.text()
    assert.ok(loaderConfiguredText.includes('My \\"Shop'))
    assert.ok(loaderConfiguredText.includes('/getkey/proj1'))
    assert.ok(loaderConfiguredText.includes('waited<600'))
    assert.ok(loaderConfiguredText.includes('waiting up to 10 minutes for key entry'))
    const state = await LuauState.createAsync()
    try {
      assert.equal(typeof state.loadstring(loaderConfiguredText, 'loader-check'), 'function')
      assert.equal(typeof state.loadstring(templateText, 'template-check'), 'function')
    } finally { state.destroy() }
    const disabled = await saveSettings({ keyUiEnabled: false })
    assert.equal(disabled.status, 200)
    assert.equal(((await disabled.json()) as { keyUiEnabled?: boolean }).keyUiEnabled, false)
    const loaderDisabled = await worker.fetch(new Request('https://getcentrix.online/l/scr1', { headers: { 'cf-connecting-ip': '203.0.113.9' } }), runtime.env)
    const loaderDisabledText = await loaderDisabled.text()
    assert.ok(!loaderDisabledText.includes('/keyui-template'))
    assert.ok(!loaderDisabledText.includes('building window'))
    const badIcon = await saveSettings({ keyUiIcon: 'data:image/bmp;base64,Qk0=' })
    assert.equal(badIcon.status, 400)
    const pngDataUrl = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII='
    const savedIcon = await saveSettings({ keyUiIcon: pngDataUrl })
    assert.equal(savedIcon.status, 200)
    const savedIconBody = await savedIcon.json() as { hasKeyUiIcon?: boolean; keyUiIconUpdatedAt?: number | null }
    assert.equal(savedIconBody.hasKeyUiIcon, true)
    assert.ok(savedIconBody.keyUiIconUpdatedAt)
    const icon = await worker.fetch(new Request(`https://getcentrix.online/keyui-icon/proj1?v=${savedIconBody.keyUiIconUpdatedAt}`, { headers: { 'cf-connecting-ip': '203.0.113.9' } }), runtime.env)
    assert.equal(icon.status, 200)
    assert.equal(icon.headers.get('content-type'), 'image/png')
    const iconBytes = new Uint8Array(await icon.arrayBuffer())
    assert.deepEqual(Array.from(iconBytes.slice(0, 8)), [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    const reenabled = await saveSettings({ keyUiEnabled: true })
    assert.equal(reenabled.status, 200)
    await reenabled.json()
    const loaderIcon = await worker.fetch(new Request('https://getcentrix.online/l/scr1', { headers: { 'cf-connecting-ip': '203.0.113.9' } }), runtime.env)
    const loaderIconText = await loaderIcon.text()
    assert.ok(loaderIconText.includes(`/keyui-icon/proj1?v=${savedIconBody.keyUiIconUpdatedAt}`))
    const jpegDataUrl = 'data:image/jpeg;base64,/9j/4AAQSkZJRg=='
    const savedJpeg = await saveSettings({ keyUiIcon: jpegDataUrl })
    assert.equal(savedJpeg.status, 200)
    const jpegIcon = await worker.fetch(new Request('https://getcentrix.online/keyui-icon/proj1', { headers: { 'cf-connecting-ip': '203.0.113.9' } }), runtime.env)
    assert.equal(jpegIcon.status, 200)
    assert.equal(jpegIcon.headers.get('content-type'), 'image/jpeg')
    const svgDataUrl = `data:image/svg+xml;base64,${Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>').toString('base64')}`
    const savedSvg = await saveSettings({ keyUiIcon: svgDataUrl })
    assert.equal(savedSvg.status, 200)
    const loaderSvg = await worker.fetch(new Request('https://getcentrix.online/l/scr1', { headers: { 'cf-connecting-ip': '203.0.113.9' } }), runtime.env)
    assert.ok(!(await loaderSvg.text()).includes('/keyui-icon/proj1?v='))
    const badSvg = `data:image/svg+xml;base64,${Buffer.from('<svg><script>alert(1)</script></svg>').toString('base64')}`
    assert.equal((await saveSettings({ keyUiIcon: badSvg })).status, 400)
    const hugeIcon = `data:image/png;base64,${Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), Buffer.alloc(1100000)]).toString('base64')}`
    assert.equal((await saveSettings({ keyUiIcon: hugeIcon })).status, 400)
    const removedIcon = await saveSettings({ keyUiIcon: '' })
    assert.equal(removedIcon.status, 200)
    const goneIcon = await worker.fetch(new Request('https://getcentrix.online/keyui-icon/proj1', { headers: { 'cf-connecting-ip': '203.0.113.9' } }), runtime.env)
    assert.equal(goneIcon.status, 404)
    const bigUi = await saveSettings({ customKeyUiSource: 'x'.repeat(2000000) })
    assert.equal(bigUi.status, 200)
    const tooBigUi = await saveSettings({ customKeyUiSource: 'x'.repeat(2700000) })
    assert.equal(tooBigUi.status, 400)
    const clearUi = await saveSettings({ customKeyUiRemove: true })
    assert.equal(clearUi.status, 200)
    const getkeyLink = await worker.fetch(new Request('https://getcentrix.online/getkey/proj1?hwid=abc%2Ddef', { headers: { 'cf-connecting-ip': '203.0.113.9' } }), runtime.env)
    assert.equal(getkeyLink.status, 200)
    assert.match(getkeyLink.headers.get('content-security-policy') ?? '', /script-src 'unsafe-inline'/)
    const getkeyText = await getkeyLink.text()
    assert.ok(getkeyText.includes('Hardware ID'))
    assert.ok(getkeyText.includes('abc-def'))
    assert.ok(!getkeyText.includes('<input id="hwid"'))
    assert.ok(getkeyText.includes('Continue to checkpoint'))
    assert.ok(!getkeyText.includes('magnetic-cursor'))
    assert.ok(getkeyText.includes('/providers/linkvertise.svg'))
    assert.ok(getkeyText.includes('/providers/lootlabs.svg'))
    assert.ok(!getkeyText.includes('#33daff'))
    assert.ok(!getkeyText.includes('border:'))
    assert.ok(!getkeyText.includes('backdrop-filter'))
    assert.ok(getkeyText.includes('/fonts/satoshi-variable.woff2'))
    assert.ok(getkeyText.includes('/fonts/LINESeedSans_W_Rg.woff2'))
    assert.ok(getkeyText.includes('/favicon-dark.png'))
    assert.ok(getkeyText.includes('/apple-touch-icon.png'))
    assert.ok(getkeyText.includes('/logo.png'))
    assert.ok(getkeyText.includes('How it works'))
    assert.ok(getkeyText.includes('Open workspace'))
    const getkeyNoHwid = await worker.fetch(new Request('https://getcentrix.online/getkey/proj1', { headers: { 'cf-connecting-ip': '203.0.113.9' } }), runtime.env)
    assert.ok((await getkeyNoHwid.text()).includes('No device attached'))
    const healthProbe = await worker.fetch(new Request('https://getcentrix.online/api/health', { headers: { 'cf-connecting-ip': '203.0.113.9' } }), runtime.env)
    assert.equal(healthProbe.headers.get('content-security-policy'), "default-src 'none'; frame-ancestors 'none'; base-uri 'none'")
    const chooseInvalid = await worker.fetch(new Request('https://getcentrix.online/api/getkey/choose', { method: 'POST', headers: { 'cf-connecting-ip': '203.0.113.9', 'content-type': 'application/json' }, body: JSON.stringify({ projectId: 'proj1', provider: 'LootLabs', hwid: 'abc-def' }) }), runtime.env)
    assert.equal(chooseInvalid.status, 400)
    const choose = await worker.fetch(new Request('https://getcentrix.online/api/getkey/choose', { method: 'POST', headers: { 'cf-connecting-ip': '203.0.113.9', 'content-type': 'application/json' }, body: JSON.stringify({ projectId: 'proj1', provider: 'Custom', hwid: 'abc-def' }) }), runtime.env)
    assert.equal(choose.status, 200)
    const chooseBody = await choose.json() as { sessionId: string; redirectUrl: string }
    assert.ok(chooseBody.sessionId)
    assert.ok(chooseBody.redirectUrl)
    const sessionPage = await worker.fetch(new Request(`https://getcentrix.online/get/${chooseBody.sessionId}`, { headers: { 'cf-connecting-ip': '203.0.113.9' } }), runtime.env)
    assert.equal(sessionPage.status, 200)
    const sessionPageText = await sessionPage.text()
    assert.ok(sessionPageText.includes('abc-def'))
    assert.ok(sessionPageText.includes('/api/reward/open'))
    const backfillSession = await worker.fetch(new Request('https://getcentrix.online/api/getkey/choose', { method: 'POST', headers: { 'cf-connecting-ip': '203.0.113.9', 'content-type': 'application/json' }, body: JSON.stringify({ projectId: 'proj1', provider: 'Custom', hwid: 'locked-hwid' }) }), runtime.env)
    const backfillBody = await backfillSession.json() as { sessionId: string }
    const backfillLocked = await worker.fetch(new Request(`https://getcentrix.online/get/${backfillBody.sessionId}?hwid=attacker-hwid`, { headers: { 'cf-connecting-ip': '203.0.113.9' } }), runtime.env)
    const backfillLockedText = await backfillLocked.text()
    assert.ok(backfillLockedText.includes('locked-hwid'))
    assert.ok(!backfillLockedText.includes('attacker-hwid'))
    runtime.database.prepare("UPDATE reward_sessions SET hwid='' WHERE id=?").run(backfillBody.sessionId)
    const backfillOpen = await worker.fetch(new Request(`https://getcentrix.online/get/${backfillBody.sessionId}?hwid=real-hwid-77`, { headers: { 'cf-connecting-ip': '203.0.113.9' } }), runtime.env)
    assert.ok((await backfillOpen.text()).includes('real-hwid-77'))
    const stepsNow = await worker.fetch(new Request(`https://getcentrix.online/api/reward/steps?session=${chooseBody.sessionId}`, { headers: { 'cf-connecting-ip': '203.0.113.9' } }), runtime.env)
    const stepsNowBody = await stepsNow.json() as { steps: Array<{ token: string }> }
    const stepToken = stepsNowBody.steps[0]!.token
    const hwidLocked = await worker.fetch(new Request('https://getcentrix.online/api/reward/hwid', { method: 'POST', headers: { 'cf-connecting-ip': '203.0.113.9', 'content-type': 'application/json' }, body: JSON.stringify({ token: stepToken, hwid: 'other-hwid' }) }), runtime.env)
    assert.equal(hwidLocked.status, 400)
    assert.match(await hwidLocked.text(), /HWID_LOCKED/)
    const hwidPost = await worker.fetch(new Request('https://getcentrix.online/api/reward/hwid', { method: 'POST', headers: { 'cf-connecting-ip': '203.0.113.9', 'content-type': 'application/json' }, body: JSON.stringify({ token: stepToken, hwid: 'abc-def' }) }), runtime.env)
    assert.equal(hwidPost.status, 200)
    const open = await worker.fetch(new Request('https://getcentrix.online/api/reward/open', { method: 'POST', headers: { 'cf-connecting-ip': '203.0.113.9', 'content-type': 'application/json' }, body: JSON.stringify({ sessionId: chooseBody.sessionId, index: 0 }) }), runtime.env)
    assert.equal(open.status, 200)
    const openedRow = runtime.database.prepare('SELECT opened_at FROM reward_session_steps WHERE session_id=? AND step_index=0').get(chooseBody.sessionId) as { opened_at: number | null }
    assert.ok(openedRow.opened_at)
    const completeMismatch = await completeReward(runtime, stepToken, 'other-hwid')
    assert.equal(completeMismatch.status, 400)
    const completed = await completeReward(runtime, stepToken, 'abc-def')
    assert.equal(completed.status, 200)
    const completedBody = await completed.json() as { key?: string }
    assert.ok(completedBody.key)
    const boundCheck = await worker.fetch(new Request(`https://getcentrix.online/api/key/check?format=json&key=${completedBody.key}&scriptid=scr1&hwid=abc-def&placeid=1`, { headers: { 'cf-connecting-ip': '203.0.113.9' } }), runtime.env)
    assert.equal(((await boundCheck.json()) as { status: string }).status, 'ACTIVE')
    const wrongCheck = await worker.fetch(new Request(`https://getcentrix.online/api/key/check?format=json&key=${completedBody.key}&scriptid=scr1&hwid=someone-else&placeid=1`, { headers: { 'cf-connecting-ip': '203.0.113.9' } }), runtime.env)
    const wrongBody = await wrongCheck.json() as { status: string; reason?: string }
    assert.equal(wrongBody.status, 'DENIED')
    assert.equal(wrongBody.reason, 'HWID_MISMATCH')
  } finally { runtime.close() }
})

test('lootlabs return link does not complete the checkpoint without a postback', async () => {
  const runtime = setupDiscord()
  try {
    seedRewardFixture(runtime)
    const save = await worker.fetch(new Request('https://getcentrix.online/api/project/settings', { method: 'POST', headers: { 'cf-connecting-ip': '203.0.113.9', authorization: 'Bearer owner-key', 'content-type': 'application/json' }, body: JSON.stringify({ projectId: 'proj1', checkpoints: [{ label: 'Loot step', providers: ['LootLabs'], adLinks: {} }], lootlabsTier: 1, lootlabsTasks: 1 }) }), runtime.env)
    assert.equal(save.status, 200)
    const choose = await worker.fetch(new Request('https://getcentrix.online/api/getkey/choose', { method: 'POST', headers: { 'cf-connecting-ip': '203.0.113.9', 'content-type': 'application/json' }, body: JSON.stringify({ projectId: 'proj1', provider: 'LootLabs', hwid: 'loot-hwid' }) }), runtime.env)
    assert.equal(choose.status, 200)
    const chooseBody = await choose.json() as { sessionId: string; redirectUrl: string }
    const open = await worker.fetch(new Request('https://getcentrix.online/api/reward/open', { method: 'POST', headers: { 'cf-connecting-ip': '203.0.113.9', 'content-type': 'application/json' }, body: JSON.stringify({ sessionId: chooseBody.sessionId, index: 0 }) }), runtime.env)
    assert.equal(open.status, 200)
    const go = await worker.fetch(new Request(`https://getcentrix.online/go/${hashToken('proj1|0')}`, { headers: { 'cf-connecting-ip': '203.0.113.9' } }), runtime.env)
    assert.equal(go.status, 302)
    const stepsAfter = await worker.fetch(new Request(`https://getcentrix.online/api/reward/steps?session=${chooseBody.sessionId}`, { headers: { 'cf-connecting-ip': '203.0.113.9' } }), runtime.env)
    const stepsAfterBody = await stepsAfter.json() as { key: string | null; steps: Array<{ status: string }> }
    assert.equal(stepsAfterBody.key, null)
    assert.equal(stepsAfterBody.steps[0]!.status, 'pending')
  } finally { runtime.close() }
})

test('workspace does not expose password hashes', async () => {
  const runtime = setupDiscord()
  try {
    runtime.database.prepare("INSERT INTO users (id, name, email, password_hash, discord_id, role, plan, api_key, created_at) VALUES ('u-ws', 'Ws User', 'ws@example.com', 'salt-ws:hash-ws', NULL, 'member', 'Free', 'ws-key', ?)").run(Date.now())
    const response = await worker.fetch(new Request('https://getcentrix.online/api/workspace', { headers: { 'cf-connecting-ip': '203.0.113.9', authorization: 'Bearer ws-key' } }), runtime.env)
    assert.equal(response.status, 200)
    const text = await response.text()
    assert.ok(!text.includes('password_hash'))
    assert.ok(!text.includes('hash-ws'))
    const body = JSON.parse(text) as { user: { id: string }; users: Array<{ id: string }> }
    assert.equal(body.user.id, 'u-ws')
    assert.equal(body.users[0]?.id, 'u-ws')
  } finally { runtime.close() }
})

test('project settings save provider tokens encrypted and keep them when blank', async () => {
  const setup = await setupExternal()
  try {
    const save = (body: Record<string, unknown>) => worker.fetch(new Request('https://getcentrix.online/api/project/settings', { method: 'POST', headers: { 'cf-connecting-ip': '203.0.113.9', authorization: 'Bearer owner-key', 'content-type': 'application/json' }, body: JSON.stringify({ projectId: 'extproj1', ...body }) }), setup.runtime.env)
    const first = await save({ lootlabsToken: 'loot-token-1', linkvertiseToken: 'lv-token-1', lootlabsTier: 2, lootlabsTasks: 2, checkpoints: [] })
    assert.equal(first.status, 200)
    const firstBody = await first.json() as { lootlabsConfigured?: boolean; linkvertiseConfigured?: boolean }
    assert.equal(firstBody.lootlabsConfigured, true)
    assert.equal(firstBody.linkvertiseConfigured, true)
    const lootlabsRow = setup.runtime.database.prepare("SELECT token_encrypted FROM project_integrations WHERE project_id = 'extproj1' AND provider = 'LootLabs'").get() as { token_encrypted: string }
    assert.ok(lootlabsRow.token_encrypted.length > 0)
    assert.ok(!lootlabsRow.token_encrypted.includes('loot-token-1'))
    const projectRow = setup.runtime.database.prepare("SELECT lootlabs_tier, lootlabs_tasks FROM projects WHERE id = 'extproj1'").get() as { lootlabs_tier: number; lootlabs_tasks: number }
    assert.equal(projectRow.lootlabs_tier, 2)
    assert.equal(projectRow.lootlabs_tasks, 2)
    const second = await save({ lootlabsTier: 2, lootlabsTasks: 2, checkpoints: [] })
    assert.equal(second.status, 200)
    const keptRow = setup.runtime.database.prepare("SELECT token_encrypted FROM project_integrations WHERE project_id = 'extproj1' AND provider = 'LootLabs'").get() as { token_encrypted: string }
    assert.equal(keptRow.token_encrypted, lootlabsRow.token_encrypted)
  } finally {
    setup.restoreFetch()
    setup.runtime.close()
  }
})

test('owner generated api key stores expiry hash and honors revoke and suspend', async () => {
  const setup = await setupExternal()
  try {
    setup.runtime.database.prepare("INSERT INTO users (id, name, email, password_hash, discord_id, role, plan, api_key, created_at) VALUES ('member1', 'Member', 'member@example.com', NULL, NULL, 'member', 'Starter', 'member-primary', ?)").run(Date.now())
    const post = (path: string, key: string, body: Record<string, unknown>) => worker.fetch(new Request(`https://getcentrix.online${path}`, { method: 'POST', headers: { 'cf-connecting-ip': '203.0.113.9', authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body: JSON.stringify(body) }), setup.runtime.env)
    const generated = await post('/api/owner/generate-key', 'owner-key', { userId: 'member1', plan: 'Intermediate', hours: 48, label: 'Field device', scopes: ['workspace'] })
    assert.equal(generated.status, 200)
    const generatedBody = await generated.json() as { key: string; keyId: string; expiresAt: number }
    assert.ok(generatedBody.expiresAt > Date.now())
    const row = setup.runtime.database.prepare('SELECT key, expires_at, revoked_at FROM api_keys WHERE id=?').get(generatedBody.keyId) as { key: string; expires_at: number; revoked_at: number | null }
    assert.ok(!row.key.includes(generatedBody.key))
    assert.equal(row.expires_at, generatedBody.expiresAt)
    const me = await worker.fetch(new Request('https://getcentrix.online/api/me', { headers: { authorization: `Bearer ${generatedBody.key}` } }), setup.runtime.env)
    assert.equal(me.status, 200)
    const meBody = await me.json() as { user: { plan: string } }
    assert.equal(meBody.user.plan, 'Intermediate')
    const ownerViaScopedKey = await post('/api/owner/assign-plan', generatedBody.key, { userId: 'member1', plan: 'Advance' })
    assert.equal(ownerViaScopedKey.status, 403)
    setup.runtime.database.prepare('UPDATE api_keys SET expires_at=? WHERE id=?').run(Date.now() - 1000, generatedBody.keyId)
    const expired = await worker.fetch(new Request('https://getcentrix.online/api/me', { headers: { authorization: `Bearer ${generatedBody.key}` } }), setup.runtime.env)
    assert.equal(expired.status, 401)
    setup.runtime.database.prepare('UPDATE api_keys SET expires_at=? WHERE id=?').run(Date.now() + 3600000, generatedBody.keyId)
    const revoked = await post('/api/owner/api-keys/revoke', 'owner-key', { id: generatedBody.keyId })
    assert.equal(revoked.status, 200)
    const afterRevoke = await worker.fetch(new Request('https://getcentrix.online/api/me', { headers: { authorization: `Bearer ${generatedBody.key}` } }), setup.runtime.env)
    assert.equal(afterRevoke.status, 401)
    const assigned = await post('/api/owner/assign-plan', 'owner-key', { userId: 'member1', plan: 'Advance', months: 3 })
    assert.equal(assigned.status, 200)
    const assignedRow = setup.runtime.database.prepare('SELECT plan, plan_expires_at FROM users WHERE id=?').get('member1') as { plan: string; plan_expires_at: number }
    assert.equal(assignedRow.plan, 'Advance')
    assert.ok(assignedRow.plan_expires_at > Date.now() + 80 * 86400000)
    const suspended = await post('/api/owner/users/suspend', 'owner-key', { userId: 'member1', suspended: true })
    assert.equal(suspended.status, 200)
    const suspendedMe = await worker.fetch(new Request('https://getcentrix.online/api/me', { headers: { authorization: 'Bearer member-primary' } }), setup.runtime.env)
    assert.equal(suspendedMe.status, 401)
    const auditRows = await worker.fetch(new Request('https://getcentrix.online/api/owner/audit-log', { headers: { authorization: 'Bearer owner-key' } }), setup.runtime.env)
    assert.equal(auditRows.status, 200)
    const auditBody = await auditRows.json() as { log: Array<{ action: string }> }
    assert.ok(auditBody.log.some(entry => entry.action === 'api_key.generate'))
    assert.ok(auditBody.log.some(entry => entry.action === 'user.suspend'))
    assert.ok(auditBody.log.some(entry => entry.action === 'plan.assign'))
  } finally {
    setup.restoreFetch()
    setup.runtime.close()
  }
})

test('admin grant allows only the granted owner permission', async () => {
  const setup = await setupExternal()
  try {
    setup.runtime.database.prepare("INSERT INTO users (id, name, email, password_hash, discord_id, role, plan, api_key, created_at) VALUES ('admin1', 'Admin', 'admin@example.com', NULL, NULL, 'member', 'Starter', 'admin-key', ?)").run(Date.now())
    const post = (path: string, key: string, body: Record<string, unknown>) => worker.fetch(new Request(`https://getcentrix.online${path}`, { method: 'POST', headers: { 'cf-connecting-ip': '203.0.113.9', authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body: JSON.stringify(body) }), setup.runtime.env)
    const grant = await post('/api/owner/admin-grants', 'owner-key', { userId: 'admin1', permissions: ['plans.assign'] })
    assert.equal(grant.status, 200)
    const allowed = await post('/api/owner/assign-plan', 'admin-key', { userId: 'admin1', plan: 'Free' })
    assert.equal(allowed.status, 200)
    const denied = await post('/api/owner/delete-user', 'admin-key', { userId: 'admin1' })
    assert.equal(denied.status, 403)
    const selfMinted = await post('/api/owner/create-user', 'admin-key', { name: 'X', email: '', password: 'password123', role: 'owner', plan: 'Advance' })
    assert.equal(selfMinted.status, 403)
  } finally {
    setup.restoreFetch()
    setup.runtime.close()
  }
})

test('workspace sync stores projects scripts and keys on the server', async () => {
  const runtime = setupQr()
  try {
    const headers = { 'cf-connecting-ip': '203.0.113.9', authorization: 'Bearer owner-key', 'content-type': 'application/json' }
    const post = (path: string, body: Record<string, unknown>) => worker.fetch(new Request(`https://getcentrix.online${path}`, { method: 'POST', headers, body: JSON.stringify(body) }), runtime.env)
    const project = await post('/api/workspace/project', { id: 'syncproj1', name: 'Sync Project', webhookUrl: '', hwidCooldown: 24, checkpoints: [], rewardHours: 24, placeIds: '', lootlabsTier: 1, lootlabsTasks: 3, keySystemEnabled: true, keyPrefix: 'lc' })
    assert.equal(project.status, 200)
    const script = await post('/api/workspace/script', { id: 'syncscript1', projectId: 'syncproj1', name: 'Sync Script', source: 'return 99', enabled: true, rolloutPercent: 100, activeVersionId: '', versions: [{ id: 'syncscript1-v1', source: 'return 99', createdAt: Date.now() }] })
    assert.equal(script.status, 200)
    const keys = await post('/api/workspace/keys', { projectId: 'syncproj1', keys: [{ id: 'synckey1', value: 'SYNCKEY123', status: 'active', tier: 'free', expiresAt: null, note: '', hwid: null, lastResetAt: null, executions: 0, isTest: false }] })
    assert.equal(keys.status, 200)
    const workspace = await worker.fetch(new Request('https://getcentrix.online/api/workspace', { headers: { 'cf-connecting-ip': '203.0.113.9', authorization: 'Bearer owner-key' } }), runtime.env)
    assert.equal(workspace.status, 200)
    const body = await workspace.json() as { projects: Array<{ id: string; name: string }>; scripts: Array<{ id: string; source: string }>; keys: Array<{ id: string; value: string }> }
    assert.ok(body.projects.some(item => item.id === 'syncproj1' && item.name === 'Sync Project'))
    assert.ok(body.scripts.some(item => item.id === 'syncscript1' && item.source === 'return 99'))
    assert.ok(body.keys.some(item => item.id === 'synckey1' && item.value === 'SYNCKEY123'))
    const removed = await post('/api/workspace/delete', { kind: 'key', id: 'synckey1' })
    assert.equal(removed.status, 200)
    const after = await worker.fetch(new Request('https://getcentrix.online/api/workspace', { headers: { 'cf-connecting-ip': '203.0.113.9', authorization: 'Bearer owner-key' } }), runtime.env)
    const afterBody = await after.json() as { keys: Array<{ id: string }> }
    assert.ok(!afterBody.keys.some(item => item.id === 'synckey1'))
  } finally {
    runtime.close()
  }
})

test('free store claim delivers instantly once per day and stock codes dedupe', async () => {
  const runtime = setupDiscord()
  try {
    seedRewardFixture(runtime)
    const now = Date.now()
    runtime.database.prepare("INSERT INTO stores (id,owner_id,slug,name,logo,currency,status,bank_info,stripe_secret_enc,stripe_webhook_secret_enc,paypal_client_id,paypal_secret_enc,paypal_webhook_id,slipok_key_enc,created_at) VALUES ('store1','owner1','smokeshop','Smoke Shop','','THB','active','','','','','','','',?)").run(now)
    runtime.database.prepare("INSERT INTO store_products (id,store_id,project_id,type,title,description,price_minor,currency,image,fields_json,tier,duration_hours,active,sold_count,created_at) VALUES ('freeprod','store1','proj1','license','Free License','',0,'THB','','[]','free',24,1,0,?)").run(now)
    const claim = (ip: string) => worker.fetch(new Request('https://getcentrix.online/api/store/smokeshop/orders', { method: 'POST', headers: { 'cf-connecting-ip': ip, 'content-type': 'application/json' }, body: JSON.stringify({ productId: 'freeprod', quantity: 1, form: {}, method: 'free' }) }), runtime.env)
    const first = await claim('203.0.113.9')
    assert.equal(first.status, 200)
    const firstBody = await first.json() as { orderId: string; receiptToken: string; delivered: boolean }
    assert.equal(firstBody.delivered, true)
    const receipt = await worker.fetch(new Request(`https://getcentrix.online/api/store/smokeshop/order/${firstBody.orderId}?t=${encodeURIComponent(firstBody.receiptToken)}`, { headers: { 'cf-connecting-ip': '203.0.113.9' } }), runtime.env)
    assert.equal(receipt.status, 200)
    const second = await claim('203.0.113.9')
    assert.equal(second.status, 409)
    const otherIp = await claim('203.0.113.10')
    assert.equal(otherIp.status, 200)
    runtime.database.prepare("INSERT INTO store_products (id,store_id,project_id,type,title,description,price_minor,currency,image,fields_json,tier,duration_hours,active,sold_count,created_at) VALUES ('codeprod','store1','proj1','code','Code Pack','',100,'THB','','[]','free',NULL,1,0,?)").run(now)
    const stockHeaders = { 'cf-connecting-ip': '203.0.113.9', authorization: 'Bearer owner-key', 'content-type': 'application/json' }
    const stockBody = JSON.stringify({ productId: 'codeprod', codesText: 'CODE-1\nCODE-1\nCODE-2\nCODE-2\nCODE-3' })
    const added = await worker.fetch(new Request('https://getcentrix.online/api/store/stock', { method: 'POST', headers: stockHeaders, body: stockBody }), runtime.env)
    assert.equal(added.status, 200)
    const addedBody = await added.json() as { added: number; skipped: number }
    assert.equal(addedBody.added, 3)
    assert.equal(addedBody.skipped, 2)
    const again = await worker.fetch(new Request('https://getcentrix.online/api/store/stock', { method: 'POST', headers: stockHeaders, body: stockBody }), runtime.env)
    const againBody = await again.json() as { added: number; skipped: number }
    assert.equal(againBody.added, 0)
    assert.equal(againBody.skipped, 5)
    const listed = await worker.fetch(new Request('https://getcentrix.online/api/store/stock?productId=codeprod', { headers: stockHeaders }), runtime.env)
    assert.equal(listed.status, 200)
    const listedBody = await listed.json() as { counts: { available: number }; codes: Array<{ masked: string }> }
    assert.equal(listedBody.counts.available, 3)
    assert.ok(listedBody.codes.every(item => item.masked.startsWith('•')))
  } finally { runtime.close() }
})

test('web session cookie authenticates without a bearer key and blocks cookie mutations without the request header', async () => {
  const runtime = setupDiscord()
  try {
    seedRewardFixture(runtime)
    const exchange = await worker.fetch(new Request('https://getcentrix.online/api/auth/session', { method: 'POST', headers: { 'cf-connecting-ip': '203.0.113.9', 'content-type': 'application/json' }, body: JSON.stringify({ apiKey: 'owner-key' }) }), runtime.env)
    assert.equal(exchange.status, 200)
    const cookie = exchange.headers.get('set-cookie') ?? ''
    assert.ok(cookie.includes('lc_session='))
    assert.ok(cookie.includes('HttpOnly'))
    const sessionCookie = cookie.split(';')[0]
    const me = await worker.fetch(new Request('https://getcentrix.online/api/me', { headers: { cookie: sessionCookie } }), runtime.env)
    assert.equal(me.status, 200)
    const blocked = await worker.fetch(new Request('https://getcentrix.online/api/account/profile', { method: 'POST', headers: { cookie: sessionCookie, 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Cookie Owner', email: '' }) }), runtime.env)
    assert.equal(blocked.status, 403)
    const allowed = await worker.fetch(new Request('https://getcentrix.online/api/account/profile', { method: 'POST', headers: { cookie: sessionCookie, 'x-lc-request': '1', 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Cookie Owner', email: '' }) }), runtime.env)
    assert.equal(allowed.status, 200)
  } finally { runtime.close() }
})

test('remember me controls whether the web session cookie persists', async () => {
  const runtime = setupDiscord()
  try {
    seedRewardFixture(runtime)
    const exchange = (remember: boolean) => worker.fetch(new Request('https://getcentrix.online/api/auth/session', { method: 'POST', headers: { 'cf-connecting-ip': '203.0.113.9', 'content-type': 'application/json' }, body: JSON.stringify({ apiKey: 'owner-key', remember }) }), runtime.env)
    const short = await exchange(false)
    assert.equal(short.status, 200)
    const shortCookie = short.headers.get('set-cookie') ?? ''
    assert.ok(shortCookie.includes('lc_session='))
    assert.ok(shortCookie.includes('HttpOnly'))
    assert.ok(!shortCookie.includes('Max-Age='))
    const long = await exchange(true)
    assert.equal(long.status, 200)
    const longCookie = long.headers.get('set-cookie') ?? ''
    assert.ok(longCookie.includes('lc_session='))
    assert.ok(longCookie.includes('Max-Age=2592000'))
  } finally { runtime.close() }
})

test('obfuscation usage is counted and limited on the server', async () => {
  const runtime = setupDiscord()
  try {
    seedRewardFixture(runtime)
    const now = Date.now()
    runtime.database.prepare("INSERT INTO users (id,name,email,password_hash,discord_id,role,plan,api_key,created_at) VALUES ('member1','Member','member@example.com',NULL,NULL,'member','Starter','member-key',?)").run(now)
    runtime.database.prepare("INSERT INTO users (id,name,email,password_hash,discord_id,role,plan,api_key,created_at) VALUES ('freemember','Free','free@example.com',NULL,NULL,'member','Free','free-key',?)").run(now)
    runtime.database.prepare("INSERT INTO projects (id,owner_id,name,created_at) VALUES ('memberproj','member1','Member Project',?)").run(now)
    const headers = (key: string) => ({ 'cf-connecting-ip': '203.0.113.10', authorization: `Bearer ${key}`, 'content-type': 'application/json' })
    const record = (key: string, idem: string, projectId?: string) => worker.fetch(new Request('https://getcentrix.online/api/usage/obfuscation', { method: 'POST', headers: headers(key), body: JSON.stringify({ idem, ...(projectId ? { projectId } : {}) }) }), runtime.env)
    const first = await record('member-key', 'idem-usage-0001')
    assert.equal(first.status, 200)
    assert.equal(((await first.json()) as { used: number }).used, 1)
    const retry = await record('member-key', 'idem-usage-0001')
    assert.equal(((await retry.json()) as { used: number }).used, 1)
    const second = await record('member-key', 'idem-usage-0002')
    assert.equal(((await second.json()) as { used: number }).used, 2)
    const usage = await worker.fetch(new Request('https://getcentrix.online/api/usage', { headers: headers('member-key') }), runtime.env)
    const usageBody = await usage.json() as { used: number; limit: number; remaining: number }
    assert.equal(usageBody.used, 2)
    assert.equal(usageBody.limit, 50)
    assert.equal(usageBody.remaining, 48)
    const blocked = await record('free-key', 'idem-usage-0003')
    assert.equal(blocked.status, 429)
    const projectRecord = await record('member-key', 'idem-usage-0004', 'memberproj')
    assert.equal(projectRecord.status, 200)
    assert.equal(((await projectRecord.json()) as { used: number }).used, 3)
    const ownerUsage = await worker.fetch(new Request('https://getcentrix.online/api/owner/usage', { headers: headers('owner-key') }), runtime.env)
    assert.equal(ownerUsage.status, 200)
    const ownerUsageBody = await ownerUsage.json() as { users: Array<{ id: string; used: number }> }
    assert.equal(ownerUsageBody.users.find(item => item.id === 'member1')?.used, 3)
    const ownerReset = await worker.fetch(new Request('https://getcentrix.online/api/owner/users/reset-usage', { method: 'POST', headers: headers('owner-key'), body: JSON.stringify({ userId: 'member1' }) }), runtime.env)
    assert.equal(ownerReset.status, 200)
    const afterReset = await worker.fetch(new Request('https://getcentrix.online/api/usage', { headers: headers('member-key') }), runtime.env)
    assert.equal(((await afterReset.json()) as { used: number }).used, 0)
  } finally { runtime.close() }
})

test('owner reset endpoints clear HWID bindings and workspace data', async () => {
  const runtime = setupDiscord()
  try {
    seedRewardFixture(runtime)
    const now = Date.now()
    runtime.database.prepare("INSERT INTO keys (id, project_id, value, status, tier, created_at, note, hwid, last_reset_at, executions, plan) VALUES ('k1','proj1','lc_key_reset','active','free',?, '', 'hw-1', ?, 0, 'Free')").run(now, now)
    const headers = { 'cf-connecting-ip': '203.0.113.9', authorization: 'Bearer owner-key', 'content-type': 'application/json' }
    const reset = await worker.fetch(new Request('https://getcentrix.online/api/owner/reset-all-hwids', { method: 'POST', headers, body: '{}' }), runtime.env)
    assert.equal(reset.status, 200)
    const key = runtime.database.prepare("SELECT hwid, last_reset_at FROM keys WHERE id='k1'").get() as { hwid: string | null; last_reset_at: number | null }
    assert.equal(key.hwid, null)
    assert.equal(key.last_reset_at, null)
    const workspace = await worker.fetch(new Request('https://getcentrix.online/api/owner/users/reset-workspace', { method: 'POST', headers, body: JSON.stringify({ userId: 'owner1' }) }), runtime.env)
    assert.equal(workspace.status, 200)
    const projects = runtime.database.prepare("SELECT COUNT(*) AS count FROM projects WHERE owner_id='owner1'").get() as { count: number }
    assert.equal(projects.count, 0)
    const scripts = runtime.database.prepare("SELECT COUNT(*) AS count FROM scripts WHERE project_id='proj1'").get() as { count: number }
    assert.equal(scripts.count, 0)
    const keys = runtime.database.prepare("SELECT COUNT(*) AS count FROM keys WHERE project_id='proj1'").get() as { count: number }
    assert.equal(keys.count, 0)
  } finally { runtime.close() }
})

test('password reset and suspension revoke web sessions', async () => {
  const runtime = setupDiscord()
  try {
    seedRewardFixture(runtime)
    const now = Date.now()
    runtime.database.prepare("INSERT INTO users (id,name,email,password_hash,discord_id,role,plan,api_key,created_at) VALUES ('member1','Member','member@example.com',NULL,NULL,'member','Starter','member-key',?)").run(now)
    const headers = { 'cf-connecting-ip': '203.0.113.10', 'content-type': 'application/json' }
    const ownerHeaders = { 'cf-connecting-ip': '203.0.113.9', authorization: 'Bearer owner-key', 'content-type': 'application/json' }
    const exchange = await worker.fetch(new Request('https://getcentrix.online/api/auth/session', { method: 'POST', headers, body: JSON.stringify({ apiKey: 'member-key', remember: false }) }), runtime.env)
    assert.equal(exchange.status, 200)
    const cookie = (exchange.headers.get('set-cookie') ?? '').split(';')[0]
    assert.ok(cookie.startsWith('lc_session='))
    const me = await worker.fetch(new Request('https://getcentrix.online/api/me', { headers: { cookie } }), runtime.env)
    assert.equal(me.status, 200)
    const reset = await worker.fetch(new Request('https://getcentrix.online/api/owner/reset-password', { method: 'POST', headers: ownerHeaders, body: JSON.stringify({ userId: 'member1', password: 'newpassword1' }) }), runtime.env)
    assert.equal(reset.status, 200)
    const afterReset = await worker.fetch(new Request('https://getcentrix.online/api/me', { headers: { cookie } }), runtime.env)
    assert.equal(afterReset.status, 401)
    const exchange2 = await worker.fetch(new Request('https://getcentrix.online/api/auth/session', { method: 'POST', headers, body: JSON.stringify({ apiKey: 'member-key', remember: false }) }), runtime.env)
    assert.equal(exchange2.status, 200)
    const cookie2 = (exchange2.headers.get('set-cookie') ?? '').split(';')[0]
    const suspend = await worker.fetch(new Request('https://getcentrix.online/api/owner/users/suspend', { method: 'POST', headers: ownerHeaders, body: JSON.stringify({ userId: 'member1', suspended: true }) }), runtime.env)
    assert.equal(suspend.status, 200)
    const sessions = runtime.database.prepare("SELECT COUNT(*) AS count FROM web_sessions WHERE user_id='member1'").get() as { count: number }
    assert.equal(sessions.count, 0)
    const afterSuspend = await worker.fetch(new Request('https://getcentrix.online/api/me', { headers: { cookie: cookie2 } }), runtime.env)
    assert.equal(afterSuspend.status, 401)
  } finally { runtime.close() }
})

test('two-factor setup, login enforcement, disable, and owner reset', async () => {
  const runtime = setupDiscord()
  try {
    seedRewardFixture(runtime)
    const now = Date.now()
    runtime.database.prepare("INSERT INTO users (id,name,email,password_hash,discord_id,role,plan,api_key,created_at) VALUES ('member1','Member','member@example.com',NULL,NULL,'member','Starter','member-key',?)").run(now)
    const jsonHeaders = { 'cf-connecting-ip': '203.0.113.10', 'content-type': 'application/json' }
    const ownerHeaders = { 'cf-connecting-ip': '203.0.113.9', authorization: 'Bearer owner-key', 'content-type': 'application/json' }
    const memberHeaders = { 'cf-connecting-ip': '203.0.113.10', authorization: 'Bearer member-key', 'content-type': 'application/json' }
    const login = (body: Record<string, unknown>) => worker.fetch(new Request('https://getcentrix.online/api/auth/login', { method: 'POST', headers: jsonHeaders, body: JSON.stringify({ email: 'member@example.com', ...body }) }), runtime.env)
    const reset = await worker.fetch(new Request('https://getcentrix.online/api/owner/reset-password', { method: 'POST', headers: ownerHeaders, body: JSON.stringify({ userId: 'member1', password: 'memberpass1' }) }), runtime.env)
    assert.equal(reset.status, 200)
    assert.equal((await login({ password: 'memberpass1' })).status, 200)
    const setup = await worker.fetch(new Request('https://getcentrix.online/api/account/2fa/setup', { method: 'POST', headers: memberHeaders, body: '{}' }), runtime.env)
    assert.equal(setup.status, 200)
    const { secret } = await setup.json() as { secret: string }
    assert.ok(secret.length >= 16)
    const me = await worker.fetch(new Request('https://getcentrix.online/api/me', { headers: memberHeaders }), runtime.env)
    const meBody = await me.json() as { user: Record<string, unknown> }
    assert.equal('totp_secret' in meBody.user, false)
    const enable = await worker.fetch(new Request('https://getcentrix.online/api/account/2fa/enable', { method: 'POST', headers: memberHeaders, body: JSON.stringify({ code: totpCode(secret) }) }), runtime.env)
    assert.equal(enable.status, 200)
    assert.equal((await login({ password: 'memberpass1' })).status, 401)
    assert.equal((await login({ password: 'memberpass1', code: '000000' })).status, 401)
    assert.equal((await login({ password: 'memberpass1', code: totpCode(secret) })).status, 200)
    const disable = await worker.fetch(new Request('https://getcentrix.online/api/account/2fa/disable', { method: 'POST', headers: memberHeaders, body: JSON.stringify({ code: totpCode(secret) }) }), runtime.env)
    assert.equal(disable.status, 200)
    assert.equal((await login({ password: 'memberpass1' })).status, 200)
    const setup2 = await worker.fetch(new Request('https://getcentrix.online/api/account/2fa/setup', { method: 'POST', headers: memberHeaders, body: '{}' }), runtime.env)
    const secret2 = ((await setup2.json()) as { secret: string }).secret
    const enable2 = await worker.fetch(new Request('https://getcentrix.online/api/account/2fa/enable', { method: 'POST', headers: memberHeaders, body: JSON.stringify({ code: totpCode(secret2) }) }), runtime.env)
    assert.equal(enable2.status, 200)
    assert.equal((await login({ password: 'memberpass1' })).status, 401)
    const ownerReset = await worker.fetch(new Request('https://getcentrix.online/api/owner/users/reset-2fa', { method: 'POST', headers: ownerHeaders, body: JSON.stringify({ userId: 'member1' }) }), runtime.env)
    assert.equal(ownerReset.status, 200)
    assert.equal((await login({ password: 'memberpass1' })).status, 200)
  } finally { runtime.close() }
})

test('repeated HWID mismatches flag a key and the owner can clear or ban it', async () => {
  const runtime = setupDiscord()
  try {
    seedRewardFixture(runtime)
    const now = Date.now()
    runtime.database.prepare("INSERT INTO keys (id,project_id,value,status,tier,created_at,note,hwid,last_reset_at,executions,plan) VALUES ('shared1','proj1','lc_key_shared','active','free',?, '', 'device-1', NULL, 0, 'Free')").run(now)
    const check = async () => {
      const denied = await worker.fetch(new Request('https://getcentrix.online/api/key/check?key=lc_key_shared&scriptid=scr1&hwid=device-2', { headers: { 'cf-connecting-ip': '203.0.113.9' } }), runtime.env)
      assert.equal(denied.status, 200)
      assert.equal(((await denied.json()) as { reason?: string }).reason, 'HWID_MISMATCH')
    }
    for (let attempt = 0; attempt < 3; attempt++) await check()
    const flagged = runtime.database.prepare("SELECT sharing_score, flagged_at, flag_reason FROM keys WHERE id='shared1'").get() as { sharing_score: number; flagged_at: number | null; flag_reason: string }
    assert.ok(flagged.sharing_score >= 6)
    assert.ok(flagged.flagged_at)
    assert.match(flagged.flag_reason, /HWID_MISMATCH/)
    const ownerHeaders = { 'cf-connecting-ip': '203.0.113.9', authorization: 'Bearer owner-key', 'content-type': 'application/json' }
    const list = await worker.fetch(new Request('https://getcentrix.online/api/owner/sharing-flags', { headers: ownerHeaders }), runtime.env)
    assert.equal(list.status, 200)
    const flags = ((await list.json()) as { flags: Array<{ id: string; masked: string }> }).flags
    assert.equal(flags.length, 1)
    assert.ok(flags[0]!.masked.includes('…'))
    const clear = await worker.fetch(new Request('https://getcentrix.online/api/owner/sharing-flags/action', { method: 'POST', headers: ownerHeaders, body: JSON.stringify({ keyId: 'shared1', action: 'clear' }) }), runtime.env)
    assert.equal(clear.status, 200)
    const cleared = runtime.database.prepare("SELECT sharing_score, flagged_at FROM keys WHERE id='shared1'").get() as { sharing_score: number; flagged_at: number | null }
    assert.equal(cleared.sharing_score, 0)
    assert.equal(cleared.flagged_at, null)
    for (let attempt = 0; attempt < 3; attempt++) await check()
    const ban = await worker.fetch(new Request('https://getcentrix.online/api/owner/sharing-flags/action', { method: 'POST', headers: ownerHeaders, body: JSON.stringify({ keyId: 'shared1', action: 'ban' }) }), runtime.env)
    assert.equal(ban.status, 200)
    assert.equal((runtime.database.prepare("SELECT status FROM keys WHERE id='shared1'").get() as { status: string }).status, 'banned')
  } finally { runtime.close() }
})

test('passkey registration and sign-in verify a virtual authenticator', async () => {
  const runtime = setupDiscord()
  try {
    seedRewardFixture(runtime)
    const ownerHeaders = { 'cf-connecting-ip': '203.0.113.9', authorization: 'Bearer owner-key', 'content-type': 'application/json' }
    const publicHeaders = { 'cf-connecting-ip': '203.0.113.9', 'content-type': 'application/json' }
    const optionsResponse = await worker.fetch(new Request('https://getcentrix.online/api/account/passkeys/register/options', { method: 'POST', headers: ownerHeaders, body: '{}' }), runtime.env)
    assert.equal(optionsResponse.status, 200)
    const options = await optionsResponse.json() as { challenge: string; rp: { id: string }; token: string }
    const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']) as CryptoKeyPair
    const jwk = await crypto.subtle.exportKey('jwk', pair.publicKey) as { x: string; y: string }
    const credentialId = randomBytes(16)
    const authData = Buffer.concat([
      sha256Bytes(options.rp.id),
      Buffer.from([0x45]),
      Buffer.from([0, 0, 0, 0]),
      Buffer.alloc(16),
      Buffer.from([(credentialId.length >> 8) & 255, credentialId.length & 255]),
      credentialId,
      coseEc2(jwk),
    ])
    const attestation = cborMap([[cborText('fmt'), cborText('none')], [cborText('attStmt'), cborMap([])], [cborText('authData'), cborBytes(authData)]])
    const registerClient = Buffer.from(JSON.stringify({ type: 'webauthn.create', challenge: options.challenge, origin: 'https://getcentrix.online' }))
    const register = await worker.fetch(new Request('https://getcentrix.online/api/account/passkeys/register', {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify({ token: options.token, name: 'Test passkey', response: { id: credentialId.toString('base64url'), rawId: credentialId.toString('base64url'), clientDataJSON: registerClient.toString('base64url'), attestationObject: attestation.toString('base64url'), transports: ['internal'] } }),
    }), runtime.env)
    assert.equal(register.status, 200)
    const listed = await worker.fetch(new Request('https://getcentrix.online/api/account/passkeys', { headers: ownerHeaders }), runtime.env)
    const listedBody = await listed.json() as { passkeys: Array<{ name: string }> }
    assert.equal(listedBody.passkeys.length, 1)
    assert.equal(listedBody.passkeys[0]!.name, 'Test passkey')
    const loginOptionsResponse = await worker.fetch(new Request('https://getcentrix.online/api/auth/passkey/login/options', { method: 'POST', headers: publicHeaders, body: '{}' }), runtime.env)
    assert.equal(loginOptionsResponse.status, 200)
    const loginOptions = await loginOptionsResponse.json() as { challenge: string; rpId: string; token: string }
    const loginAuthData = Buffer.concat([sha256Bytes(loginOptions.rpId), Buffer.from([0x05]), Buffer.from([0, 0, 0, 1])])
    const loginClient = Buffer.from(JSON.stringify({ type: 'webauthn.get', challenge: loginOptions.challenge, origin: 'https://getcentrix.online' }))
    const signed = Buffer.concat([loginAuthData, sha256Bytes(loginClient)])
    const rawSignature = Buffer.from(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, pair.privateKey, signed))
    const login = await worker.fetch(new Request('https://getcentrix.online/api/auth/passkey/login', {
      method: 'POST',
      headers: publicHeaders,
      body: JSON.stringify({ token: loginOptions.token, remember: false, response: { id: credentialId.toString('base64url'), rawId: credentialId.toString('base64url'), clientDataJSON: loginClient.toString('base64url'), authenticatorData: loginAuthData.toString('base64url'), signature: rawToDer(rawSignature).toString('base64url'), userHandle: null } }),
    }), runtime.env)
    assert.equal(login.status, 200)
    const cookie = (login.headers.get('set-cookie') ?? '').split(';')[0]
    assert.ok(cookie.startsWith('lc_session='))
    const me = await worker.fetch(new Request('https://getcentrix.online/api/me', { headers: { cookie } }), runtime.env)
    assert.equal(me.status, 200)
    const stored = runtime.database.prepare('SELECT counter FROM passkeys WHERE credential_id=?').get(credentialId.toString('base64url')) as { counter: number }
    assert.equal(stored.counter, 1)
  } finally { runtime.close() }
})

test('stripe subscription webhooks assign plans and record invoices', async () => {
  const runtime = setupDiscord()
  try {
    seedRewardFixture(runtime)
    const now = Date.now()
    runtime.database.prepare("INSERT INTO users (id,name,email,password_hash,discord_id,role,plan,api_key,created_at) VALUES ('member1','Member','member@example.com',NULL,NULL,'member','Free','member-key',?)").run(now)
    const env = runtime.env as unknown as Record<string, unknown>
    env.BILLING_STRIPE_WEBHOOK_SECRET = 'whsec_test'
    env.BILLING_STRIPE_SECRET = 'sk_test'
    await runtime.env.KV.put('billing_prices', JSON.stringify({ price_starter: 'Starter' }))
    const post = async (event: Record<string, unknown>, secret = 'whsec_test') => {
      const payload = JSON.stringify(event)
      const timestamp = Math.floor(Date.now() / 1000)
      const signature = createHmac('sha256', secret).update(`${timestamp}.${payload}`).digest('hex')
      return worker.fetch(new Request('https://getcentrix.online/api/billing/webhook', { method: 'POST', headers: { 'stripe-signature': `t=${timestamp},v1=${signature}`, 'content-type': 'application/json' }, body: payload }), runtime.env)
    }
    const periodEnd = Math.floor(Date.now() / 1000) + 30 * 86400
    const checkout = await post({ type: 'checkout.session.completed', data: { object: { id: 'cs_1', mode: 'subscription', customer: 'cus_1', subscription: 'sub_1', client_reference_id: 'member1', metadata: { userId: 'member1' } } } })
    assert.equal(checkout.status, 200, await checkout.clone().text())
    const updated = await post({ type: 'customer.subscription.updated', data: { object: { id: 'sub_1', customer: 'cus_1', status: 'active', current_period_end: periodEnd, cancel_at_period_end: false, metadata: { userId: 'member1' }, items: { data: [{ price: { id: 'price_starter' } }] } } } })
    assert.equal(updated.status, 200)
    const member = runtime.database.prepare("SELECT plan, plan_expires_at FROM users WHERE id='member1'").get() as { plan: string; plan_expires_at: number }
    assert.equal(member.plan, 'Starter')
    assert.equal(member.plan_expires_at, periodEnd * 1000)
    const invoice = await post({ type: 'invoice.paid', data: { object: { id: 'in_1', customer: 'cus_1', subscription: 'sub_1', amount_paid: 900, currency: 'usd', status: 'paid', period_start: periodEnd - 30 * 86400, period_end: periodEnd, hosted_invoice_url: 'https://invoice.stripe.test/in_1' } } })
    assert.equal(invoice.status, 200)
    const listing = await worker.fetch(new Request('https://getcentrix.online/api/billing/subscription', { headers: { 'cf-connecting-ip': '203.0.113.10', authorization: 'Bearer member-key' } }), runtime.env)
    assert.equal(listing.status, 200)
    const listingBody = await listing.json() as { configured: boolean; subscription: { plan: string } | null; invoices: Array<{ currency: string; status: string }> }
    assert.equal(listingBody.configured, true)
    assert.equal(listingBody.subscription?.plan, 'Starter')
    assert.equal(listingBody.invoices.length, 1)
    assert.equal(listingBody.invoices[0]!.currency, 'USD')
    assert.equal(listingBody.invoices[0]!.status, 'paid')
    const invalid = await post({ type: 'invoice.paid', data: { object: {} } }, 'wrong')
    assert.equal(invalid.status, 400)
    const cancelled = await post({ type: 'customer.subscription.deleted', data: { object: { id: 'sub_1', customer: 'cus_1', status: 'canceled', metadata: { userId: 'member1' }, items: { data: [{ price: { id: 'price_starter' } }] } } } })
    assert.equal(cancelled.status, 200)
    assert.equal((runtime.database.prepare("SELECT plan FROM users WHERE id='member1'").get() as { plan: string }).plan, 'Free')
  } finally { runtime.close() }
})

test('support ticket chat attaches files and closing purges them', async () => {
  const runtime = setupDiscord()
  try {
    seedRewardFixture(runtime)
    const now = Date.now()
    runtime.database.prepare("INSERT INTO users (id,name,email,password_hash,discord_id,role,plan,api_key,created_at) VALUES ('member1','Member','member@example.com',NULL,NULL,'member','Starter','member-key',?)").run(now)
    const ownerHeaders = { 'cf-connecting-ip': '203.0.113.9', authorization: 'Bearer owner-key' }
    const memberHeaders = { 'cf-connecting-ip': '203.0.113.10', authorization: 'Bearer member-key', 'content-type': 'application/json' }
    const created = await worker.fetch(new Request('https://getcentrix.online/api/support/tickets', { method: 'POST', headers: memberHeaders, body: JSON.stringify({ subject: 'Help needed', category: 'bug', body: 'It broke' }) }), runtime.env)
    assert.equal(created.status, 200)
    const ticketId = ((await created.json()) as { ticketId: string }).ticketId
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4])
    const form = new FormData()
    form.append('file', new File([png], 'shot.png', { type: 'image/png' }))
    const uploaded = await worker.fetch(new Request(`https://getcentrix.online/api/support/tickets/${ticketId}/attachments`, { method: 'POST', headers: { 'cf-connecting-ip': '203.0.113.10', authorization: 'Bearer member-key' }, body: form }), runtime.env)
    assert.equal(uploaded.status, 200)
    const attachmentId = ((await uploaded.json()) as { attachment: { id: string } }).attachment.id
    const badForm = new FormData()
    badForm.append('file', new File(['MZ evil'], 'evil.png', { type: 'image/png' }))
    const rejected = await worker.fetch(new Request(`https://getcentrix.online/api/support/tickets/${ticketId}/attachments`, { method: 'POST', headers: { 'cf-connecting-ip': '203.0.113.10', authorization: 'Bearer member-key' }, body: badForm }), runtime.env)
    assert.equal(rejected.status, 400)
    const sent = await worker.fetch(new Request(`https://getcentrix.online/api/support/tickets/${ticketId}/messages`, { method: 'POST', headers: memberHeaders, body: JSON.stringify({ body: 'screenshot attached', attachmentIds: [attachmentId] }) }), runtime.env)
    assert.equal(sent.status, 200)
    const fetched = await worker.fetch(new Request(`https://getcentrix.online/api/support/tickets/${ticketId}`, { headers: { 'cf-connecting-ip': '203.0.113.10', authorization: 'Bearer member-key' } }), runtime.env)
    assert.equal(fetched.status, 200)
    const fetchedBody = await fetched.json() as { attachments: Array<{ id: string; status: string }> }
    assert.ok(fetchedBody.attachments.some(item => item.id === attachmentId && item.status === 'attached'))
    const outsider = await worker.fetch(new Request(`https://getcentrix.online/api/support/tickets/${ticketId}`, { headers: { 'cf-connecting-ip': '203.0.113.11', authorization: 'Bearer owner-key' } }), runtime.env)
    assert.equal(outsider.status, 200)
    const closed = await worker.fetch(new Request(`https://getcentrix.online/api/support/tickets/${ticketId}/close`, { method: 'POST', headers: memberHeaders, body: JSON.stringify({}) }), runtime.env)
    assert.equal(closed.status, 200)
    const gone = await worker.fetch(new Request(`https://getcentrix.online/api/support/tickets/${ticketId}/attachments/${attachmentId}`, { headers: { 'cf-connecting-ip': '203.0.113.10', authorization: 'Bearer member-key' } }), runtime.env)
    assert.equal(gone.status, 404)
    const after = await worker.fetch(new Request(`https://getcentrix.online/api/support/tickets/${ticketId}`, { headers: { 'cf-connecting-ip': '203.0.113.10', authorization: 'Bearer member-key' } }), runtime.env)
    const afterBody = await after.json() as { attachments: Array<{ id: string; status: string }> }
    assert.ok(afterBody.attachments.some(item => item.id === attachmentId && item.status === 'purged'))
    void ownerHeaders
  } finally { runtime.close() }
})

test('coupon applies once, analytics aggregate, and scheduled drop blocks early orders', async () => {
  const runtime = setupDiscord()
  try {
    seedRewardFixture(runtime)
    const now = Date.now()
    runtime.database.prepare("INSERT INTO stores (id,owner_id,slug,name,logo,currency,status,bank_info,stripe_secret_enc,stripe_webhook_secret_enc,paypal_client_id,paypal_secret_enc,paypal_webhook_id,slipok_key_enc,created_at) VALUES ('store1','owner1','smokeshop','Smoke Shop','','THB','active','Test Bank 1234','','','','','','',?)").run(now)
    runtime.database.prepare("INSERT INTO store_products (id,store_id,project_id,type,title,description,price_minor,currency,image,fields_json,tier,duration_hours,active,sold_count,created_at) VALUES ('prod1','store1','proj1','license','Smoke License','',1000,'THB','','[]','free',24,1,0,?)").run(now)
    const ownerHeaders = { 'cf-connecting-ip': '203.0.113.9', authorization: 'Bearer owner-key', 'content-type': 'application/json' }
    const paySettings = await worker.fetch(new Request('https://getcentrix.online/api/store/payment-settings', { method: 'POST', headers: ownerHeaders, body: JSON.stringify({ slipokKey: 'dummy-slipok-key' }) }), runtime.env)
    assert.equal(paySettings.status, 200)
    const coupon = await worker.fetch(new Request('https://getcentrix.online/api/store/coupons', { method: 'POST', headers: ownerHeaders, body: JSON.stringify({ code: 'save20', percentOff: 20, fixedOffMinor: 0, maxUses: 1, minSpendMinor: 0, expiresAt: null }) }), runtime.env)
    assert.equal(coupon.status, 200)
    const preview = await worker.fetch(new Request('https://getcentrix.online/api/store/smokeshop/coupon-preview', { method: 'POST', headers: { 'cf-connecting-ip': '203.0.113.9', 'content-type': 'application/json' }, body: JSON.stringify({ productId: 'prod1', quantity: 2, couponCode: 'SAVE20' }) }), runtime.env)
    assert.equal(preview.status, 200)
    const previewBody = await preview.json() as { discountMinor: number; amountMinor: number }
    assert.equal(previewBody.discountMinor, 400)
    assert.equal(previewBody.amountMinor, 1600)
    const order = await worker.fetch(new Request('https://getcentrix.online/api/store/smokeshop/orders', { method: 'POST', headers: { 'cf-connecting-ip': '203.0.113.9', 'content-type': 'application/json' }, body: JSON.stringify({ productId: 'prod1', quantity: 1, form: {}, method: 'slip', couponCode: 'SAVE20' }) }), runtime.env)
    assert.equal(order.status, 200)
    const second = await worker.fetch(new Request('https://getcentrix.online/api/store/smokeshop/orders', { method: 'POST', headers: { 'cf-connecting-ip': '203.0.113.10', 'content-type': 'application/json' }, body: JSON.stringify({ productId: 'prod1', quantity: 1, form: {}, method: 'slip', couponCode: 'SAVE20' }) }), runtime.env)
    assert.equal(second.status, 400)
    const analytics = await worker.fetch(new Request('https://getcentrix.online/api/store/analytics?days=7', { headers: ownerHeaders }), runtime.env)
    assert.equal(analytics.status, 200)
    const analyticsBody = await analytics.json() as { totals: { orders: number }; byProduct: Array<{ title: string; orders: number }> }
    assert.equal(analyticsBody.totals.orders, 1)
    assert.equal(analyticsBody.byProduct[0]?.title, 'Smoke License')
    const scheduled = await worker.fetch(new Request('https://getcentrix.online/api/store/products', { method: 'POST', headers: ownerHeaders, body: JSON.stringify({ projectId: 'proj1', type: 'license', title: 'Future Drop', description: '', priceMinor: 0, image: '', fields: [], tier: 'free', durationHours: 24, dropStartAt: Date.now() + 3600000, dropEndAt: Date.now() + 7200000 }) }), runtime.env)
    assert.equal(scheduled.status, 200)
    const scheduledId = ((await scheduled.json()) as { id: string }).id
    const early = await worker.fetch(new Request('https://getcentrix.online/api/store/smokeshop/orders', { method: 'POST', headers: { 'cf-connecting-ip': '203.0.113.9', 'content-type': 'application/json' }, body: JSON.stringify({ productId: scheduledId, quantity: 1, form: {}, method: 'free' }) }), runtime.env)
    assert.equal(early.status, 409)
  } finally { runtime.close() }
})

test('seller can reply to and resolve store tickets from buyers', async () => {
  const runtime = setupDiscord()
  try {
    seedRewardFixture(runtime)
    const now = Date.now()
    runtime.database.prepare("INSERT INTO users (id,name,email,password_hash,discord_id,role,plan,api_key,created_at) VALUES ('seller1','Seller','seller@example.com',NULL,NULL,'member','Intermediate','seller-key',?)").run(now)
    runtime.database.prepare("INSERT INTO users (id,name,email,password_hash,discord_id,role,plan,api_key,created_at) VALUES ('buyer1','Buyer','buyer@example.com',NULL,NULL,'member','Starter','buyer-key',?)").run(now)
    runtime.database.prepare("INSERT INTO stores (id,owner_id,slug,name,logo,currency,status,created_at) VALUES ('store1','seller1','smokeshop','Smoke Shop','','THB','active',?)").run(now)
    const buyerHeaders = { 'cf-connecting-ip': '203.0.113.20', authorization: 'Bearer buyer-key', 'content-type': 'application/json' }
    const sellerHeaders = { 'cf-connecting-ip': '203.0.113.21', authorization: 'Bearer seller-key', 'content-type': 'application/json' }
    const created = await worker.fetch(new Request('https://getcentrix.online/api/support/tickets', { method: 'POST', headers: buyerHeaders, body: JSON.stringify({ subject: 'Problem with order abc12345', category: 'store', body: 'My key does not work', storeSlug: 'smokeshop', orderId: 'order-1' }) }), runtime.env)
    assert.equal(created.status, 200)
    const ticketId = ((await created.json()) as { ticketId: string }).ticketId
    const sellerList = await worker.fetch(new Request('https://getcentrix.online/api/support/tickets', { headers: sellerHeaders }), runtime.env)
    assert.equal(sellerList.status, 200)
    const sellerTickets = ((await sellerList.json()) as { tickets: Array<{ id: string }> }).tickets
    assert.ok(sellerTickets.some(item => item.id === ticketId))
    const outsiderList = await worker.fetch(new Request('https://getcentrix.online/api/support/tickets', { headers: { 'cf-connecting-ip': '203.0.113.22', authorization: 'Bearer owner-key' } }), runtime.env)
    assert.equal(outsiderList.status, 200)
    const reply = await worker.fetch(new Request(`https://getcentrix.online/api/support/tickets/${ticketId}/messages`, { method: 'POST', headers: sellerHeaders, body: JSON.stringify({ body: 'Sorry about that, please try the key again now.' }) }), runtime.env)
    assert.equal(reply.status, 200)
    const resolved = await worker.fetch(new Request(`https://getcentrix.online/api/support/tickets/${ticketId}/resolve`, { method: 'POST', headers: sellerHeaders, body: JSON.stringify({}) }), runtime.env)
    assert.equal(resolved.status, 200)
    const reopened = await worker.fetch(new Request(`https://getcentrix.online/api/support/tickets/${ticketId}/reopen`, { method: 'POST', headers: buyerHeaders, body: JSON.stringify({}) }), runtime.env)
    assert.equal(reopened.status, 200)
    const thread = await worker.fetch(new Request(`https://getcentrix.online/api/support/tickets/${ticketId}`, { headers: sellerHeaders }), runtime.env)
    const threadBody = await thread.json() as { messages: Array<{ author_role: string; body: string }> }
    assert.ok(threadBody.messages.some(item => item.author_role === 'seller' && item.body.includes('Sorry about that')))
  } finally { runtime.close() }
})

test('self session management lists revokes and revokes all web sessions', async () => {
  const runtime = setupDiscord()
  try {
    seedRewardFixture(runtime)
    const exchange = () => worker.fetch(new Request('https://getcentrix.online/api/auth/session', { method: 'POST', headers: { 'cf-connecting-ip': '203.0.113.9', 'content-type': 'application/json' }, body: JSON.stringify({ apiKey: 'owner-key' }) }), runtime.env)
    const first = await exchange()
    const firstCookie = (first.headers.get('set-cookie') ?? '').split(';')[0]
    const second = await exchange()
    const secondCookie = (second.headers.get('set-cookie') ?? '').split(';')[0]
    assert.ok(firstCookie && secondCookie && firstCookie !== secondCookie)
    const list = await worker.fetch(new Request('https://getcentrix.online/api/me/sessions', { headers: { cookie: secondCookie } }), runtime.env)
    assert.equal(list.status, 200)
    const sessions = ((await list.json()) as { sessions: Array<{ id: string; current: boolean }> }).sessions
    assert.equal(sessions.length, 2)
    assert.equal(sessions.filter(item => item.current).length, 1)
    const target = sessions.find(item => !item.current)!
    const revoke = await worker.fetch(new Request('https://getcentrix.online/api/me/sessions/revoke', { method: 'POST', headers: { cookie: secondCookie, 'x-lc-request': '1', 'content-type': 'application/json' }, body: JSON.stringify({ id: target.id }) }), runtime.env)
    assert.equal(revoke.status, 200)
    const dead = await worker.fetch(new Request('https://getcentrix.online/api/me', { headers: { cookie: firstCookie } }), runtime.env)
    assert.equal(dead.status, 401)
    const alive = await worker.fetch(new Request('https://getcentrix.online/api/me', { headers: { cookie: secondCookie } }), runtime.env)
    assert.equal(alive.status, 200)
    const all = await worker.fetch(new Request('https://getcentrix.online/api/me/sessions/revoke-all', { method: 'POST', headers: { cookie: secondCookie, 'x-lc-request': '1', 'content-type': 'application/json' }, body: JSON.stringify({}) }), runtime.env)
    assert.equal(all.status, 200)
    const afterAll = await worker.fetch(new Request('https://getcentrix.online/api/me', { headers: { cookie: secondCookie } }), runtime.env)
    assert.equal(afterAll.status, 401)
  } finally { runtime.close() }
})

test('seller can edit and duplicate store products', async () => {
  const runtime = setupDiscord()
  try {
    seedRewardFixture(runtime)
    const now = Date.now()
    runtime.database.prepare("INSERT INTO stores (id,owner_id,slug,name,logo,currency,status,created_at) VALUES ('store1','owner1','smokeshop','Smoke Shop','','THB','active',?)").run(now)
    runtime.database.prepare("INSERT INTO store_products (id,store_id,project_id,type,title,description,price_minor,currency,image,fields_json,tier,duration_hours,active,sold_count,created_at) VALUES ('prod1','store1','proj1','license','Old Title','Old',500,'THB','','[]','free',24,1,0,?)").run(now)
    const headers = { 'cf-connecting-ip': '203.0.113.9', authorization: 'Bearer owner-key', 'content-type': 'application/json' }
    const updated = await worker.fetch(new Request('https://getcentrix.online/api/store/products/update', { method: 'POST', headers, body: JSON.stringify({ id: 'prod1', title: 'New Title', priceMinor: 0, lowStockThreshold: 9 }) }), runtime.env)
    assert.equal(updated.status, 200)
    const row = runtime.database.prepare('SELECT title, price_minor, low_stock_threshold FROM store_products WHERE id=?').get('prod1') as { title: string; price_minor: number; low_stock_threshold: number }
    assert.equal(row.title, 'New Title')
    assert.equal(row.price_minor, 0)
    assert.equal(row.low_stock_threshold, 9)
    const invalid = await worker.fetch(new Request('https://getcentrix.online/api/store/products/update', { method: 'POST', headers, body: JSON.stringify({ id: 'prod1', priceMinor: -5 }) }), runtime.env)
    assert.equal(invalid.status, 400)
    const duplicated = await worker.fetch(new Request('https://getcentrix.online/api/store/products/duplicate', { method: 'POST', headers, body: JSON.stringify({ id: 'prod1' }) }), runtime.env)
    assert.equal(duplicated.status, 200)
    const copyId = ((await duplicated.json()) as { id: string }).id
    const copy = runtime.database.prepare('SELECT title, active, price_minor FROM store_products WHERE id=?').get(copyId) as { title: string; active: number; price_minor: number }
    assert.equal(copy.title, 'New Title (copy)')
    assert.equal(copy.active, 0)
    assert.equal(copy.price_minor, 0)
  } finally { runtime.close() }
})

test('refunding a delivered order freezes its license keys and records an audit entry', async () => {
  const runtime = setupDiscord()
  try {
    seedRewardFixture(runtime)
    const now = Date.now()
    runtime.database.prepare("INSERT INTO stores (id,owner_id,slug,name,logo,currency,status,bank_info,stripe_secret_enc,stripe_webhook_secret_enc,paypal_client_id,paypal_secret_enc,paypal_webhook_id,slipok_key_enc,created_at) VALUES ('store1','owner1','smokeshop','Smoke Shop','','THB','active','Test Bank 1234','','','','','','',?)").run(now)
    runtime.database.prepare("INSERT INTO store_products (id,store_id,project_id,type,title,description,price_minor,currency,image,fields_json,tier,duration_hours,active,sold_count,created_at) VALUES ('prod1','store1','proj1','license','Smoke License','',500,'THB','','[]','free',24,1,0,?)").run(now)
    runtime.database.prepare("INSERT INTO keys (id,project_id,value,status,tier,created_at,expires_at,note,hwid,last_reset_at,executions,plan) VALUES ('k1','proj1','REFUND-KEY-1','active','free',?,NULL,'Store order refundtest',NULL,NULL,0,'Free')").run(now)
    const deliveredEnc = await encryptForTest(JSON.stringify(['REFUND-KEY-1']), 'discord-test-encryption-key')
    runtime.database.prepare("INSERT INTO store_orders (id,store_id,product_id,quantity,form_json,amount_minor,currency,method,status,provider_order_id,provider_txn,slip_transref,delivered_enc,receipt_hash,expires_at,created_at,paid_at,delivered_at) VALUES ('refundtest','store1','prod1',1,'{}',500,'THB','slip','delivered','','','',?, 'hash',?,?,?,?)").bind(deliveredEnc, now + 1800000, now, now, now).run()
    const headers = { 'cf-connecting-ip': '203.0.113.9', authorization: 'Bearer owner-key', 'content-type': 'application/json' }
    const refund = await worker.fetch(new Request('https://getcentrix.online/api/store/orders/refund', { method: 'POST', headers, body: JSON.stringify({ id: 'refundtest', reason: 'Buyer reported the key never worked' }) }), runtime.env)
    assert.equal(refund.status, 200)
    assert.equal(((await refund.json()) as { frozenKeys: number }).frozenKeys, 1)
    const keyRow = runtime.database.prepare('SELECT frozen_until, frozen_at FROM keys WHERE id=?').get('k1') as { frozen_until: number; frozen_at: number }
    assert.ok(keyRow.frozen_until > Date.now())
    assert.ok(keyRow.frozen_at > 0)
    const orderRow = runtime.database.prepare('SELECT status, refund_reason FROM store_orders WHERE id=?').get('refundtest') as { status: string; refund_reason: string }
    assert.equal(orderRow.status, 'refunded')
    assert.ok(orderRow.refund_reason.includes('never worked'))
    const auditRow = runtime.database.prepare("SELECT action FROM owner_audit_log WHERE target_id=? AND action='store.order_refund'").get('refundtest') as { action: string } | undefined
    assert.ok(auditRow)
    const again = await worker.fetch(new Request('https://getcentrix.online/api/store/orders/refund', { method: 'POST', headers, body: JSON.stringify({ id: 'refundtest', reason: 'second try' }) }), runtime.env)
    assert.equal(again.status, 409)
  } finally { runtime.close() }
})
