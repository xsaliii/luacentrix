import test from 'node:test'
import assert from 'node:assert/strict'
import worker from '../src/index'

type KeyRow = { id: string; project_id: string; value: string; status: string; created_at: number; expires_at: number | null; note: string; hwid: string | null; last_reset_at: number | null; executions: number; plan: string }

function makeEnv(keyRow: KeyRow | null, scriptEnabled = 1) {
  const kv = new Map<string, string>()
  const db = {
    prepare(sql: string) {
      return {
        bind(...args: unknown[]) {
          const first = async () => {
            if (sql.includes('FROM keys WHERE value=?')) return keyRow && keyRow.value === args[0] ? keyRow : null
            if (sql.includes('FROM scripts WHERE id=?')) return { id: args[0], project_id: 'proj', enabled: scriptEnabled, source: 'return 1', name: 's', versions: '[]' }
            return null
          }
          const run = async () => ({ success: true })
          const all = async () => ({ results: [] })
          return { first, run, all }
        },
      }
    },
    batch: async (statements: unknown[]) => statements,
  }
  return {
    DB: db as never,
    KV: {
      get: async (k: string) => kv.get(k) ?? null,
      put: async (k: string, v: string) => { kv.set(k, v) },
      delete: async (k: string) => { kv.delete(k) },
    } as never,
    OWNER_DISCORD_ID: 'owner',
    SIGNING_SECRET: 'test-secret-0123456789abcdef',
    INTEGRATION_ENCRYPTION_KEY: 'test-key-0123456789abcdef',
    REQUIRE_VERIFY: 'true',
  }
}

function request(path: string) {
  return new Request(`https://lua.example.com${path}`, { headers: { 'cf-connecting-ip': '1.2.3.4' } })
}

type UserRow = { id: string; name: string; email: string | null; password_hash: string | null; discord_id: string | null; role: string; plan: string; api_key: string }

function makeAccountEnv(users: UserRow[]) {
  const kv = new Map<string, string>()
  const db = {
    prepare(sql: string) {
      return {
        bind(...args: unknown[]) {
          const first = async () => {
            if (sql.includes('FROM users WHERE api_key=?')) return users.find(u => u.api_key === args[0]) ?? null
            if (sql.includes('SELECT password_hash FROM users WHERE id=?')) { const u = users.find(x => x.id === args[0]); return u ? { password_hash: u.password_hash } : null }
            if (sql.includes('FROM users WHERE email=? AND id<>?')) return users.find(u => u.email === args[0] && u.id !== args[1]) ?? null
            if (sql.includes('FROM users WHERE email=?')) return users.find(u => u.email === args[0]) ?? null
            if (sql.includes('FROM users WHERE id=?')) { const u = users.find(x => x.id === args[0]); return u ? { id: u.id, role: u.role } : null }
            return null
          }
          const run = async () => ({ success: true })
          const all = async () => ({ results: [] })
          return { first, run, all }
        },
      }
    },
    batch: async (statements: unknown[]) => statements,
  }
  return {
    DB: db as never,
    KV: { get: async (k: string) => kv.get(k) ?? null, put: async (k: string, v: string) => { kv.set(k, v) }, delete: async (k: string) => { kv.delete(k) } } as never,
    OWNER_DISCORD_ID: 'owner', SIGNING_SECRET: 'test-secret-0123456789abcdef', INTEGRATION_ENCRYPTION_KEY: 'test-key-0123456789abcdef', REQUIRE_VERIFY: 'true',
  }
}

