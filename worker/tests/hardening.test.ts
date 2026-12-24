import test from 'node:test'
import assert from 'node:assert/strict'
import worker, { RateLimiter } from '../src/index'
import { hashToken, sha256hex, signData } from '../../src/lib/api-core'

type KeyRow = { id: string; project_id: string; value: string; status: string; created_at: number; expires_at: number | null; note: string; hwid: string | null; last_reset_at: number | null; executions: number; plan: string }

function makeEnv(keyRow: KeyRow | null) {
  const kv = new Map<string, string>()
  const db = {
    prepare(sql: string) {
      return {
        bind(...args: unknown[]) {
          const first = async () => {
            if (sql.includes('FROM keys WHERE value=?')) return keyRow && keyRow.value === args[0] ? keyRow : null
            if (sql.includes('FROM reward_sessions WHERE id=?')) return { id: 's1', project_id: 'p1', ip: '1.2.3.4', status: 'pending', hwid: null }
            if (sql.includes('FROM projects WHERE id=?')) return { id: 'p1', name: 'Test Project', checkpoints: '[]', key_ui_icon: '', key_ui_icon_updated_at: null }
            return null
          }
          return { first, all: async () => ({ results: [] }), run: async () => ({ success: true }) }
        },
        first: async () => null,
        all: async () => ({ results: [] }),
        run: async () => ({ success: true }),
      }
    },
    batch: async (statements: unknown[]) => statements,
  }
  return {
    DB: db as never,
    KV: {
      get: async (key: string) => kv.get(key) ?? null,
      put: async (key: string, value: string) => { kv.set(key, value) },
      delete: async (key: string) => { kv.delete(key) },
    } as never,
    OWNER_DISCORD_ID: 'owner',
    SIGNING_SECRET: 'test-secret-0123456789abcdef',
    INTEGRATION_ENCRYPTION_KEY: 'test-key-0123456789abcdef',
    ALLOWED_ORIGIN: 'https://getcentrix.online',
    REQUIRE_VERIFY: 'true',
  }
}

const unbound: KeyRow = { id: 'k', project_id: 'p1', value: 'lc_key_unbound', status: 'active', created_at: 0, expires_at: null, note: '', hwid: null, last_reset_at: null, executions: 0, plan: 'Starter' }

test('unbound key without HWID is rejected', async () => {
  const response = await worker.fetch(new Request('https://lua.example.com/api/key/verify?key=lc_key_unbound', { headers: { 'cf-connecting-ip': '1.2.3.4' } }), makeEnv(unbound))
  assert.match(await response.text(), /^DENIED\|/)
})

test('get key page is served by the worker with the session id', async () => {
  const redirect = await worker.fetch(new Request('https://lua.example.com/getkey/s1'), makeEnv(null))
  assert.equal(redirect.status, 302)
  assert.equal(redirect.headers.get('location'), '/get/s1')
  const response = await worker.fetch(new Request('https://lua.example.com/get/s1'), makeEnv(null))
  assert.equal(response.status, 200)
  const html = await response.text()
  assert.match(html, /Test Project/)
  assert.match(html, /"s1"/)
})

test('reward completion requires proof of work', async () => {
  const response = await worker.fetch(new Request('https://lua.example.com/api/reward/complete', { method: 'POST', headers: { 'cf-connecting-ip': '1.2.3.4', 'content-type': 'application/json' }, body: JSON.stringify({ token: 'x', index: 0 }) }), makeEnv(null))
  assert.equal(response.status, 403)
})

test('invalid reward target token is rejected', async () => {
  const response = await worker.fetch(new Request('https://lua.example.com/go/invalid-token', { headers: { 'cf-connecting-ip': '1.2.3.4' } }), makeEnv(null))
  assert.equal(response.status, 400)
})

test('durable object rate limiter allows up to the limit then blocks', async () => {
  const store = new Map<string, unknown>()
  const tx = {
    get: async (key: string) => store.get(key),
    put: async (key: string, value: unknown) => { store.set(key, value) },
  }
  const state = {
    storage: {
      get: tx.get,
      put: tx.put,
      transaction: async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx),
      setAlarm: async () => {},
      deleteAll: async () => { store.clear() },
    },
  }
  const limiter = new RateLimiter(state as never)
  const check = async () => {
    const response = await limiter.fetch(new Request('https://rate-limit/check', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ key: 'rate:login:1.2.3.4:0', limit: 2, windowSeconds: 60 }) }))
    const data = await response.json() as { allowed: boolean }
    return data.allowed
  }
  assert.equal(await check(), true)
  assert.equal(await check(), true)
  assert.equal(await check(), false)
  await limiter.alarm()
  assert.equal(store.size, 0)
})

test('weak signing secret is rejected at the edge', async () => {
  const env = { ...makeEnv(null), SIGNING_SECRET: 'short' }
  const response = await worker.fetch(new Request('https://lua.example.com/api/key/verify?key=x&hwid=y', { headers: { 'cf-connecting-ip': '1.2.3.4' } }), env as never)
  assert.equal(response.status, 500)
})

test('durable object limiter holds under concurrent checks', async () => {
  const store = new Map<string, unknown>()
  const tx = {
    get: async (key: string) => store.get(key),
    put: async (key: string, value: unknown) => { store.set(key, value) },
  }
  const state = { storage: { get: tx.get, put: tx.put, transaction: async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx), setAlarm: async () => {}, deleteAll: async () => { store.clear() } } }
  const limiter = new RateLimiter(state as never)
  const check = async () => {
    const response = await limiter.fetch(new Request('https://rate-limit/check', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ key: 'rate:race:1', limit: 3, windowSeconds: 60 }) }))
    const data = await response.json() as { allowed: boolean }
    return data.allowed
  }
  const results = await Promise.all(Array.from({ length: 10 }, check))
  assert.equal(results.filter(Boolean).length, 3)
})

test('payload token replayed from another IP is denied', async () => {
  const env = makeEnv(null)
  const signSecret = 'test-secret-0123456789abcdef'
  const session = `k|s1|0|nonce-1|1.2.3.4|hwid-1|`
  const signature = await signData(session, signSecret)
  const token = Buffer.from(`${session}|${signature}`).toString('base64url')
  const db = {
    prepare(sql: string) {
      return {
        bind(...args: unknown[]) {
          const first = async () => {
            if (sql.includes('FROM scripts WHERE id=?')) return { id: 's1', project_id: 'p1', enabled: 1, source: 'return 1' }
            if (sql.includes('FROM projects WHERE id=?')) return { id: 'p1', key_system_enabled: 1 }
            if (sql.includes('FROM keys WHERE id=?')) return { id: 'k', project_id: 'p1', status: 'active' }
            return null
          }
          return { first, all: async () => ({ results: [] }), run: async () => ({ success: true }) }
        },
      }
    },
    batch: async (statements: unknown[]) => statements,
  }
  const replayEnv = { ...env, DB: db as never, KV: { get: async () => token, put: async () => {}, delete: async () => {} } as never }
  const response = await worker.fetch(new Request(`https://lua.example.com/p/s1?token=${encodeURIComponent(token)}&hwid=hwid-1`, { headers: { 'cf-connecting-ip': '9.9.9.9' } }), replayEnv as never)
  assert.match(await response.text(), /don't have access/)
})

test('stateless payload token with session expiry is accepted without a KV session', async () => {
  const env = makeEnv(null)
  const session = `k|s1|0|1700000000000|1.2.3.4|hwid-1||${Date.now() + 600000}`
  const token = Buffer.from(`${session}|${await signData(session, 'test-secret-0123456789abcdef')}`).toString('base64url')
  const db = {
    prepare(sql: string) {
      return {
        bind(...args: unknown[]) {
          const first = async () => {
            if (sql.includes('FROM scripts WHERE id=?')) return { id: 's1', project_id: 'p1', enabled: 1, source: 'return 1' }
            if (sql.includes('FROM projects WHERE id=?')) return { id: 'p1', key_system_enabled: 1 }
            if (sql.includes('FROM keys WHERE id=?')) return { id: 'k', project_id: 'p1', status: 'active' }
            return null
          }
          return { first, all: async () => ({ results: [] }), run: async () => ({ success: true }) }
        },
      }
    },
    batch: async (statements: unknown[]) => statements,
  }
  const response = await worker.fetch(new Request(`https://lua.example.com/p/s1?token=${encodeURIComponent(token)}&hwid=hwid-1`, { headers: { 'cf-connecting-ip': '1.2.3.4' } }), { ...env, DB: db as never } as never)
  const body = await response.text()
  assert.match(body, /return 1/)
})

test('stateless proof-of-work challenge submits without KV storage', async () => {
  const env = makeEnv(null)
  const seed = 'pow_testseed'
  const payload = `${seed}|${Date.now() + 120000}|4|1.2.3.4`
  const id = `${payload}.${await signData(payload, 'test-secret-0123456789abcdef')}`
  let nonce = ''
  for (let i = 0; i < 2000000 && !nonce; i++) {
    if ((await sha256hex(`${seed}|${i}|1.2.3.4`)).startsWith('0000')) nonce = String(i)
  }
  assert.ok(nonce)
  const response = await worker.fetch(new Request('https://lua.example.com/api/verify/submit', { method: 'POST', headers: { 'cf-connecting-ip': '1.2.3.4', 'content-type': 'application/json' }, body: JSON.stringify({ id, nonce }) }), env as never)
  assert.equal(response.status, 200)
  const data = await response.json() as { token: string }
  assert.match(data.token, /^verify\|pow_testseed\|/)
  const tampered = await worker.fetch(new Request('https://lua.example.com/api/verify/submit', { method: 'POST', headers: { 'cf-connecting-ip': '1.2.3.4', 'content-type': 'application/json' }, body: JSON.stringify({ id: `${payload}.deadbeef`, nonce }) }), env as never)
  assert.equal(tampered.status, 400)
})

test('key check accepts a POST body and mints a deterministic stateless token', async () => {
  const env = makeEnv(unbound)
  const response = await worker.fetch(new Request('https://lua.example.com/api/key/check', { method: 'POST', headers: { 'cf-connecting-ip': '1.2.3.4', 'content-type': 'application/json' }, body: JSON.stringify({ key: 'lc_key_unbound', hwid: 'dev-1' }) }), env as never)
  assert.equal(response.status, 200)
  const data = await response.json() as { status: string; token: string }
  assert.equal(data.status, 'ACTIVE')
  const fields = Buffer.from(data.token, 'base64url').toString('utf8').split('|')
  assert.equal(fields.length, 9)
  assert.ok(Number(fields[7]) > Date.now())
  assert.equal(await env.KV.get('session:k::1.2.3.4'), null)
})

test('reward start auto-generates the verification target when no targetLink is configured', async () => {
  const inserted: unknown[][] = []
  let checkpointsJson = JSON.stringify([{ label: 'Step 1', providers: ['Linkvertise'], adLinks: { Linkvertise: 'https://linkvertise.example/x' } }])
  const userRow = { id: 'u1', name: 'Owner', email: '', discord_id: '', role: 'owner', plan: 'Advance', api_key: 'lc_test_key', avatar: '', password_hash: '' }
  const db = {
    prepare(sql: string) {
      const makeStmt = (args: unknown[]) => ({
        __sql: sql,
        __args: args,
        first: async () => {
          if (sql.includes('FROM users WHERE api_key=?')) return userRow
          if (sql.includes('FROM projects WHERE id=? AND owner_id=?')) return { id: 'p1', checkpoints: checkpointsJson, lootlabs_tier: 1, lootlabs_tasks: 3 }
          if (sql.includes('FROM reward_session_steps WHERE session_id=? ORDER BY step_index')) return { ad_link: 'https://linkvertise.example/x' }
          return null
        },
        all: async () => ({ results: [] }),
        run: async () => ({ success: true }),
      })
      return { bind: (...args: unknown[]) => makeStmt(args), first: async () => null, all: async () => ({ results: [] }), run: async () => ({ success: true }) }
    },
    batch: async (statements: Array<{ __args: unknown[] }>) => { for (const stmt of statements) inserted.push(stmt.__args); return statements },
  }
  const env = {
    DB: db as never,
    KV: { get: async () => null, put: async () => {}, delete: async () => {} } as never,
    OWNER_DISCORD_ID: 'owner',
    SIGNING_SECRET: 'test-secret-0123456789abcdef',
    INTEGRATION_ENCRYPTION_KEY: 'test-key-0123456789abcdef',
    ALLOWED_ORIGIN: 'https://getcentrix.online',
    REQUIRE_VERIFY: 'true',
  }
  const start = () => worker.fetch(new Request('https://lua.example.com/api/reward/start', {
    method: 'POST',
    headers: { authorization: 'Bearer lc_test_key', 'cf-connecting-ip': '1.2.3.4', 'content-type': 'application/json' },
    body: JSON.stringify({ projectId: 'p1', provider: 'Linkvertise' }),
  }), env as never)
  const first = await start()
  assert.equal(first.status, 200, await first.clone().text())
  const stepInsert = inserted.find(args => args[2] === 0)
  assert.ok(stepInsert, 'expected a step insert')
  assert.equal(stepInsert[6], `https://lua.example.com/go/${hashToken('p1|0')}`)
  inserted.length = 0
  checkpointsJson = JSON.stringify([{ label: 'Step 1', providers: ['Linkvertise'], adLinks: { Linkvertise: 'https://linkvertise.example/x' }, targetLink: 'https://example.com/custom-target' }])
  const second = await start()
  assert.equal(second.status, 200, await second.clone().text())
  const overrideInsert = inserted.find(args => args[2] === 0)
  assert.ok(overrideInsert, 'expected a step insert for override case')
  assert.equal(overrideInsert[6], 'https://example.com/custom-target')
})

test('owner update posts are published publicly and deletable, members cannot publish', async () => {
  const kv = new Map<string, string>()
  const ownerRow = { id: 'o1', name: 'Owner', email: '', discord_id: '849513829527453746', role: 'owner', plan: 'Advance', api_key: 'lc_owner_key', avatar: '', password_hash: '' }
  const memberRow = { id: 'm1', name: 'Member', email: '', discord_id: '', role: 'member', plan: 'Starter', api_key: 'lc_member_key', avatar: '', password_hash: '' }
  const db = {
    prepare(sql: string) {
      const makeStmt = (args: unknown[]) => ({
        first: async () => {
          if (sql.includes('FROM users WHERE api_key=?')) return args[0] === 'lc_owner_key' ? ownerRow : args[0] === 'lc_member_key' ? memberRow : null
          return null
        },
        all: async () => ({ results: [] }),
        run: async () => ({ success: true }),
      })
      return { bind: (...args: unknown[]) => makeStmt(args), first: async () => null, all: async () => ({ results: [] }), run: async () => ({ success: true }) }
    },
    batch: async (statements: unknown[]) => statements,
  }
  const env = {
    DB: db as never,
    KV: { get: async (key: string) => kv.get(key) ?? null, put: async (key: string, value: string) => { kv.set(key, value) }, delete: async (key: string) => { kv.delete(key) } } as never,
    OWNER_DISCORD_ID: '849513829527453746',
    SIGNING_SECRET: 'test-secret-0123456789abcdef',
    INTEGRATION_ENCRYPTION_KEY: 'test-key-0123456789abcdef',
    ALLOWED_ORIGIN: 'https://getcentrix.online',
    REQUIRE_VERIFY: 'true',
  }
  const call = (path: string, key?: string, body?: unknown) => worker.fetch(new Request(`https://lua.example.com${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { ...(key ? { authorization: `Bearer ${key}` } : {}), 'cf-connecting-ip': '1.2.3.4', ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  }), env as never)
  const memberPost = await call('/api/owner/updates', 'lc_member_key', { title: 'Nope', body: '[+] Added', image: '' })
  assert.equal(memberPost.status, 403)
  const published = await call('/api/owner/updates', 'lc_owner_key', { title: 'Release', body: '[+] Added thing\n[-] Removed other\n[/] Improved speed', image: '' })
  assert.equal(published.status, 200, await published.clone().text())
  const publishedJson = await published.json() as { update: { id: string; title: string } }
  assert.equal(publishedJson.update.title, 'Release')
  const listed = await call('/api/updates')
  assert.equal(listed.status, 200)
  const listedJson = await listed.json() as { updates: Array<{ id: string; body: string }> }
  assert.equal(listedJson.updates.length, 1)
  assert.match(listedJson.updates[0]!.body, /\[\+\] Added thing/)
  const missing = await call('/api/owner/updates/delete', 'lc_owner_key', { id: 'nope' })
  assert.equal(missing.status, 404)
  const removed = await call('/api/owner/updates/delete', 'lc_owner_key', { id: publishedJson.update.id })
  assert.equal(removed.status, 200)
  const after = await (await call('/api/updates')).json() as { updates: unknown[] }
  assert.equal(after.updates.length, 0)
})

test('manual purchase requests flow: submit, duplicate blocked, owner approves with expiry', async () => {
  const kv = new Map<string, string>()
  const users = [
    { id: 'o1', name: 'Owner', email: '', discord_id: '849513829527453746', role: 'owner', plan: 'Advance', api_key: 'lc_owner_key', avatar: '', password_hash: '', plan_expires_at: null as number | null },
    { id: 'm1', name: 'Member', email: 'm@x.com', discord_id: '', role: 'member', plan: 'Free', api_key: 'lc_member_key', avatar: '', password_hash: '', plan_expires_at: null as number | null },
  ]
  type PurchaseRow = { id: string; user_id: string; plan: string; months: number; payment_ref: string; discord_id: string; status: string; created_at: number; decided_at: number | null }
  const purchases: PurchaseRow[] = []
  const db = {
    prepare(sql: string) {
      const runQuery = (args: unknown[]) => {
        if (sql.includes('FROM users WHERE api_key=?')) return users.find(u => u.api_key === args[0]) ?? null
        if (sql.includes("FROM purchase_requests WHERE user_id=? AND status='pending'")) return purchases.find(p => p.user_id === args[0] && p.status === 'pending') ?? null
        if (sql.includes('SELECT * FROM purchase_requests WHERE user_id=?')) return purchases.filter(p => p.user_id === args[0])
        if (sql.includes('SELECT pr.*')) return purchases.map(p => { const joined = users.find(u => u.id === p.user_id); return { ...p, user_name: joined?.name ?? null, user_email: joined?.email ?? null, user_discord_id: joined?.discord_id ?? null, current_plan: joined?.plan ?? null } })
        if (sql.includes('SELECT * FROM purchase_requests WHERE id=?')) return purchases.find(p => p.id === args[0]) ?? null
        if (sql.includes('SELECT plan, plan_expires_at FROM users WHERE id=?')) return users.find(u => u.id === args[0]) ?? null
        return null
      }
      const mutate = (args: unknown[]) => {
        if (sql.startsWith('INSERT INTO purchase_requests')) {
          purchases.push({ id: String(args[0]), user_id: String(args[1]), plan: String(args[2]), months: Number(args[3]), payment_ref: String(args[4]), discord_id: String(args[5]), status: String(args[6]), created_at: Number(args[7]), decided_at: null })
        } else if (sql.startsWith('UPDATE users SET plan=?, plan_expires_at=?')) {
          const target = users.find(u => u.id === args[2])
          if (target) { target.plan = String(args[0]); target.plan_expires_at = args[1] as number }
        } else if (sql.startsWith("UPDATE purchase_requests SET status='approved'")) {
          const row = purchases.find(p => p.id === args[1])
          if (row) { row.status = 'approved'; row.decided_at = Number(args[0]) }
        } else if (sql.startsWith("UPDATE purchase_requests SET status='rejected'")) {
          const row = purchases.find(p => p.id === args[1])
          if (row) { row.status = 'rejected'; row.decided_at = Number(args[0]) }
        }
        return { success: true }
      }
      const makeStmt = (args: unknown[]) => ({
        first: async () => { const result = runQuery(args); return Array.isArray(result) ? result[0] ?? null : result },
        all: async () => { const result = runQuery(args); return { results: Array.isArray(result) ? result : result ? [result] : [] } },
        run: async () => mutate(args),
      })
      const unbound = makeStmt([])
      return { bind: (...args: unknown[]) => makeStmt(args), first: unbound.first, all: unbound.all, run: unbound.run }
    },
    batch: async (statements: unknown[]) => statements,
  }
  const env = {
    DB: db as never,
    KV: { get: async (key: string) => kv.get(key) ?? null, put: async (key: string, value: string) => { kv.set(key, value) }, delete: async (key: string) => { kv.delete(key) } } as never,
    OWNER_DISCORD_ID: '849513829527453746',
    SIGNING_SECRET: 'test-secret-0123456789abcdef',
    INTEGRATION_ENCRYPTION_KEY: 'test-key-0123456789abcdef',
    ALLOWED_ORIGIN: 'https://getcentrix.online',
    REQUIRE_VERIFY: 'true',
  }
  const call = (path: string, key: string, body?: unknown) => worker.fetch(new Request(`https://lua.example.com${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { authorization: `Bearer ${key}`, 'cf-connecting-ip': '1.2.3.4', ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  }), env as never)
  const created = await call('/api/purchase-request', 'lc_member_key', { plan: 'Starter', months: 3, paymentRef: 'txn-123', discordId: 'buyer#1' })
  assert.equal(created.status, 200, await created.clone().text())
  const createdJson = await created.json() as { id: string }
  assert.ok(createdJson.id)
  const duplicate = await call('/api/purchase-request', 'lc_member_key', { plan: 'Advance', months: 1, paymentRef: 'txn-2', discordId: '' })
  assert.equal(duplicate.status, 409)
  const freePlan = await call('/api/purchase-request', 'lc_member_key', { plan: 'Free', months: 1, paymentRef: 'x', discordId: '' })
  assert.equal(freePlan.status, 400)
  const memberDecide = await call('/api/owner/purchase-requests/decide', 'lc_member_key', { id: createdJson.id, decision: 'approve' })
  assert.equal(memberDecide.status, 403)
  const list = await call('/api/owner/purchase-requests', 'lc_owner_key')
  assert.equal(list.status, 200)
  const listJson = await list.json() as { requests: Array<{ id: string; user_name: string; status: string }> }
  assert.equal(listJson.requests.length, 1)
  assert.equal(listJson.requests[0]!.user_name, 'Member')
  const before = Date.now()
  const approved = await call('/api/owner/purchase-requests/decide', 'lc_owner_key', { id: createdJson.id, decision: 'approve', months: 1 })
  assert.equal(approved.status, 200, await approved.clone().text())
  const member = users.find(u => u.id === 'm1')!
  assert.equal(member.plan, 'Starter')
  assert.ok(member.plan_expires_at !== null && member.plan_expires_at > before && member.plan_expires_at < before + 40 * 86400000)
  const again = await call('/api/owner/purchase-requests/decide', 'lc_owner_key', { id: createdJson.id, decision: 'reject' })
  assert.equal(again.status, 409)
  const mine = await (await call('/api/purchase-requests', 'lc_member_key')).json() as { requests: PurchaseRow[] }
  assert.equal(mine.requests[0]!.status, 'approved')
})

test('script bug reports are authenticated by key+HWID, deduped, and owner-managed', async () => {
  const kv = new Map<string, string>()
  const users = [
    { id: 'o1', name: 'Owner', email: '', discord_id: '849513829527453746', role: 'owner', plan: 'Advance', api_key: 'lc_owner_key', avatar: '', password_hash: '', plan_expires_at: null as number | null },
    { id: 'm1', name: 'Member', email: '', discord_id: '', role: 'member', plan: 'Free', api_key: 'lc_member_key', avatar: '', password_hash: '', plan_expires_at: null as number | null },
  ]
  const keyRow = { id: 'k1', project_id: 'p1', value: 'lc_key_abc', status: 'active', tier: 'Starter', created_at: 1, expires_at: null, note: '', hwid: 'device-1', last_reset_at: null, executions: 0, plan: 'Starter' }
  const scriptRow = { id: 's1', project_id: 'p1', name: 'Main.lua' }
  const projectRow = { id: 'p1', owner_id: 'o1' }
  type BugRow = { id: string; project_id: string; script_id: string; owner_id: string; username: string; place_id: number; executor: string; title: string; message: string; traceback: string; line_info: string; msg_hash: string; count: number; status: string; created_at: number; last_seen_at: number }
  const bugs: BugRow[] = []
  const db = {
    prepare(sql: string) {
      const runQuery = (args: unknown[]) => {
        if (sql.includes('FROM users WHERE api_key=?')) return users.find(u => u.api_key === args[0]) ?? null
        if (sql.includes('FROM keys WHERE value=?')) return args[0] === keyRow.value ? keyRow : null
        if (sql.includes('FROM scripts WHERE id=?')) return args[0] === scriptRow.id ? scriptRow : null
        if (sql.includes('SELECT id, owner_id FROM projects WHERE id=?')) return args[0] === projectRow.id ? projectRow : null
        if (sql.includes('FROM bug_reports WHERE msg_hash=?')) { const found = bugs.find(b => b.msg_hash === args[0] && b.last_seen_at > Number(args[1])); return found ? { ...found } : null }
        if (sql.includes('FROM bug_reports br')) return args.length === 0 ? bugs : bugs.filter(b => b.owner_id === args[0])
        if (sql.includes('SELECT id, owner_id FROM bug_reports WHERE id=?')) return bugs.find(b => b.id === args[0]) ?? null
        return null
      }
      const mutate = (args: unknown[]) => {
        if (sql.startsWith('INSERT INTO bug_reports')) {
          bugs.push({ id: String(args[0]), project_id: String(args[1]), script_id: String(args[2]), owner_id: String(args[3]), username: String(args[4]), place_id: Number(args[5]), executor: String(args[6]), title: String(args[7]), message: String(args[8]), traceback: String(args[9]), line_info: String(args[10]), msg_hash: String(args[11]), count: Number(args[12]), status: String(args[13]), created_at: Number(args[14]), last_seen_at: Number(args[15]) })
        } else if (sql.startsWith('UPDATE bug_reports SET count=count+1')) {
          const row = bugs.find(b => b.id === args[1])
          if (row) { row.count += 1; row.last_seen_at = Number(args[0]) }
        } else if (sql.startsWith('UPDATE bug_reports SET status=?')) {
          const row = bugs.find(b => b.id === args[1])
          if (row) row.status = String(args[0])
        } else if (sql.startsWith('DELETE FROM bug_reports')) {
          const index = bugs.findIndex(b => b.id === args[0])
          if (index >= 0) bugs.splice(index, 1)
        }
        return { success: true }
      }
      const makeStmt = (args: unknown[]) => ({
        first: async () => { const result = runQuery(args); return Array.isArray(result) ? result[0] ?? null : result },
        all: async () => { const result = runQuery(args); return { results: Array.isArray(result) ? result : result ? [result] : [] } },
        run: async () => mutate(args),
      })
      const unbound = makeStmt([])
      return { bind: (...args: unknown[]) => makeStmt(args), first: unbound.first, all: unbound.all, run: unbound.run }
    },
    batch: async (statements: unknown[]) => statements,
  }
  const env = {
    DB: db as never,
    KV: { get: async (key: string) => kv.get(key) ?? null, put: async (key: string, value: string) => { kv.set(key, value) }, delete: async (key: string) => { kv.delete(key) } } as never,
    OWNER_DISCORD_ID: '849513829527453746',
    SIGNING_SECRET: 'test-secret-0123456789abcdef',
    INTEGRATION_ENCRYPTION_KEY: 'test-key-0123456789abcdef',
    ALLOWED_ORIGIN: 'https://getcentrix.online',
    REQUIRE_VERIFY: 'true',
  }
  const report = (body: Record<string, unknown>) => worker.fetch(new Request('https://lua.example.com/api/script/report', {
    method: 'POST',
    headers: { 'cf-connecting-ip': '1.2.3.4', 'content-type': 'application/json' },
    body: JSON.stringify(body),
  }), env as never)
  const authed = (path: string, key: string, body?: unknown) => worker.fetch(new Request(`https://lua.example.com${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { authorization: `Bearer ${key}`, 'cf-connecting-ip': '1.2.3.4', ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  }), env as never)
  const payload = { key: 'lc_key_abc', scriptid: 's1', hwid: 'device-1', token: 'tok', username: 'Builderman', placeId: 2753915549, executor: 'Synapse X', title: 'Runtime error', message: 'Main.lua:42: attempt to index nil', traceback: 'stack', lineInfo: 's1:42' }
  const first = await report(payload)
  assert.equal(first.status, 200, await first.clone().text())
  const firstJson = await first.json() as { id: string; count: number }
  assert.equal(firstJson.count, 1)
  const second = await report({ ...payload, username: 'OtherUser' })
  const secondJson = await second.json() as { id: string; count: number; deduplicated?: boolean }
  assert.equal(secondJson.id, firstJson.id)
  assert.equal(secondJson.count, 2)
  assert.equal(secondJson.deduplicated, true)
  assert.equal(bugs.length, 1)
  const wrongDevice = await report({ ...payload, hwid: 'device-2', message: 'different error' })
  assert.equal(wrongDevice.status, 403)
  const wrongScript = await report({ ...payload, scriptid: 'nope' })
  assert.equal(wrongScript.status, 404)
  const memberList = await (await authed('/api/bug-reports', 'lc_member_key')).json() as { reports: unknown[] }
  assert.equal(memberList.reports.length, 0)
  const ownerList = await (await authed('/api/bug-reports', 'lc_owner_key')).json() as { reports: Array<{ username: string; place_id: number; executor: string; count: number }> }
  assert.equal(ownerList.reports.length, 1)
  assert.equal(ownerList.reports[0]!.username, 'Builderman')
  assert.equal(ownerList.reports[0]!.place_id, 2753915549)
  assert.equal(ownerList.reports[0]!.executor, 'Synapse X')
  assert.equal(ownerList.reports[0]!.count, 2)
  const resolved = await authed('/api/bug-reports/status', 'lc_owner_key', { id: firstJson.id, status: 'resolved' })
  assert.equal(resolved.status, 200)
  assert.equal(bugs[0]!.status, 'resolved')
  const removed = await authed('/api/bug-reports/delete', 'lc_owner_key', { id: firstJson.id })
  assert.equal(removed.status, 200)
  assert.equal(bugs.length, 0)
})

test('HWID reset endpoint enforces project ownership and cooldown, site owner bypasses', async () => {
  const kv = new Map<string, string>()
  const users = [
    { id: 'o1', name: 'Owner', email: '', discord_id: '849513829527453746', role: 'owner', plan: 'Advance', api_key: 'lc_owner_key', avatar: '', password_hash: '', plan_expires_at: null as number | null },
    { id: 'm1', name: 'Creator', email: '', discord_id: '', role: 'member', plan: 'Starter', api_key: 'lc_creator_key', avatar: '', password_hash: '', plan_expires_at: null as number | null },
    { id: 'x1', name: 'Stranger', email: '', discord_id: '', role: 'member', plan: 'Free', api_key: 'lc_stranger_key', avatar: '', password_hash: '', plan_expires_at: null as number | null },
  ]
  const keyRow: Record<string, unknown> = { id: 'k1', project_id: 'p1', value: 'lc_key_abc', status: 'active', tier: 'free', created_at: 1, expires_at: null, note: '', hwid: 'device-1', last_reset_at: Date.now() - 1000, executions: 3, plan: 'Starter' }
  const projectRow = { id: 'p1', owner_id: 'm1', hwid_cooldown: 24 }
  const db = {
    prepare(sql: string) {
      const makeStmt = (args: unknown[]) => ({
        first: async () => {
          if (sql.includes('FROM users WHERE api_key=?')) return users.find(u => u.api_key === args[0]) ?? null
          if (sql.includes('FROM keys WHERE value=?')) return args[0] === keyRow.value ? { ...keyRow } : null
          if (sql.includes('FROM projects WHERE id=?')) return args[0] === projectRow.id ? { ...projectRow } : null
          return null
        },
        all: async () => ({ results: [] }),
        run: async () => {
          if (sql.startsWith('UPDATE keys SET hwid=NULL')) { keyRow.hwid = null; keyRow.last_reset_at = args[0] }
          return { success: true }
        },
      })
      const unbound = makeStmt([])
      return { bind: (...args: unknown[]) => makeStmt(args), first: unbound.first, all: unbound.all, run: unbound.run }
    },
    batch: async (statements: unknown[]) => statements,
  }
  const env = {
    DB: db as never,
    KV: { get: async (key: string) => kv.get(key) ?? null, put: async (key: string, value: string) => { kv.set(key, value) }, delete: async (key: string) => { kv.delete(key) } } as never,
    OWNER_DISCORD_ID: '849513829527453746',
    SIGNING_SECRET: 'test-secret-0123456789abcdef',
    INTEGRATION_ENCRYPTION_KEY: 'test-key-0123456789abcdef',
    ALLOWED_ORIGIN: 'https://getcentrix.online',
    REQUIRE_VERIFY: 'true',
  }
  const reset = (apiKey: string) => worker.fetch(new Request('https://lua.example.com/api/key/reset-hwid', {
    method: 'POST',
    headers: { authorization: `Bearer ${apiKey}`, 'cf-connecting-ip': '1.2.3.4', 'content-type': 'application/json' },
    body: JSON.stringify({ key: 'lc_key_abc' }),
  }), env as never)
  const stranger = await reset('lc_stranger_key')
  assert.equal(stranger.status, 403)
  const cooldown = await reset('lc_creator_key')
  assert.equal(cooldown.status, 429)
  assert.equal(keyRow.hwid, 'device-1')
  const ownerReset = await reset('lc_owner_key')
  assert.equal(ownerReset.status, 200, await ownerReset.clone().text())
  assert.equal(keyRow.hwid, null)
  const again = await reset('lc_creator_key')
  assert.equal(again.status, 200)
  const againJson = await again.json() as { alreadyUnbound?: boolean }
  assert.equal(againJson.alreadyUnbound, true)
})

test('storefront order uses server price and Stripe webhook fulfills exactly once', async () => {
  const kv = new Map<string, string>()
  const users = [
    { id: 'o1', name: 'Owner', email: '', discord_id: '849513829527453746', role: 'owner', plan: 'Advance', api_key: 'lc_owner_key', avatar: '', password_hash: '', plan_expires_at: null as number | null },
    { id: 'm1', name: 'Creator', email: '', discord_id: '', role: 'member', plan: 'Intermediate', api_key: 'lc_creator_key', avatar: '', password_hash: '', plan_expires_at: null as number | null },
    { id: 'x1', name: 'Freebie', email: '', discord_id: '', role: 'member', plan: 'Free', api_key: 'lc_free_key', avatar: '', password_hash: '', plan_expires_at: null as number | null },
  ]
  type StoreRow = Record<string, unknown> & { id: string; owner_id: string; slug: string; status: string }
  const stores: StoreRow[] = []
  type ProductRow = Record<string, unknown> & { id: string; store_id: string; active: number }
  const products: ProductRow[] = []
  type OrderRow = Record<string, unknown> & { id: string; status: string; amount_minor: number }
  const orders: OrderRow[] = []
  const insertedKeys: Array<Record<string, unknown>> = []
  const projects = [{ id: 'p1', owner_id: 'm1', place_ids: '' }]
  const db = {
    prepare(sql: string) {
      const findStore = (args: unknown[]) => sql.includes('WHERE owner_id=?') ? stores.find(s => s.owner_id === args[0]) ?? null : stores.find(s => s.slug === args[0]) ?? null
      const runQuery = (args: unknown[]) => {
        if (sql.includes('FROM users WHERE api_key=?')) return users.find(u => u.api_key === args[0]) ?? null
        if (sql.includes('FROM stores WHERE owner_id=?') || sql.includes('FROM stores WHERE slug=?')) return findStore(args)
        if (sql.includes('FROM store_products WHERE id=?')) return products.find(p => p.id === args[0] && (args.length < 2 || p.store_id === args[1])) ?? null
        if (sql.includes('FROM store_products WHERE store_id=?')) return products.filter(p => p.store_id === args[0])
        if (sql.includes('FROM projects WHERE id=?')) return projects.find(p => p.id === args[0]) ?? null
        if (sql.includes('FROM store_orders WHERE id=?')) { const row = orders.find(o => o.id === args[0]); return row ? { ...row } : null }
        if (sql.includes('COUNT(*) AS c FROM store_stock')) return { c: 0 }
        return null
      }
      const mutate = (args: unknown[]) => {
        if (sql.startsWith('INSERT INTO stores')) {
          stores.push({ id: String(args[0]), owner_id: String(args[1]), slug: String(args[2]), name: String(args[3]), logo: String(args[4]), currency: String(args[5]), status: String(args[6]), bank_info: '', stripe_secret_enc: '', stripe_webhook_secret_enc: '', paypal_client_id: '', paypal_secret_enc: '', paypal_webhook_id: '', slipok_key_enc: '', created_at: Number(args[7]) })
        } else if (sql.startsWith('UPDATE stores SET')) {
          const columns = sql.slice('UPDATE stores SET '.length, sql.indexOf('WHERE')).split(',').map(part => part.split('=')[0]!.trim())
          const row = stores.find(s => s.id === args[args.length - 1])
          if (row) columns.forEach((column, index) => { row[column] = args[index] })
        } else if (sql.startsWith('INSERT INTO store_products')) {
          products.push({ id: String(args[0]), store_id: String(args[1]), project_id: String(args[2]), type: String(args[3]), title: String(args[4]), description: String(args[5]), price_minor: Number(args[6]), currency: String(args[7]), image: String(args[8]), fields_json: String(args[9]), tier: String(args[10]), duration_hours: args[11], active: Number(args[12]), sold_count: Number(args[13]), created_at: Number(args[14]) })
        } else if (sql.startsWith('INSERT INTO store_orders')) {
          orders.push({ id: String(args[0]), store_id: String(args[1]), product_id: String(args[2]), quantity: Number(args[3]), form_json: String(args[4]), amount_minor: Number(args[5]), discount_minor: Number(args[6] ?? 0), currency: String(args[7]), method: String(args[8]), status: String(args[9]), provider_order_id: String(args[10]), provider_txn: String(args[11]), slip_transref: String(args[12]), delivered_enc: String(args[13]), receipt_hash: String(args[14]), expires_at: Number(args[15]), created_at: Number(args[16]), paid_at: args[17], delivered_at: args[18] })
        } else if (sql.startsWith('UPDATE store_orders SET provider_order_id=?')) {
          const row = orders.find(o => o.id === args[1])
          if (row) row.provider_order_id = String(args[0])
        } else if (sql.startsWith("UPDATE store_orders SET status='paid'")) {
          const row = orders.find(o => o.id === args[args.length - 1])
          if (row && (row.status === 'pending' || row.status === 'review')) { row.status = 'paid'; row.paid_at = Number(args[args.length - 2]) }
        } else if (sql.startsWith("UPDATE store_orders SET status='delivered'")) {
          const row = orders.find(o => o.id === args[args.length - 1])
          if (row && (row.status === 'pending' || row.status === 'review' || row.status === 'paid')) { row.status = 'delivered'; row.delivered_enc = String(args[0]); row.delivered_at = Number(args[args.length - 2]) }
        } else if (sql.startsWith('UPDATE store_products SET sold_count=sold_count+?')) {
          const row = products.find(p => p.id === args[1])
          if (row) row.sold_count = Number(row.sold_count) + Number(args[0])
        } else if (sql.startsWith('INSERT INTO keys')) {
          insertedKeys.push({ id: args[0], project_id: args[1], value: args[2], tier: args[4] })
        }
        return { success: true, meta: { changes: 1 } }
      }
      const makeStmt = (args: unknown[]) => ({
        first: async () => { const result = runQuery(args); return Array.isArray(result) ? result[0] ?? null : result },
        all: async () => { const result = runQuery(args); return { results: Array.isArray(result) ? result : result ? [result] : [] } },
        run: async () => mutate(args),
      })
      const unbound = makeStmt([])
      return { bind: (...args: unknown[]) => makeStmt(args), first: unbound.first, all: unbound.all, run: unbound.run }
    },
    batch: async (statements: unknown[]) => statements,
  }
  const env = {
    DB: db as never,
    KV: { get: async (key: string) => kv.get(key) ?? null, put: async (key: string, value: string) => { kv.set(key, value) }, delete: async (key: string) => { kv.delete(key) } } as never,
    OWNER_DISCORD_ID: '849513829527453746',
    SIGNING_SECRET: 'test-secret-0123456789abcdef',
    INTEGRATION_ENCRYPTION_KEY: 'test-key-0123456789abcdef',
    ALLOWED_ORIGIN: 'https://getcentrix.online',
    REQUIRE_VERIFY: 'true',
  }
  const originalFetch = globalThis.fetch
  globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input)
    if (url.includes('api.stripe.com/v1/checkout/sessions')) {
      return new Response(JSON.stringify({ id: 'cs_test_1', url: 'https://checkout.stripe.com/test' }), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    return originalFetch(input as never, init)
  }) as typeof fetch
  try {
    const authed = (path: string, key: string, body?: unknown) => worker.fetch(new Request(`https://lua.example.com${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { authorization: `Bearer ${key}`, 'cf-connecting-ip': '1.2.3.4', ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    }), env as never)
    const freeStore = await authed('/api/store', 'lc_free_key', { slug: 'free-shop', name: 'Free Shop', logo: '', currency: 'THB' })
    assert.equal(freeStore.status, 403)
    const created = await authed('/api/store', 'lc_creator_key', { slug: 'my-shop', name: 'My Shop', logo: '', currency: 'THB' })
    assert.equal(created.status, 200, await created.clone().text())
    const settings = await authed('/api/store/payment-settings', 'lc_creator_key', { stripeSecret: 'sk_test_secret', stripeWebhookSecret: 'whsec_test' })
    assert.equal(settings.status, 200, await settings.clone().text())
    const productResponse = await authed('/api/store/products', 'lc_creator_key', { projectId: 'p1', type: 'license', title: '30-day key', description: '', priceMinor: 9900, image: '', fields: [{ key: 'roblox_username', label: 'Roblox username', required: true }], tier: 'free', durationHours: 720 })
    assert.equal(productResponse.status, 200, await productResponse.clone().text())
    const productId = (await productResponse.json() as { id: string }).id
    const orderResponse = await worker.fetch(new Request('https://lua.example.com/api/store/my-shop/orders', {
      method: 'POST',
      headers: { 'cf-connecting-ip': '1.2.3.4', 'content-type': 'application/json' },
      body: JSON.stringify({ productId, quantity: 2, form: { roblox_username: 'bob', priceMinor: 1 }, method: 'stripe' }),
    }), env as never)
    assert.equal(orderResponse.status, 200, await orderResponse.clone().text())
    const orderJson = await orderResponse.json() as { orderId: string; receiptToken: string; checkoutUrl?: string }
    assert.equal(orderJson.checkoutUrl, 'https://checkout.stripe.com/test')
    assert.equal(orders.length, 1)
    assert.equal(orders[0]!.amount_minor, 19800)
    assert.equal(orders[0]!.provider_order_id, 'cs_test_1')
    const webhookBody = JSON.stringify({ type: 'checkout.session.completed', data: { object: { metadata: { orderId: orderJson.orderId }, amount_total: 19800, currency: 'thb' } } })
    const timestamp = String(Math.floor(Date.now() / 1000))
    const hmacKey = await crypto.subtle.importKey('raw', new TextEncoder().encode('whsec_test'), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
    const signatureBytes = new Uint8Array(await crypto.subtle.sign('HMAC', hmacKey, new TextEncoder().encode(`${timestamp}.${webhookBody}`)))
    const signature = Array.from(signatureBytes).map(byte => byte.toString(16).padStart(2, '0')).join('')
    const webhook = (sig: string) => worker.fetch(new Request('https://lua.example.com/api/store/webhook/stripe/my-shop', {
      method: 'POST',
      headers: { 'cf-connecting-ip': '1.2.3.4', 'content-type': 'application/json', 'stripe-signature': `t=${timestamp},v1=${sig}` },
      body: webhookBody,
    }), env as never)
    const badWebhook = await webhook('00'.repeat(32))
    assert.equal(badWebhook.status, 400)
    assert.equal(insertedKeys.length, 0)
    const goodWebhook = await webhook(signature)
    assert.equal(goodWebhook.status, 200, await goodWebhook.clone().text())
    assert.equal(orders[0]!.status, 'delivered')
    assert.equal(insertedKeys.length, 2)
    const replay = await webhook(signature)
    assert.equal(replay.status, 200)
    assert.equal(insertedKeys.length, 2)
    const receipt = await worker.fetch(new Request(`https://lua.example.com/api/store/my-shop/order/${orderJson.orderId}?t=${orderJson.receiptToken}`), env as never)
    assert.equal(receipt.status, 200)
    const receiptJson = await receipt.json() as { order: { status: string }; delivered: string[] }
    assert.equal(receiptJson.order.status, 'delivered')
    assert.equal(receiptJson.delivered.length, 2)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('analytics aggregates check events scoped to the caller projects', async () => {
  const now = Date.now()
  const users = [
    { id: 'o1', name: 'Owner', email: '', discord_id: '849513829527453746', role: 'owner', plan: 'Advance', api_key: 'lc_owner_key', avatar: '', password_hash: '', plan_expires_at: null as number | null },
    { id: 'm1', name: 'Member', email: '', discord_id: '', role: 'member', plan: 'Free', api_key: 'lc_member_key', avatar: '', password_hash: '', plan_expires_at: null as number | null },
  ]
  const events = [
    { project_id: 'p1', script_id: 's1', status: 'ACTIVE', created_at: now - 86400000, project_name: 'Hub', script_name: 'Main.lua' },
    { project_id: 'p1', script_id: 's1', status: 'ACTIVE', created_at: now - 3600000, project_name: 'Hub', script_name: 'Main.lua' },
    { project_id: 'p1', script_id: 's1', status: 'DENIED', created_at: now - 3600000, project_name: 'Hub', script_name: 'Main.lua' },
    { project_id: 'p2', script_id: 's9', status: 'ACTIVE', created_at: now - 3600000, project_name: 'Other', script_name: 'Other.lua' },
    { project_id: 'p1', script_id: 's1', status: 'ACTIVE', created_at: now - 40 * 86400000, project_name: 'Hub', script_name: 'Main.lua' },
  ]
  const db = {
    prepare(sql: string) {
      const makeStmt = (args: unknown[]) => ({
        first: async () => {
          if (sql.includes('FROM users WHERE api_key=?')) return users.find(u => u.api_key === args[0]) ?? null
          return null
        },
        all: async () => {
          if (sql.includes('FROM key_check_events e')) {
            const since = Number(args[0])
            const scoped = args.length > 1 ? events.filter(e => e.project_id === 'p1' && e.created_at >= since) : events.filter(e => e.created_at >= since)
            return { results: scoped }
          }
          if (sql.includes('FROM reward_sessions') || sql.includes('FROM reward_session_steps')) return { results: [] }
          return { results: [] }
        },
        run: async () => ({ success: true }),
      })
      const unbound = makeStmt([])
      return { bind: (...args: unknown[]) => makeStmt(args), first: unbound.first, all: unbound.all, run: unbound.run }
    },
    batch: async (statements: unknown[]) => statements,
  }
  const env = {
    DB: db as never,
    KV: { get: async () => null, put: async () => {}, delete: async () => {} } as never,
    OWNER_DISCORD_ID: '849513829527453746',
    SIGNING_SECRET: 'test-secret-0123456789abcdef',
    INTEGRATION_ENCRYPTION_KEY: 'test-key-0123456789abcdef',
    ALLOWED_ORIGIN: 'https://getcentrix.online',
    REQUIRE_VERIFY: 'true',
  }
  const get = (key: string) => worker.fetch(new Request('https://lua.example.com/api/analytics?days=30', { headers: { authorization: `Bearer ${key}`, 'cf-connecting-ip': '1.2.3.4' } }), env as never)
  const memberResponse = await get('lc_member_key')
  assert.equal(memberResponse.status, 200, await memberResponse.clone().text())
  const member = await memberResponse.json() as { totals: { checks: number; active: number; denied: number }; funnel: { sessions: number }; byDay: Array<{ checks: number }>; byScript: Array<{ name: string; checks: number }> }
  assert.equal(member.funnel.sessions, 0)
  assert.equal(member.totals.checks, 3)
  assert.equal(member.totals.active, 2)
  assert.equal(member.totals.denied, 1)
  assert.equal(member.byDay.length, 30)
  assert.equal(member.byScript[0]!.name, 'Main.lua')
  const ownerResponse = await get('lc_owner_key')
  const owner = await ownerResponse.json() as { totals: { checks: number; active: number } }
  assert.equal(owner.totals.checks, 4)
  assert.equal(owner.totals.active, 3)
})

test('webhook test event uses the Discord embed template', async () => {
  const member = { id: 'm1', name: 'Creator', email: '', discord_id: '', role: 'member', plan: 'Starter', api_key: 'lc_creator_key', avatar: '', password_hash: '', plan_expires_at: null as number | null }
  const hookRow = { url: 'https://discord.com/api/webhooks/test-hook', events: 'key.verified', secret: '', enabled: 1, template: 'discord' }
  const deliveries: Array<Record<string, unknown>> = []
  const db = {
    prepare(sql: string) {
      const makeStmt = (args: unknown[]) => ({
        first: async () => {
          if (sql.includes('FROM users WHERE api_key=?')) return args[0] === member.api_key ? member : null
          if (sql.includes('SELECT id, owner_id FROM projects WHERE id=?')) return args[0] === 'p1' ? { id: 'p1', owner_id: 'm1' } : null
          if (sql.includes('FROM project_webhooks')) return { ...hookRow }
          return null
        },
        all: async () => ({ results: [] }),
        run: async () => {
          if (sql.startsWith('INSERT INTO webhook_deliveries')) deliveries.push({ event: args[2], payload: args[3], status: args[4] })
          return { success: true }
        },
      })
      return { bind: (...args: unknown[]) => makeStmt(args), first: async () => null, all: async () => ({ results: [] }), run: async () => ({ success: true }) }
    },
    batch: async (statements: unknown[]) => statements,
  }
  const env = {
    DB: db as never,
    KV: { get: async () => null, put: async () => {}, delete: async () => {} } as never,
    OWNER_DISCORD_ID: '849513829527453746',
    SIGNING_SECRET: 'test-secret-0123456789abcdef',
    INTEGRATION_ENCRYPTION_KEY: 'test-key-0123456789abcdef',
    ALLOWED_ORIGIN: 'https://getcentrix.online',
    REQUIRE_VERIFY: 'true',
  }
  const captured: string[] = []
  const originalFetch = globalThis.fetch
  globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input)
    if (url.includes('discord.com/api/webhooks')) {
      captured.push(String(init?.body ?? ''))
      return new Response(null, { status: 204 })
    }
    return originalFetch(input as never, init)
  }) as typeof fetch
  try {
    const response = await worker.fetch(new Request('https://lua.example.com/api/webhooks/test', {
      method: 'POST',
      headers: { authorization: 'Bearer lc_creator_key', 'cf-connecting-ip': '1.2.3.4', 'content-type': 'application/json' },
      body: JSON.stringify({ projectId: 'p1' }),
    }), env as never)
    assert.equal(response.status, 200, await response.clone().text())
    const body = await response.json() as { ok: boolean; status: string }
    assert.equal(body.status, 'delivered')
    assert.equal(captured.length, 1)
    const payload = JSON.parse(captured[0]!) as { embeds?: Array<{ title: string; description: string }> }
    assert.match(payload.embeds![0]!.title, /test\.ping/)
    assert.match(payload.embeds![0]!.description, /message: LuaCentrix webhook test/)
    assert.equal(deliveries.length, 1)
    assert.equal(deliveries[0]!.status, 'delivered')
  } finally {
    globalThis.fetch = originalFetch
  }
})