function authed(path: string, body: unknown, key = 'owner-key') {
  return new Request(`https://lua.example.com${path}`, { method: 'POST', headers: { 'cf-connecting-ip': '1.2.3.4', authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body: JSON.stringify(body) })
}

test('key check rejects a missing HWID when the key is HWID-locked', async () => {
  const key: KeyRow = { id: 'k', project_id: 'proj', value: 'lc_key_test', status: 'active', created_at: 0, expires_at: null, note: '', hwid: 'locked-hwid', last_reset_at: null, executions: 0, plan: 'Starter' }
  const env = makeEnv(key)
  const response = await worker.fetch(request('/api/key/verify?key=lc_key_test&scriptid=s1'), env)
  const body = await response.text()
  assert.match(body, /^DENIED\|/)
})

test('key check rejects a different HWID when the key is HWID-locked', async () => {
  const key: KeyRow = { id: 'k', project_id: 'proj', value: 'lc_key_test', status: 'active', created_at: 0, expires_at: null, note: '', hwid: 'locked-hwid', last_reset_at: Date.now() - 3600000, executions: 0, plan: 'Starter' }
  const env = makeEnv(key)
  const response = await worker.fetch(request('/api/key/verify?key=lc_key_test&scriptid=s1&hwid=other'), env)
  const body = await response.text()
  assert.match(body, /^DENIED\|/)
})

test('key check accepts the bound HWID', async () => {
  const key: KeyRow = { id: 'k', project_id: 'proj', value: 'lc_key_test', status: 'active', created_at: 0, expires_at: null, note: '', hwid: 'locked-hwid', last_reset_at: null, executions: 0, plan: 'Starter' }
  const env = makeEnv(key)
  const response = await worker.fetch(request('/api/key/verify?key=lc_key_test&scriptid=s1&hwid=locked-hwid'), env)
  const body = await response.text()
  assert.match(body, /^ACTIVE\|/)
})

test('key check binds an unbound key to the provided HWID', async () => {
  const key: KeyRow = { id: 'k', project_id: 'proj', value: 'lc_key_test', status: 'active', created_at: 0, expires_at: null, note: '', hwid: null, last_reset_at: null, executions: 0, plan: 'Starter' }
  const env = makeEnv(key)
  const response = await worker.fetch(request('/api/key/verify?key=lc_key_test&scriptid=s1&hwid=new-hwid'), env)
  const body = await response.text()
  assert.match(body, /^ACTIVE\|/)
})

test('verify challenge requires matching IP and a bound nonce', async () => {
  const env = makeEnv(null)
  const challenge = await worker.fetch(new Request('https://lua.example.com/api/verify/challenge', { method: 'POST', headers: { 'cf-connecting-ip': '1.2.3.4' } }), env)
  const data = await challenge.json() as { id: string; seed: string; difficulty: number }
  assert.equal(data.difficulty, 5)
  const submit = await worker.fetch(new Request('https://lua.example.com/api/verify/submit', { method: 'POST', headers: { 'cf-connecting-ip': '9.9.9.9', 'content-type': 'application/json' }, body: JSON.stringify({ id: data.id, nonce: '1' }) }), env)
  assert.equal(submit.status, 400)
})

async function testHash(password: string, salt: string): Promise<string> {
  const material = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits'])
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt: new TextEncoder().encode(salt), iterations: 100000, hash: 'SHA-256' }, material, 256)
  return Array.from(new Uint8Array(bits), byte => byte.toString(16).padStart(2, '0')).join('')
}

test('password change rejects a wrong current password', async () => {
  const owner: UserRow = { id: 'o', name: 'Owner', email: 'o@x.com', password_hash: `salt:${await testHash('correctpass', 'salt')}`, discord_id: null, role: 'owner', plan: 'Advance', api_key: 'owner-key' }
  const env = makeAccountEnv([owner])
  const response = await worker.fetch(authed('/api/account/password', { current: 'wrongpass', next: 'newpassword1' }), env)
  assert.equal(response.status, 401)
})

test('password change accepts the correct current password', async () => {
  const owner: UserRow = { id: 'o', name: 'Owner', email: 'o@x.com', password_hash: `salt:${await testHash('correctpass', 'salt')}`, discord_id: null, role: 'owner', plan: 'Advance', api_key: 'owner-key' }
  const env = makeAccountEnv([owner])
  const response = await worker.fetch(authed('/api/account/password', { current: 'correctpass', next: 'newpassword1' }), env)
  assert.equal(response.status, 200)
})

test('owner can create, reset, and delete users but not themselves', async () => {
  const owner: UserRow = { id: 'o', name: 'Owner', email: 'o@x.com', password_hash: null, discord_id: null, role: 'owner', plan: 'Advance', api_key: 'owner-key' }
  const env = makeAccountEnv([owner])
  const created = await worker.fetch(authed('/api/owner/create-user', { name: 'Alex', email: 'a@x.com', password: 'password123', role: 'member', plan: 'Starter' }), env)
  assert.equal(created.status, 200)
  const reset = await worker.fetch(authed('/api/owner/reset-password', { userId: 'o', password: 'password123' }), env)
  assert.equal(reset.status, 200)
  const selfDelete = await worker.fetch(authed('/api/owner/delete-user', { userId: 'o' }), env)
  assert.equal(selfDelete.status, 400)
})

test('member cannot access owner user management', async () => {
  const member: UserRow = { id: 'm', name: 'Member', email: 'm@x.com', password_hash: null, discord_id: null, role: 'member', plan: 'Starter', api_key: 'member-key' }
  const env = makeAccountEnv([member])
  const response = await worker.fetch(authed('/api/owner/create-user', { name: 'X', email: '', password: 'password123', role: 'member', plan: 'Starter' }, 'member-key'), env)
  assert.equal(response.status, 403)
})
