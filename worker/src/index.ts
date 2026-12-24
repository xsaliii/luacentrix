import { DENIED_SOURCE, escapeLuaString, hashToken, parsePlaceIds, sha256hex, signData } from '../../src/lib/api-core'
import { CENTRIXUI_LIB, CENTRIXUI_LIB_VERSION } from './centrixui-lib'
import { KEYUI_TEMPLATE, KEYUI_TEMPLATE_VERSION } from './keyui-template'
import { buildKeyPage } from './keypage'

type Env = {
  DB: D1Database
  KV: KVNamespace
  OWNER_DISCORD_ID: string
  SIGNING_SECRET: string
  INTEGRATION_ENCRYPTION_KEY: string
  ALLOWED_ORIGIN?: string
  REQUIRE_VERIFY?: string
  DISCORD_CLIENT_ID?: string
  DISCORD_CLIENT_SECRET?: string
  DISCORD_REDIRECT_URI?: string
  RATE_LIMITER?: DurableObjectNamespace
  SLIPOK_API_KEY?: string
  PLATFORM_BANK_INFO?: string
  BILLING_STRIPE_SECRET?: string
  BILLING_STRIPE_WEBHOOK_SECRET?: string
  TICKET_FILES?: TicketFileStore
}

type TicketFileStore = {
  put: (key: string, bytes: Uint8Array) => Promise<void>
  get: (key: string) => Promise<Uint8Array | null>
  delete: (key: string) => Promise<void>
}

const memoryTicketFiles = new Map<string, Uint8Array>()
const fallbackTicketFiles: TicketFileStore = {
  put: async (key, bytes) => { memoryTicketFiles.set(key, bytes) },
  get: async key => memoryTicketFiles.get(key) ?? null,
  delete: async key => { memoryTicketFiles.delete(key) },
}
function ticketFiles(env: Env): TicketFileStore { return env.TICKET_FILES ?? fallbackTicketFiles }

type User = { id: string; name: string; email: string | null; discord_id: string | null; avatar_hash?: string | null; role: string; plan: string; api_key: string; plan_expires_at?: number | null; status?: string }
type AuthenticatedUser = User & { _apiKeyId?: string; _apiKeyScopes?: string; _apiKeyPlan?: string; _viaCookie?: boolean }
type Project = { id: string; owner_id: string; name: string; webhook_url: string; hwid_cooldown: number; checkpoints: string; reward_hours: number; place_ids: string; key_system_enabled?: number; key_prefix?: string; key_ui_enabled?: number; key_ui_title?: string; key_ui_desc?: string; key_ui_placeholder?: string; key_ui_get_button?: string; key_ui_redeem_button?: string; key_ui_icon?: string; key_ui_icon_updated_at?: number | null }
type ScriptRow = { id: string; project_id: string; name: string; source: string; enabled: number; versions: string; rollout_percent?: number; active_version_id?: string }

function parseScriptVersions(raw: string | undefined): Array<{ id: string; source: string; channel?: string }> {
  try {
    const parsed: unknown = JSON.parse(raw ?? '[]')
    if (!Array.isArray(parsed)) return []
    return parsed.filter((item): item is { id: string; source: string; channel?: string } => !!item && typeof item === 'object' && typeof (item as { id?: unknown }).id === 'string' && typeof (item as { source?: unknown }).source === 'string')
  } catch { return [] }
}

async function selectScriptVersion(script: ScriptRow, bucketKey: string): Promise<{ source: string; versionId: string }> {
  const versions = parseScriptVersions(script.versions)
  const activeId = script.active_version_id ?? ''
  if (!activeId) return { source: script.source, versionId: 'head' }
  const index = versions.findIndex(version => version.id === activeId)
  if (index < 0) return { source: script.source, versionId: 'head' }
  const candidate = versions[index]!
  const percent = Math.min(100, Math.max(0, Math.floor(Number(script.rollout_percent ?? 100) || 0)))
  if (percent >= 100) return { source: candidate.source, versionId: candidate.id }
  if (percent <= 0) {
    const previous = versions[index - 1]
    return previous ? { source: previous.source, versionId: previous.id } : { source: script.source, versionId: 'head' }
  }
  const hash = await sha256hex(`${bucketKey}|${script.id}|${candidate.id}`)
  const bucket = parseInt(hash.slice(0, 2), 16) % 100
  if (bucket < percent) return { source: candidate.source, versionId: candidate.id }
  const previous = versions[index - 1]
  return previous ? { source: previous.source, versionId: previous.id } : { source: script.source, versionId: 'head' }
}
type KeyRow = { id: string; project_id: string; owner_id?: string; value: string; status: string; created_at: number; expires_at: number | null; note: string; hwid: string | null; last_reset_at: number | null; executions: number; plan: string; frozen_until?: number | null; frozen_at?: number | null; is_test?: number; origin_order_id?: string; sharing_score?: number; flagged_at?: number | null; flag_reason?: string }

const PLAN_LIMITS: Record<string, { projects: number; scripts: number; obfuscations: number }> = {
  Free: { projects: 1, scripts: 2, obfuscations: 0 },
  Starter: { projects: 2, scripts: 10, obfuscations: 50 },
  Intermediate: { projects: 3, scripts: 20, obfuscations: 100 },
  Advance: { projects: 5, scripts: 30, obfuscations: 300 },
}
type UsageSubject = { id: string; name?: string; plan: string; plan_expires_at?: number | null; role?: string; discord_id?: string | null }
function usagePeriod(now = Date.now()): string {
  return new Date(now).toISOString().slice(0, 7)
}
function usagePlan(user: UsageSubject, env: Env): string {
  if (isOwner(user as User, env)) return user.plan
  return user.plan_expires_at && user.plan_expires_at <= Date.now() ? 'Free' : user.plan
}
function usageLimit(user: UsageSubject, env: Env): number {
  if (isOwner(user as User, env)) return -1
  return PLAN_LIMITS[usagePlan(user, env)]?.obfuscations ?? 0
}

const json = (data: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(data), {
  status,
  headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers },
})
const text = (data: string, status = 200, headers: Record<string, string> = {}) => new Response(status === 204 || status === 205 || status === 304 ? null : data, {
  status,
  headers: { 'cache-control': 'no-store', ...headers },
})
const fail = (message: string, status = 400) => json({ error: message }, status)
const uid = () => crypto.randomUUID()
const secret = (prefix: string) => `${prefix}_${Array.from(crypto.getRandomValues(new Uint8Array(24)), byte => byte.toString(16).padStart(2, '0')).join('')}`

function validateText(value: unknown, max: number, allowEmpty = false): string {
  if (typeof value !== 'string' || value.length > max || (!allowEmpty && !value.trim())) throw new Error('Invalid text field')
  return value
}
function safeRelativePath(value: unknown): string {
  if (typeof value !== 'string' || value.length > 200 || !value.startsWith('/') || value.startsWith('//') || /[\\\u0000-\u001f\u007f]/.test(value)) return '/app'
  return value
}
const PURCHASE_MONTHS = [1, 3, 6, 12]
function validatePlan(value: unknown): string {
  if (typeof value !== 'string' || !(value in PLAN_LIMITS)) throw new Error('Invalid plan')
  return value
}
function validatePlaceIds(value: unknown): string {
  if (typeof value !== 'string' || value.length > 500) throw new Error('Invalid place IDs')
  if (value.trim() && parsePlaceIds(value).length === 0) throw new Error('Invalid place IDs')
  if (parsePlaceIds(value).length > 20) throw new Error('Use no more than 20 place IDs')
  return value.trim()
}

async function hashPassword(password: string, salt: string): Promise<string> {
  const material = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits'])
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt: new TextEncoder().encode(salt), iterations: 100000, hash: 'SHA-256' }, material, 256)
  return Array.from(new Uint8Array(bits), byte => byte.toString(16).padStart(2, '0')).join('')
}

async function encryptionKey(env: Env): Promise<CryptoKey> {
  const material = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(env.INTEGRATION_ENCRYPTION_KEY))
  return crypto.subtle.importKey('raw', material, 'AES-GCM', false, ['encrypt', 'decrypt'])
}

async function encryptValue(value: string, env: Env): Promise<string> {
  if (!value) return ''
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const key = await encryptionKey(env)
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(value))
  return `${Buffer.from(iv).toString('base64')}.${Buffer.from(data).toString('base64')}`
}

async function decryptValue(value: string, env: Env): Promise<string> {
  if (!value) return ''
  const [ivText, dataText] = value.split('.')
  if (!ivText || !dataText) return ''
  try {
    const key = await encryptionKey(env)
    const data = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: Buffer.from(ivText, 'base64') }, key, Buffer.from(dataText, 'base64'))
    return new TextDecoder().decode(data)
  } catch { return '' }
}

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
function base32Encode(bytes: Uint8Array): string {
  let bits = 0
  let value = 0
  let out = ''
  for (const byte of bytes) {
    value = (value << 8) | byte
    bits += 8
    while (bits >= 5) {
      out += BASE32_ALPHABET[(value >>> (bits - 5)) & 31]
      bits -= 5
    }
  }
  if (bits > 0) out += BASE32_ALPHABET[(value << (5 - bits)) & 31]
  return out
}
function base32Decode(text: string): Uint8Array {
  const clean = text.toUpperCase().replace(/[^A-Z2-7]/g, '')
  const out: number[] = []
  let bits = 0
  let value = 0
  for (const char of clean) {
    const index = BASE32_ALPHABET.indexOf(char)
    if (index < 0) continue
    value = (value << 5) | index
    bits += 5
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255)
      bits -= 8
    }
  }
  return new Uint8Array(out)
}
async function totpCode(secret: string, time = Date.now(), step = 30, digits = 6): Promise<string> {
  const counter = Math.floor(time / 1000 / step)
  const message = new Uint8Array(8)
  let remaining = counter
  for (let index = 7; index >= 0; index--) {
    message[index] = remaining & 255
    remaining = Math.floor(remaining / 256)
  }
  const key = await crypto.subtle.importKey('raw', new Uint8Array(base32Decode(secret)), { name: 'HMAC', hash: 'SHA-1' }, false, ['sign'])
  const signature = new Uint8Array(await crypto.subtle.sign('HMAC', key, message))
  const offset = signature[signature.length - 1]! & 15
  const binary = ((signature[offset]! & 127) << 24) | (signature[offset + 1]! << 16) | (signature[offset + 2]! << 8) | signature[offset + 3]!
  return String(binary % 10 ** digits).padStart(digits, '0')
}
async function verifyTotp(secret: string, code: string, time = Date.now()): Promise<boolean> {
  if (!secret || !/^\d{6}$/.test(code)) return false
  for (const drift of [-1, 0, 1]) {
    if (equalTime(await totpCode(secret, time + drift * 30000), code)) return true
  }
  return false
}
function otpauthUrl(secret: string, account: string): string {
  return `otpauth://totp/LuaCentrix:${encodeURIComponent(account)}?secret=${secret}&issuer=LuaCentrix&algorithm=SHA1&digits=6&period=30`
}

function b64urlEncode(value: Uint8Array | ArrayBuffer): string {
  return Buffer.from(value instanceof Uint8Array ? value : new Uint8Array(value)).toString('base64url')
}
function b64urlDecode(value: string): Uint8Array {
  return new Uint8Array(Buffer.from(value, 'base64url'))
}
function bytesToHex(value: Uint8Array): string {
  return Array.from(value, byte => byte.toString(16).padStart(2, '0')).join('')
}

type CborValue = number | string | boolean | null | Uint8Array | CborValue[] | Map<unknown, CborValue>
function cborDecode(input: Uint8Array): CborValue {
  let offset = 0
  const readLength = (info: number): number => {
    if (info < 24) return info
    if (info === 24) return input[offset++]!
    if (info === 25) { const value = (input[offset]! << 8) | input[offset + 1]!; offset += 2; return value }
    if (info === 26) { const value = (((input[offset]! << 24) | (input[offset + 1]! << 16) | (input[offset + 2]! << 8) | input[offset + 3]!) >>> 0); offset += 4; return value }
    throw new Error('Unsupported CBOR length')
  }
  const read = (): CborValue => {
    const initial = input[offset++]!
    const major = initial >> 5
    const info = initial & 31
    if (major === 0) return readLength(info)
    if (major === 1) return -1 - readLength(info)
    if (major === 2) { const length = readLength(info); const bytes = input.slice(offset, offset + length); offset += length; return bytes }
    if (major === 3) { const length = readLength(info); const text = new TextDecoder().decode(input.slice(offset, offset + length)); offset += length; return text }
    if (major === 4) { const length = readLength(info); const out: CborValue[] = []; for (let i = 0; i < length; i++) out.push(read()); return out }
    if (major === 5) { const length = readLength(info); const map = new Map<unknown, CborValue>(); for (let i = 0; i < length; i++) { const key = read(); map.set(key, read()) } return map }
    if (major === 7) {
      if (info === 20) return false
      if (info === 21) return true
      if (info === 22) return null
      if (info === 25) { offset += 2; return 0 }
      if (info === 26) { offset += 4; return 0 }
      if (info === 27) { offset += 8; return 0 }
    }
    throw new Error('Unsupported CBOR value')
  }
  return read()
}

type CoseKey = { kty: number; alg: number; crv?: number; x?: Uint8Array; y?: Uint8Array; n?: Uint8Array; e?: Uint8Array }
function parseCoseKey(bytes: Uint8Array): CoseKey {
  const map = cborDecode(bytes)
  if (!(map instanceof Map)) throw new Error('Invalid COSE key')
  const num = (key: number): number | undefined => { const value = map.get(key); return typeof value === 'number' ? value : undefined }
  const bin = (key: number): Uint8Array | undefined => { const value = map.get(key); return value instanceof Uint8Array ? value : undefined }
  return { kty: num(1) ?? 0, alg: num(3) ?? 0, crv: num(-1), x: bin(-2), y: bin(-3), n: bin(-1), e: bin(-2) }
}
async function importCoseKey(key: CoseKey): Promise<CryptoKey> {
  if (key.kty === 2 && key.alg === -7 && key.x && key.y) {
    return crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', x: b64urlEncode(key.x), y: b64urlEncode(key.y) }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify'])
  }
  if (key.kty === 3 && key.alg === -257 && key.n && key.e) {
    return crypto.subtle.importKey('jwk', { kty: 'RSA', n: b64urlEncode(key.n), e: b64urlEncode(key.e) }, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify'])
  }
  throw new Error('Unsupported passkey algorithm')
}
function derToRaw(signature: Uint8Array): Uint8Array {
  let offset = 0
  if (signature[offset++] !== 0x30) throw new Error('Invalid signature')
  let length = signature[offset++]!
  if (length & 0x80) {
    const count = length & 0x7f
    length = 0
    for (let i = 0; i < count; i++) length = (length << 8) | signature[offset++]!
  }
  const readInt = (): Uint8Array => {
    if (signature[offset++] !== 0x02) throw new Error('Invalid signature')
    const size = signature[offset++]!
    let value = signature.slice(offset, offset + size)
    offset += size
    while (value.length > 32 && value[0] === 0) value = value.slice(1)
    return value
  }
  const r = readInt()
  const s = readInt()
  const raw = new Uint8Array(64)
  raw.set(r, 32 - r.length)
  raw.set(s, 64 - s.length)
  return raw
}
type ParsedAuthData = { rpIdHash: Uint8Array; flags: number; counter: number; credentialId?: Uint8Array; coseKey?: Uint8Array }
function parseAuthenticatorData(data: Uint8Array): ParsedAuthData {
  if (data.length < 37) throw new Error('Invalid authenticator data')
  const rpIdHash = data.slice(0, 32)
  const flags = data[32]!
  const counter = (((data[33]! << 24) | (data[34]! << 16) | (data[35]! << 8) | data[36]!) >>> 0)
  const result: ParsedAuthData = { rpIdHash, flags, counter }
  if (flags & 0x40) {
    if (data.length < 55) throw new Error('Invalid attested credential data')
    const length = (data[53]! << 8) | data[54]!
    result.credentialId = data.slice(55, 55 + length)
    result.coseKey = data.slice(55 + length)
  }
  return result
}
type PasskeyChallenge = { kind: 'register' | 'login'; challenge: string; exp: number; rpId: string; origin: string; userId?: string }
async function signPasskeyChallenge(env: Env, payload: PasskeyChallenge): Promise<string> {
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url')
  return `${body}.${await signData(body, env.SIGNING_SECRET)}`
}
async function readPasskeyChallenge(env: Env, token: string): Promise<PasskeyChallenge | null> {
  const parts = token.split('.')
  if (parts.length !== 2) return null
  if (!equalTime(parts[1]!, await signData(parts[0]!, env.SIGNING_SECRET))) return null
  try {
    const payload = JSON.parse(Buffer.from(parts[0]!, 'base64url').toString('utf8')) as PasskeyChallenge
    return payload.exp > Date.now() ? payload : null
  } catch { return null }
}
function passkeyContext(request: Request): { rpId: string; origin: string } {
  const url = new URL(request.url)
  return { rpId: url.hostname, origin: url.origin }
}

type Integration = { user_id: string; provider: string; token_encrypted: string; secret_encrypted: string; enabled: number; updated_at: number }

async function creatorIntegration(env: Env, userId: string, provider: string): Promise<{ token: string; secret: string } | null> {
  const row = await env.DB.prepare('SELECT * FROM creator_integrations WHERE user_id=? AND provider=?').bind(userId, provider).first<Integration>()
  if (!row || !row.enabled) return null
  return { token: await decryptValue(row.token_encrypted, env), secret: await decryptValue(row.secret_encrypted, env) }
}

type ProjectIntegration = { project_id: string; provider: string; token_encrypted: string; secret_encrypted: string; enabled: number; updated_at: number }

async function projectIntegration(env: Env, projectId: string, provider: string): Promise<{ token: string; secret: string } | null> {
  const row = await env.DB.prepare('SELECT * FROM project_integrations WHERE project_id=? AND provider=?').bind(projectId, provider).first<ProjectIntegration>()
  if (!row || !row.enabled) return null
  return { token: await decryptValue(row.token_encrypted, env), secret: await decryptValue(row.secret_encrypted, env) }
}

async function saveProjectIntegration(env: Env, projectId: string, provider: string, token: string, secret = ''): Promise<void> {
  await env.DB.prepare('INSERT INTO project_integrations (project_id,provider,token_encrypted,secret_encrypted,enabled,updated_at) VALUES (?,?,?,?,?,?) ON CONFLICT(project_id,provider) DO UPDATE SET token_encrypted=excluded.token_encrypted, secret_encrypted=excluded.secret_encrypted, enabled=1, updated_at=excluded.updated_at')
    .bind(projectId, provider, await encryptValue(token, env), await encryptValue(secret, env), 1, Date.now()).run()
}

async function projectWebhook(env: Env, projectId: string): Promise<{ url: string; events: string; secret: string; enabled: number; template: string } | null> {
  return env.DB.prepare('SELECT url,events,secret,enabled,template FROM project_webhooks WHERE project_id=? AND enabled=1').bind(projectId).first<{ url: string; events: string; secret: string; enabled: number; template: string }>()
}

async function saveProjectSettings(env: Env, projectId: string, body: Record<string, unknown>): Promise<void> {
  const lootlabsToken = validateText(body.lootlabsToken ?? '', 512, true)
  const linkvertiseToken = validateText(body.linkvertiseToken ?? '', 512, true)
  if (lootlabsToken) await saveProjectIntegration(env, projectId, 'LootLabs', lootlabsToken)
  if (linkvertiseToken) await saveProjectIntegration(env, projectId, 'Linkvertise', linkvertiseToken)
  if ('keySystemEnabled' in body) {
    if (typeof body.keySystemEnabled !== 'boolean') throw new Error('Invalid key system toggle')
    await env.DB.prepare('UPDATE projects SET key_system_enabled=? WHERE id=?').bind(body.keySystemEnabled ? 1 : 0, projectId).run()
  }
  if ('maxSessions' in body) {
    const cap = Number(body.maxSessions)
    if (!Number.isInteger(cap) || cap < 1 || cap > 10) throw new Error('Invalid session limit')
    await env.DB.prepare('UPDATE projects SET max_sessions=? WHERE id=?').bind(cap, projectId).run()
  }
  if ('entitlements' in body) {
    if (!Array.isArray(body.entitlements) || body.entitlements.length > 50) throw new Error('Invalid entitlements')
    const normalized: ProjectEntitlement[] = []
    for (const item of body.entitlements) {
      if (typeof item === 'string' && /^[a-z0-9_-]{1,40}$/i.test(item)) normalized.push({ name: item })
      else if (item && typeof item === 'object' && typeof (item as { name?: unknown }).name === 'string' && /^[a-z0-9_-]{1,40}$/i.test((item as { name: string }).name)) normalized.push({ name: (item as { name: string }).name, premiumOnly: (item as { premiumOnly?: unknown }).premiumOnly === true })
      else throw new Error('Invalid entitlements')
    }
    await env.DB.prepare('UPDATE projects SET entitlements=? WHERE id=?').bind(JSON.stringify(normalized), projectId).run()
  }
  if ('remoteConfig' in body) {
    const raw = body.remoteConfig
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Invalid remote config')
    const entries = Object.entries(raw as Record<string, unknown>)
    if (entries.length > 100) throw new Error('Invalid remote config')
    for (const [key, value] of entries) {
      if (!/^[a-z0-9_.-]{1,64}$/i.test(key)) throw new Error('Invalid remote config key')
      if (!(typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean')) throw new Error('Invalid remote config value')
      if (typeof value === 'string' && value.length > 500) throw new Error('Invalid remote config value')
    }
    const serialized = JSON.stringify(raw)
    if (serialized.length > 16384) throw new Error('Invalid remote config')
    await env.DB.prepare('UPDATE projects SET remote_config=?, remote_config_version=COALESCE(remote_config_version,1)+1 WHERE id=?').bind(serialized, projectId).run()
  }
  if (body.customKeyUiRemove === true) {
    await env.DB.prepare('DELETE FROM project_keyuis WHERE project_id=?').bind(projectId).run()
  } else if (typeof body.customKeyUiSource === 'string' && body.customKeyUiSource) {
    const source = validateText(body.customKeyUiSource, 2621440)
    if (source.includes(String.fromCharCode(0))) throw new Error('Invalid custom key UI source')
    await env.DB.prepare('INSERT INTO project_keyuis (project_id, source, updated_at) VALUES (?,?,?) ON CONFLICT(project_id) DO UPDATE SET source=excluded.source, updated_at=excluded.updated_at').bind(projectId, source, Date.now()).run()
  }
  if ('keyPrefix' in body) {
    const rawPrefix = typeof body.keyPrefix === 'string' ? body.keyPrefix.trim() : ''
    if (!/^[A-Za-z0-9_-]{2,20}$/.test(rawPrefix)) throw new Error('Invalid key prefix')
    await env.DB.prepare('UPDATE projects SET key_prefix=? WHERE id=?').bind(rawPrefix, projectId).run()
  }
  if ('keyUiEnabled' in body) {
    if (typeof body.keyUiEnabled !== 'boolean') throw new Error('Invalid key UI toggle')
    await env.DB.prepare('UPDATE projects SET key_ui_enabled=? WHERE id=?').bind(body.keyUiEnabled ? 1 : 0, projectId).run()
  }
  const keyUiTextFields: Array<[string, string, number, boolean]> = [
    ['keyUiTitle', 'key_ui_title', 80, true],
    ['keyUiDescription', 'key_ui_desc', 300, false],
    ['keyUiPlaceholder', 'key_ui_placeholder', 80, true],
    ['keyUiGetButtonText', 'key_ui_get_button', 40, true],
    ['keyUiRedeemButtonText', 'key_ui_redeem_button', 40, true],
  ]
  for (const [field, column, cap, singleLine] of keyUiTextFields) {
    if (!(field in body)) continue
    if (typeof body[field] !== 'string') throw new Error('Invalid key UI text field')
    let value = validateText(body[field], cap, true)
    if (singleLine) value = value.replace(/[\r\n]+/g, ' ').trim()
    else value = value.replace(/\r\n/g, '\n').trim()
    await env.DB.prepare(`UPDATE projects SET ${column}=? WHERE id=?`).bind(value, projectId).run()
  }
  if ('keyUiIcon' in body) {
    if (typeof body.keyUiIcon !== 'string') throw new Error('Invalid key UI icon')
    const rawIcon = body.keyUiIcon
    if (rawIcon === '') {
      await env.DB.prepare('UPDATE projects SET key_ui_icon=?, key_ui_icon_updated_at=NULL WHERE id=?').bind('', projectId).run()
    } else {
      if (!iconDataUrlInfo(rawIcon)) throw new Error('Invalid key UI icon: PNG, JPEG, WebP, GIF or SVG under 1 MB required')
      await env.DB.prepare('UPDATE projects SET key_ui_icon=?, key_ui_icon_updated_at=? WHERE id=?').bind(rawIcon, Date.now(), projectId).run()
    }
  }
  const externalRaw = body.externalKeySystem
  if (externalRaw && typeof externalRaw === 'object') {
    const external = externalRaw as Record<string, unknown>
    if (external.enabled === false) {
      await env.DB.prepare("UPDATE project_integrations SET enabled=0 WHERE project_id=? AND provider='ExternalKeySystem'").bind(projectId).run()
    } else {
      const externalUrl = validateText(external.url ?? '', 2048, true).trim()
      if (externalUrl) {
        if (!isAllowedExternalKeyUrl(externalUrl)) throw new Error('External key system URL must be a public HTTPS URL without embedded credentials.')
        const existingRow = await env.DB.prepare('SELECT secret_encrypted FROM project_integrations WHERE project_id=? AND provider=?').bind(projectId, 'ExternalKeySystem').first<{ secret_encrypted: string }>()
        const existingSecret = existingRow ? await decryptValue(existingRow.secret_encrypted, env) : ''
        const externalSecret = validateText(external.secret ?? '', 512, true) || existingSecret
        await saveProjectIntegration(env, projectId, 'ExternalKeySystem', externalUrl, externalSecret)
      }
    }
  }
  const tier = Number(body.lootlabsTier)
  const tasks = Number(body.lootlabsTasks)
  const checkpoints = Array.isArray(body.checkpoints) ? body.checkpoints : null
  if (checkpoints && checkpoints.length > 4) throw new Error('Use no more than 4 checkpoints')
  if (Number.isInteger(tier) && Number.isInteger(tasks) && checkpoints) {
    await env.DB.prepare('UPDATE projects SET lootlabs_tier=?, lootlabs_tasks=?, checkpoints=? WHERE id=?').bind(Math.min(4, Math.max(1, tier)), Math.min(5, Math.max(1, tasks)), JSON.stringify(checkpoints), projectId).run()
  } else if (checkpoints) {
    await env.DB.prepare('UPDATE projects SET checkpoints=? WHERE id=?').bind(JSON.stringify(checkpoints), projectId).run()
  }
  const webhook = body.webhook
  if (webhook && typeof webhook === 'object') {
    const w = webhook as Record<string, unknown>
    const url = validateText(w.url ?? '', 2048, true).trim()
    if (!url) {
      await env.DB.prepare('DELETE FROM project_webhooks WHERE project_id=?').bind(projectId).run()
      return
    }
    let parsed: URL
    try { parsed = new URL(url) } catch { throw new Error('Invalid webhook URL') }
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) throw new Error('Webhook URL must use HTTPS without credentials')
    if (!safeWebhookUrl(url)) throw new Error('Webhook URL host is not allowed')
    const secret = validateText(w.secret ?? '', 256, true)
    const template = w.template === 'discord' || w.template === 'slack' ? w.template : 'generic'
    const existing = secret ? null : await env.DB.prepare('SELECT secret FROM project_webhooks WHERE project_id=?').bind(projectId).first<{ secret: string }>()
    await env.DB.prepare('INSERT INTO project_webhooks (project_id,url,events,secret,enabled,template,updated_at) VALUES (?,?,?,?,?,?,?) ON CONFLICT(project_id) DO UPDATE SET url=excluded.url, events=excluded.events, secret=excluded.secret, enabled=excluded.enabled, template=excluded.template, updated_at=excluded.updated_at')
      .bind(projectId, url, validateText(w.events ?? 'key.verified', 500, true), secret || existing?.secret || '', w.enabled ? 1 : 0, template, Date.now()).run()
  }
}

function cookieValue(request: Request, name: string): string {
  const raw = request.headers.get('cookie') ?? ''
  for (const part of raw.split(';')) {
    const [key, ...rest] = part.trim().split('=')
    if (key === name) return decodeURIComponent(rest.join('='))
  }
  return ''
}

async function userFromWebSession(request: Request, env: Env): Promise<AuthenticatedUser | null> {
  const token = cookieValue(request, 'lc_session')
  if (!token || token.length > 256) return null
  try {
    const hashed = await sha256hex(token)
    const row = await env.DB.prepare('SELECT u.* FROM web_sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ?').bind(hashed, Date.now()).first<User>()
    if (!row || row.status === 'suspended') return null
    const user = row as AuthenticatedUser
    user._viaCookie = true
    return user
  } catch { return null }
}

function sessionCookie(value: string, request: Request, maxAgeSeconds: number | null): string {
  const secure = new URL(request.url).protocol === 'https:' ? '; Secure' : ''
  const maxAge = maxAgeSeconds === null ? '' : `; Max-Age=${maxAgeSeconds}`
  return `lc_session=${encodeURIComponent(value)}; HttpOnly${secure}; SameSite=Lax; Path=/${maxAge}`
}

async function withWebSession(response: Response, userId: string, request: Request, env: Env, remember: boolean): Promise<Response> {
  try {
    const token = secret('lcsess')
    const now = Date.now()
    await env.DB.prepare('INSERT INTO web_sessions (id, token_hash, user_id, ip, user_agent, created_at, expires_at, last_seen_at) VALUES (?,?,?,?,?,?,?,?)')
      .bind(uid(), await sha256hex(token), userId, (request.headers.get('cf-connecting-ip') ?? '').slice(0, 120), (request.headers.get('user-agent') ?? '').slice(0, 200), now, now + 30 * 86400000, now).run()
    response.headers.append('set-cookie', sessionCookie(token, request, remember ? 30 * 86400 : null))
  } catch {}
  return response
}

async function auth(request: Request, env: Env): Promise<AuthenticatedUser | null> {
  const header = request.headers.get('authorization') ?? ''
  const token = header.startsWith('Bearer ') ? header.slice(7) : ''
  if (!token || token.length > 256) return userFromWebSession(request, env)
  const primary = await env.DB.prepare('SELECT * FROM users WHERE api_key=?').bind(token).first<User>()
  if (primary) return primary.status === 'suspended' ? null : primary
  const cookieUser = await userFromWebSession(request, env)
  if (cookieUser) return cookieUser
  let keyRow: Record<string, unknown> | null = null
  try {
    const hashed = await sha256hex(token)
    keyRow = await env.DB.prepare('SELECT * FROM api_keys WHERE key=?').bind(hashed).first<Record<string, unknown>>()
    if (!keyRow) keyRow = await env.DB.prepare('SELECT * FROM api_keys WHERE key=?').bind(token).first<Record<string, unknown>>()
  } catch {
    keyRow = await env.DB.prepare('SELECT user_id FROM api_keys WHERE key=?').bind(token).first<Record<string, unknown>>().catch(() => null)
  }
  if (!keyRow || typeof keyRow.user_id !== 'string') return null
  const now = Date.now()
  if (typeof keyRow.revoked_at === 'number') return null
  if (typeof keyRow.expires_at === 'number' && keyRow.expires_at <= now) return null
  const user = await env.DB.prepare('SELECT * FROM users WHERE id=?').bind(keyRow.user_id).first<User>()
  if (!user || user.status === 'suspended') return null
  const authenticated = user as AuthenticatedUser
  if (typeof keyRow.id === 'string') authenticated._apiKeyId = keyRow.id
  if (typeof keyRow.scopes === 'string') authenticated._apiKeyScopes = keyRow.scopes
  if (typeof keyRow.plan === 'string' && keyRow.plan in PLAN_LIMITS && user.role !== 'owner') { authenticated._apiKeyPlan = keyRow.plan; authenticated.plan = keyRow.plan }
  try {
    const lastUsed = typeof keyRow.last_used_at === 'number' ? keyRow.last_used_at : 0
    if (now - lastUsed > 60000) await env.DB.prepare('UPDATE api_keys SET last_used_at=?, last_used_ip=?, use_count=COALESCE(use_count,0)+1 WHERE id=?').bind(now, (request.headers.get('cf-connecting-ip') ?? '').slice(0, 120), keyRow.id).run().catch(() => {})
  } catch {}
  return authenticated
}

async function audit(env: Env, actorId: string, action: string, targetType: string, targetId: string, detail = ''): Promise<void> {
  try { await env.DB.prepare('INSERT INTO owner_audit_log (id,actor_id,action,target_type,target_id,detail,created_at) VALUES (?,?,?,?,?,?,?)').bind(uid(), actorId, action, targetType, targetId, detail.slice(0, 500), Date.now()).run() } catch {}
}

async function recordLogin(env: Env, userId: string, method: string, request: Request): Promise<void> {
  try { await env.DB.prepare('INSERT INTO login_events (id,user_id,method,ip,user_agent,created_at) VALUES (?,?,?,?,?,?)').bind(uid(), userId, method, (request.headers.get('cf-connecting-ip') ?? '').slice(0, 120), (request.headers.get('user-agent') ?? '').slice(0, 200), Date.now()).run() } catch {}
}

type TicketRow = { id: string; requester_id: string; store_id: string | null; order_id: string | null; category: string; subject: string; status: string; priority: string; assignee_id: string | null; created_at: number; updated_at: number; last_message_at: number; resolved_at: number | null; purge_due_at: number | null; closed_at: number | null }

async function purgeTicketAttachments(env: Env, ticketId: string): Promise<number> {
  const rows = await env.DB.prepare("SELECT id, storage_key FROM support_attachments WHERE ticket_id=? AND status='attached'").bind(ticketId).all<{ id: string; storage_key: string }>().catch(() => null)
  if (!rows) return 0
  let purged = 0
  for (const row of rows.results) {
    try {
      await ticketFiles(env).delete(row.storage_key)
      await env.DB.prepare("UPDATE support_attachments SET status='purged', storage_key='' WHERE id=?").bind(row.id).run()
      purged++
    } catch {}
  }
  return purged
}

async function closeTicketWithPurge(env: Env, ticketId: string, actorId: string): Promise<void> {
  const now = Date.now()
  await env.DB.prepare("UPDATE support_tickets SET status='closed', closed_at=?, purge_due_at=NULL, updated_at=? WHERE id=? AND status<>'closed'").bind(now, now, ticketId).run()
  const purged = await purgeTicketAttachments(env, ticketId).catch(() => 0)
  await audit(env, actorId, 'ticket.closed_purge', 'ticket', ticketId, `${purged} files purged`)
}

const TICKET_RESOLVE_WINDOW_MS = 48 * 3600000

export async function runMaintenanceSweeps(env: Env): Promise<void> {
  const now = Date.now()
  try { await env.DB.prepare('DELETE FROM web_sessions WHERE expires_at <= ?').bind(now).run() } catch {}
  try { await env.DB.prepare('DELETE FROM discord_login_codes WHERE expires_at <= ?').bind(now).run() } catch {}
  try {
    await env.DB.prepare("UPDATE store_stock SET claimed_order_id=NULL, claimed_at=NULL WHERE claimed_order_id IN (SELECT id FROM store_orders WHERE status='pending' AND expires_at<?)").bind(now).run()
    await env.DB.prepare("UPDATE store_orders SET status='expired' WHERE status='pending' AND expires_at<?").bind(now).run()
  } catch {}
  try {
    const due = await env.DB.prepare("SELECT id FROM support_tickets WHERE status='resolved' AND purge_due_at IS NOT NULL AND purge_due_at<=? LIMIT 50").bind(now).all<{ id: string }>()
    for (const row of due.results) await closeTicketWithPurge(env, row.id, 'system')
  } catch {}
  try {
    const orphans = await env.DB.prepare("SELECT id, storage_key FROM support_attachments WHERE status='pending' AND created_at<? LIMIT 100").bind(now - 86400000).all<{ id: string; storage_key: string }>()
    for (const row of orphans.results) {
      await ticketFiles(env).delete(row.storage_key).catch(() => {})
      await env.DB.prepare('DELETE FROM support_attachments WHERE id=?').bind(row.id).run()
    }
  } catch {}
  try {
    const dormant = await env.DB.prepare("SELECT id FROM support_tickets WHERE status IN ('open','pending') AND last_message_at<? LIMIT 50").bind(now - 180 * 86400000).all<{ id: string }>()
    for (const row of dormant.results) await closeTicketWithPurge(env, row.id, 'system')
  } catch {}
}

const OWNER_PERMISSIONS = ['users.view', 'users.create', 'users.edit', 'users.delete', 'plans.assign', 'plans.catalog', 'keys.generate', 'keys.revoke', 'keys.extend', 'projects.view_all', 'projects.delete_any', 'stores.moderate', 'purchases.decide', 'updates.publish', 'messages.view', 'audit.view', 'audit.export', 'settings.manage', 'tickets.view_all', 'tickets.reply', 'sessions.manage', 'security.ban', 'discord.manage', 'flags.manage', 'danger.reset'] as const

function keyAllowsOwner(user: AuthenticatedUser): boolean {
  return !user._apiKeyScopes || user._apiKeyScopes.split(',').map(value => value.trim()).includes('owner')
}

function apiKeyAllows(user: AuthenticatedUser, needed: string): boolean {
  if (!user._apiKeyScopes) return true
  const scopes = user._apiKeyScopes.split(',').map(value => value.trim()).filter(Boolean)
  return scopes.includes('owner') || scopes.includes('workspace') || scopes.includes(needed)
}

type ProjectEntitlement = { name: string; premiumOnly?: boolean }

function parseEntitlements(raw: string | undefined): ProjectEntitlement[] {
  try {
    const parsed: unknown = JSON.parse(raw ?? '[]')
    if (!Array.isArray(parsed)) return []
    const out: ProjectEntitlement[] = []
    for (const item of parsed) {
      if (typeof item === 'string' && /^[a-z0-9_-]{1,40}$/i.test(item)) out.push({ name: item })
      else if (item && typeof item === 'object' && typeof (item as { name?: unknown }).name === 'string' && /^[a-z0-9_-]{1,40}$/i.test((item as { name: string }).name)) out.push({ name: (item as { name: string }).name, premiumOnly: (item as { premiumOnly?: unknown }).premiumOnly === true })
      if (out.length >= 50) break
    }
    return out
  } catch { return [] }
}

function parseRemoteConfig(raw: string | undefined): Record<string, string | number | boolean> {
  try {
    const parsed: unknown = JSON.parse(raw ?? '{}')
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const out: Record<string, string | number | boolean> = {}
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (!/^[a-z0-9_.-]{1,64}$/i.test(key)) continue
      if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') out[key] = value
      if (Object.keys(out).length >= 100) break
    }
    return out
  } catch { return {} }
}

async function hasOwnerPermission(env: Env, user: AuthenticatedUser, permission: string): Promise<boolean> {
  if (!keyAllowsOwner(user)) return false
  if (isOwner(user, env)) return true
  try {
    const grant = await env.DB.prepare('SELECT permissions, expires_at FROM admin_grants WHERE user_id=?').bind(user.id).first<{ permissions: string; expires_at: number | null }>()
    if (!grant) return false
    if (typeof grant.expires_at === 'number' && grant.expires_at <= Date.now()) return false
    const parsed: unknown = JSON.parse(grant.permissions)
    return Array.isArray(parsed) && parsed.includes(permission)
  } catch { return false }
}

function ownerRoutePermission(path: string): string | null {
  if (path === '/api/owner/stores' || path === '/api/owner/stores/status' || path === '/api/owner/products/remove') return 'stores.moderate'
  if (path === '/api/owner/moderation-log' || path === '/api/owner/audit-log') return 'audit.view'
  if (path.startsWith('/api/owner/purchase-requests')) return 'purchases.decide'
  if (path === '/api/owner/assign-plan' || path.startsWith('/api/owner/promos')) return 'plans.assign'
  if (path === '/api/owner/generate-key') return 'keys.generate'
  if (path === '/api/owner/api-keys' || path === '/api/owner/api-keys/revoke') return path.endsWith('/revoke') ? 'keys.revoke' : 'keys.generate'
  if (path === '/api/owner/api-keys/extend' || path === '/api/owner/extend-key') return 'keys.extend'
  if (path.startsWith('/api/owner/messages')) return 'messages.view'
  if (path === '/api/owner/link-discord' || path === '/api/owner/update-user' || path === '/api/owner/reset-password' || path === '/api/owner/users/suspend' || path === '/api/owner/users/rotate-key' || path === '/api/owner/users/reset-2fa' || path === '/api/owner/users') return 'users.edit'
  if (path === '/api/owner/create-user' || path === '/api/owner/service-accounts') return 'users.create'
  if (path === '/api/owner/delete-user') return 'users.delete'
  if (path === '/api/owner/users/reset-workspace' || path === '/api/owner/reset-all-hwids' || path === '/api/owner/users/reset-usage' || path === '/api/owner/reset-all-usage') return 'danger.reset'
  if (path === '/api/owner/usage') return 'users.view'
  if (path === '/api/owner/sharing-flags') return 'projects.view_all'
  if (path === '/api/owner/sharing-flags/action') return 'security.ban'
  if (path.startsWith('/api/owner/updates')) return 'updates.publish'
  if (path.startsWith('/api/owner/admin-grants')) return 'settings.manage'
  if (path === '/api/owner/bans' || path.startsWith('/api/owner/bans/')) return 'security.ban'
  if (path === '/api/owner/flags' || path === '/api/owner/maintenance') return 'flags.manage'
  if (path === '/api/owner/plan-prices') return 'plans.catalog'
  if (path === '/api/owner/users/revoke-sessions') return 'sessions.manage'
  if (path === '/api/owner/unlink-discord') return 'discord.manage'
  if (path === '/api/owner/audit-export') return 'audit.export'
  return null
}

function envOwnerIds(env: Env): string[] {
  return (env.OWNER_DISCORD_ID ?? '').split(',').map(value => value.trim()).filter(Boolean)
}

function isEnvOwner(env: Env, discordId: string | null | undefined): boolean {
  return !!discordId && envOwnerIds(env).includes(discordId)
}

function isOwner(user: User, env: Env): boolean {
  return user.role === 'owner' || isEnvOwner(env, user.discord_id)
}

async function bodyJson(request: Request): Promise<Record<string, unknown>> {
  try { const value = await request.json(); return value && typeof value === 'object' ? value as Record<string, unknown> : {} } catch { return {} }
}

function allowedOrigin(request: Request, env: Env): string {
  const origin = request.headers.get('origin') ?? ''
  if (env.ALLOWED_ORIGIN && origin && env.ALLOWED_ORIGIN.split(',').map(value => value.trim()).includes(origin)) return origin
  return ''
}

function securityHeaders(headers: Headers, request: Request, env: Env): void {
  const origin = allowedOrigin(request, env)
  if (origin) headers.set('access-control-allow-origin', origin)
  else headers.delete('access-control-allow-origin')
  headers.set('vary', 'Origin')
  headers.set('x-content-type-options', 'nosniff')
  headers.set('x-frame-options', 'DENY')
  headers.set('referrer-policy', 'no-referrer')
  headers.set('strict-transport-security', 'max-age=63072000; includeSubDomains; preload')
  headers.set('permissions-policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()')
  headers.set('cross-origin-opener-policy', 'same-origin')
  headers.set('cache-control', 'no-store')
  let pagePath = ''
  try { pagePath = new URL(request.url).pathname } catch {}
  const isHtmlPage = pagePath.startsWith('/get/') || pagePath === '/getkey' || pagePath.startsWith('/getkey/') || pagePath.startsWith('/hub/') || pagePath.startsWith('/key/')
  headers.set('content-security-policy', isHtmlPage
    ? "default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; img-src 'self' data: blob:; font-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"
    : "default-src 'none'; frame-ancestors 'none'; base-uri 'none'")
}

async function secure(response: Response, request: Request, env: Env): Promise<Response> {
  const headers = new Headers(response.headers)
  securityHeaders(headers, request, env)
  return new Response(response.status === 204 || response.status === 205 || response.status === 304 ? null : response.body, { status: response.status, statusText: response.statusText, headers })
}

let statusCache: { at: number; database: string; cache: string } | null = null

export class RateLimiter {
  private chain: Promise<unknown> = Promise.resolve()
  constructor(private readonly state: DurableObjectState) {}
  async fetch(request: Request): Promise<Response> {
    const body = await request.json().catch(() => null) as { key?: string; limit?: number; windowSeconds?: number; checks?: Array<{ key?: unknown; limit?: unknown; windowSeconds?: unknown }> } | null
    const rawChecks = Array.isArray(body?.checks) && body.checks.length > 0
      ? body.checks.slice(0, 10)
      : [{ key: body?.key, limit: body?.limit, windowSeconds: body?.windowSeconds }]
    const checks = rawChecks.map(check => ({
      key: typeof check?.key === 'string' && check.key ? check.key.slice(0, 200) : 'unknown',
      limit: typeof check?.limit === 'number' && check.limit > 0 ? Math.floor(check.limit) : 1,
      windowSeconds: typeof check?.windowSeconds === 'number' && check.windowSeconds > 0 ? Math.floor(check.windowSeconds) : 60,
    }))
    const run = async (): Promise<{ results: boolean[]; alarmAt: number }> => {
      const now = Date.now()
      const results: boolean[] = []
      let alarmAt = now
      for (const check of checks) {
        alarmAt = Math.max(alarmAt, now + check.windowSeconds * 1000)
        const stored = await this.state.storage.get<{ count: number; resetAt: number }>(check.key)
        if (!stored || stored.resetAt <= now) {
          await this.state.storage.put(check.key, { count: 1, resetAt: now + check.windowSeconds * 1000 })
          results.push(true)
          continue
        }
        if (stored.count >= check.limit) {
          results.push(false)
          break
        }
        await this.state.storage.put(check.key, { count: stored.count + 1, resetAt: stored.resetAt })
        results.push(true)
      }
      return { results, alarmAt }
    }
    const task = this.chain.then(run, run)
    this.chain = task.catch(() => false)
    const outcome = await task.catch(() => null)
    if (outcome === null) return Response.json({ allowed: false }, { status: 503 })
    await this.state.storage.setAlarm(outcome.alarmAt).catch(() => {})
    if (Array.isArray(body?.checks) && body.checks.length > 0) return Response.json({ results: outcome.results })
    return Response.json({ allowed: outcome.results[0] ?? false })
  }
  async alarm(): Promise<void> {
    await this.state.storage.deleteAll()
  }
}

async function rateLimit(env: Env, scope: string, request: Request, limit: number, windowSeconds: number, identity?: string): Promise<boolean> {
  const ip = request.headers.get('cf-connecting-ip') ?? 'unknown'
  const bucket = Math.floor(Date.now() / 1000 / windowSeconds)
  const subject = identity ?? ip
  const key = `rate:${scope}:${subject}:${bucket}`
  if (env.RATE_LIMITER) {
    try {
      const stub = env.RATE_LIMITER.get(env.RATE_LIMITER.idFromName(`${scope}:${subject}`))
      const response = await stub.fetch('https://rate-limit/check', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ key, limit, windowSeconds }),
      })
      const data = await response.json().catch(() => null) as { allowed?: unknown } | null
      if (typeof data?.allowed === 'boolean') return data.allowed
      return false
    } catch {
      return false
    }
  }
  const current = Number(await env.KV.get(key) ?? '0')
  if (current >= limit) return false
  await env.KV.put(key, String(current + 1), { expirationTtl: windowSeconds + 10 })
  return true
}

type RateCheck = { scope: string; limit: number; windowSeconds: number; identity?: string }

async function rateLimitIpGroup(env: Env, request: Request, checks: RateCheck[]): Promise<boolean[]> {
  const ip = request.headers.get('cf-connecting-ip') ?? 'unknown'
  const prepared = checks.map(check => ({
    ...check,
    key: `rate:${check.scope}:${check.identity ?? ip}:${Math.floor(Date.now() / 1000 / check.windowSeconds)}`,
  }))
  if (env.RATE_LIMITER) {
    try {
      const stub = env.RATE_LIMITER.get(env.RATE_LIMITER.idFromName(`ip:${ip}`))
      const response = await stub.fetch('https://rate-limit/check', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ checks: prepared.map(check => ({ key: check.key, limit: check.limit, windowSeconds: check.windowSeconds })) }),
      })
      const data = await response.json().catch(() => null) as { results?: unknown } | null
      if (Array.isArray(data?.results)) {
        const results = data.results.map(value => value === true)
        while (results.length < checks.length) results.push(false)
        return results
      }
      return checks.map(() => false)
    } catch {
      return checks.map(() => false)
    }
  }
  const results: boolean[] = []
  for (const check of prepared) {
    const current = Number(await env.KV.get(check.key) ?? '0')
    if (current >= check.limit) { results.push(false); break }
    await env.KV.put(check.key, String(current + 1), { expirationTtl: check.windowSeconds + 10 })
    results.push(true)
  }
  while (results.length < checks.length) results.push(false)
  return results
}

function discordAvatar(id: string, hash?: string | null): string {
  if (hash) return `https://cdn.discordapp.com/avatars/${id}/${hash}.${hash.startsWith('a_') ? 'gif' : 'png'}`
  let index = 0
  try { index = Number((BigInt(id) >> 22n) % 6n) } catch { index = 0 }
  return `https://cdn.discordapp.com/embed/avatars/${index}.png`
}

function withAvatar<T extends User>(user: T): T & { avatar: string } {
  return { ...user, avatar: user.discord_id ? discordAvatar(user.discord_id, user.avatar_hash) : '' }
}

function isBlockedWebhookHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/\.$/, '').replace(/^\[|\]$/g, '')
  if (h === '' || h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal') || h.endsWith('.lan') || h.endsWith('.home.arpa')) return true
  if (h === 'metadata' || h === 'metadata.google.internal' || h === '169.254.169.254' || h === '::ffff:169.254.169.254') return true
  if (/^127\./.test(h) || /^10\./.test(h) || /^192\.168\./.test(h) || /^169\.254\./.test(h) || /^0\./.test(h)) return true
  if (/^172\.(1[6-9]|2[0-9]|3[0-1])\./.test(h)) return true
  if (/^100\.(6[4-9]|[7-9][0-9]|1[0-1][0-9]|12[0-7])\./.test(h)) return true
  if (h === '::1' || h === '::' || /^::ffff:/i.test(h) || /^fe80:/i.test(h) || /^f[cd][0-9a-f]{2}:/i.test(h)) return true
  if (/^::ffff:127\./i.test(h) || /^::ffff:10\./i.test(h) || /^::ffff:192\.168\./i.test(h) || /^::ffff:169\.254\./i.test(h) || /^::ffff:172\./i.test(h)) return true
  return false
}

function safeWebhookUrl(raw: string): URL | null {
  let u: URL
  try { u = new URL(raw) } catch { return null }
  if (u.protocol !== 'https:') return null
  if (u.username || u.password) return null
  if (!u.hostname) return null
  if (isBlockedWebhookHost(u.hostname)) return null
  if (u.port !== '' && u.port !== '443') return null
  return u
}

function equalTime(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

async function verifyProof(challenge: { seed: string; difficulty: number; ip: string; createdAt: number }, nonce: string, ip: string): Promise<boolean> {
  if (!Number.isInteger(challenge.difficulty) || challenge.difficulty < 4 || challenge.difficulty > 24) return false
  if (!/^\d{1,12}$/.test(nonce)) return false
  if (!challenge.ip || challenge.ip !== ip) return false
  if (!Number.isFinite(challenge.createdAt) || Date.now() - challenge.createdAt > 120000) return false
  const hash = await sha256hex(`${challenge.seed}|${nonce}|${ip}`)
  return hash.startsWith('0'.repeat(challenge.difficulty))
}

async function requireVerify(request: Request, env: Env): Promise<boolean> {
  if (env.REQUIRE_VERIFY === 'false') return true
  const token = request.headers.get('x-verify-token') ?? ''
  if (!token || token.length > 512) return false
  const parts = token.split('.')
  if (parts.length !== 2) return false
  const expected = await signData(parts[0]!, env.SIGNING_SECRET)
  if (!equalTime(parts[1]!, expected)) return false
  const fields = parts[0]!.split('|')
  const ip = request.headers.get('cf-connecting-ip') ?? 'unknown'
  if (fields[0] !== 'verify' || fields.length !== 4 || fields[3] !== ip) return false
  const expiry = Number(fields[2])
  if (!Number.isFinite(expiry) || expiry <= Date.now() || expiry - Date.now() > 600000) return false
  return true
}

async function recordCheckEvent(env: Env, lookup: { keyValue: string; projectId: string; scriptId: string; keyId: string; status: string; placeId: string; reason?: string; hwid?: string; ip?: string }): Promise<void> {
  try {
    let { projectId, keyId } = lookup
    if (!projectId && lookup.keyValue) {
      const row = await env.DB.prepare('SELECT id, project_id FROM keys WHERE value=?').bind(lookup.keyValue).first<{ id: string; project_id: string }>()
      if (row) { projectId = row.project_id; keyId = row.id }
    }
    await env.DB.prepare('INSERT INTO key_check_events (id,project_id,script_id,key_id,status,reason,hwid,ip,place_id,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
      .bind(uid(), projectId, lookup.scriptId, keyId, lookup.status, lookup.reason ?? '', lookup.hwid ?? '', lookup.ip ?? '', Number(lookup.placeId) || 0, Date.now()).run()
  } catch {}
}

async function noteSharingSignal(env: Env, keyRow: KeyRow | undefined | null, reason: string): Promise<void> {
  if (!keyRow?.id || keyRow.is_test) return
  try {
    const since = Date.now() - 86400000
    const devices = await env.DB.prepare("SELECT COUNT(DISTINCT hwid) AS c FROM key_check_events WHERE key_id=? AND created_at>=? AND hwid<>''").bind(keyRow.id, since).first<{ c: number }>()
    const weight = reason === 'HWID_MISMATCH' ? 2 : 1
    const threshold = 6
    const detail = `${reason} from ${Number(devices?.c ?? 0)} device(s) in 24h`
    await env.DB.prepare('UPDATE keys SET sharing_score=COALESCE(sharing_score,0)+?, flag_reason=CASE WHEN COALESCE(sharing_score,0)+?>=? THEN ? ELSE flag_reason END, flagged_at=CASE WHEN COALESCE(sharing_score,0)+?>=? THEN COALESCE(flagged_at,?) ELSE flagged_at END WHERE id=?')
      .bind(weight, weight, threshold, detail, weight, threshold, Date.now(), keyRow.id).run()
  } catch {}
}

async function pendingJourneyMessages(env: Env, keyRow: KeyRow): Promise<string[]> {
  try {
    const journeys = await env.DB.prepare('SELECT * FROM lifecycle_journeys WHERE project_id=? AND enabled=1 ORDER BY created_at ASC LIMIT 20').bind(keyRow.project_id).all<{ id: string; trigger_type: string; message: string }>()
    const now = Date.now()
    const messages: string[] = []
    for (const journey of journeys.results) {
      const already = await env.DB.prepare('SELECT journey_id FROM journey_sends WHERE journey_id=? AND key_id=?').bind(journey.id, keyRow.id).first<{ journey_id: string }>()
      if (already) continue
      let matches = false
      if (journey.trigger_type === 'first_login') {
        const prior = await env.DB.prepare("SELECT id FROM key_check_events WHERE key_id=? AND status='ACTIVE' AND created_at<? LIMIT 1").bind(keyRow.id, now - 3600000).first<{ id: string }>()
        matches = !prior
      } else if (journey.trigger_type === 'expiry_soon') {
        matches = keyRow.expires_at !== null && keyRow.expires_at > now && keyRow.expires_at <= now + 3 * 86400000
      } else if (journey.trigger_type === 'inactive_7d') {
        const last = await env.DB.prepare("SELECT created_at FROM key_check_events WHERE key_id=? AND status='ACTIVE' ORDER BY created_at DESC LIMIT 1").bind(keyRow.id).first<{ created_at: number }>()
        matches = !!last && last.created_at < now - 7 * 86400000
      }
      if (!matches) continue
      await env.DB.prepare('INSERT INTO journey_sends (journey_id,key_id,sent_at) VALUES (?,?,?) ON CONFLICT(journey_id,key_id) DO NOTHING').bind(journey.id, keyRow.id, now).run()
      if (journey.message) messages.push(journey.message)
      void emitWebhook(env, keyRow.project_id, 'journey.sent', { keyId: keyRow.id, journeyId: journey.id, trigger: journey.trigger_type }, true)
    }
    return messages
  } catch { return [] }
}

function isAllowedExternalKeyUrl(value: string): boolean {
  let url: URL
  try { url = new URL(value) } catch { return false }
  if (url.protocol !== 'https:' || url.username || url.password) return false
  const host = url.hostname.toLowerCase()
  if (!host || host === 'localhost') return false
  const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/)
  if (ipv4) {
    const a = Number(ipv4[1])
    const b = Number(ipv4[2])
    if (a === 0 || a === 10 || a === 127 || a >= 224) return false
    if (a === 100 && b >= 64 && b <= 127) return false
    if (a === 169 && b === 254) return false
    if (a === 172 && b >= 16 && b <= 31) return false
    if (a === 192 && b === 168) return false
  }
  if (host.includes(':') && (host === '::1' || host.startsWith('fe80:') || host.startsWith('fc') || host.startsWith('fd'))) return false
  return true
}

async function verifyExternalKey(env: Env, projectId: string, payload: { key: string; hwid: string; scriptId: string; placeId: string; ip: string }): Promise<{ valid: boolean; expiresAt: number | null; hwid: string } | null> {
  const integration = await projectIntegration(env, projectId, 'ExternalKeySystem')
  if (!integration || !integration.token || !isAllowedExternalKeyUrl(integration.token)) return null
  const body = JSON.stringify(payload)
  const headers: Record<string, string> = { 'content-type': 'application/json' }
  if (integration.secret) headers['x-luacentrix-signature'] = await signData(body, integration.secret)
  try {
    const response = await fetch(integration.token, { method: 'POST', headers, body, redirect: 'error', signal: AbortSignal.timeout(5000) })
    const raw = (await response.text().catch(() => '')).slice(0, 8192)
    if (!raw) return null
    try {
      const parsed = JSON.parse(raw) as Record<string, unknown>
      const expiresValue = parsed.expires_at ?? parsed.expiresAt
      const expiresAt = typeof expiresValue === 'number' && Number.isFinite(expiresValue) ? expiresValue : null
      const externalHwid = typeof parsed.hwid === 'string' ? parsed.hwid.slice(0, 60) : ''
      if (typeof parsed.valid === 'boolean') return { valid: parsed.valid, expiresAt, hwid: externalHwid }
      if (typeof parsed.status === 'string') return { valid: parsed.status === 'ACTIVE', expiresAt, hwid: externalHwid }
      if (typeof parsed.ok === 'boolean') return { valid: parsed.ok, expiresAt, hwid: externalHwid }
    } catch {}
    const trimmed = raw.trim()
    if (trimmed.startsWith('ACTIVE')) return { valid: true, expiresAt: null, hwid: '' }
    if (trimmed.startsWith('DENIED') || trimmed === 'false') return { valid: false, expiresAt: null, hwid: '' }
    return null
  } catch {
    return null
  }
}

async function keyCheck(request: Request, env: Env, plain: boolean, bodyParams?: Record<string, unknown>, heartbeat = false, configOnly = false): Promise<Response> {
  const url = new URL(request.url)
  const param = (name: string) => typeof bodyParams?.[name] === 'string' ? bodyParams[name] as string : url.searchParams.get(name) ?? ''
  const ip = request.headers.get('cf-connecting-ip') ?? 'unknown'
  const keyValue = param('key')
  const scriptId = param('scriptid')
  const ipResults = await rateLimitIpGroup(env, request, [
    { scope: 'keycheck', limit: 60, windowSeconds: 60 },
    { scope: 'keyip', limit: 240, windowSeconds: 3600 },
    { scope: 'keyattempt', limit: 30, windowSeconds: 300, identity: keyValue },
  ])
  if (ipResults[0] === false || ipResults[1] === false) { await recordCheckEvent(env, { keyValue, projectId: '', scriptId, keyId: '', status: 'RATE_LIMITED', placeId: param('placeid') }); return plain ? text('DENIED|0|', 429) : json({ status: 'DENIED', signature: '' }, 429) }
  if (ipResults[2] === false) { await recordCheckEvent(env, { keyValue, projectId: '', scriptId, keyId: '', status: 'RATE_LIMITED', placeId: param('placeid') }); return plain ? text('DENIED|0|', 429) : json({ status: 'DENIED', signature: '' }, 429) }
  const rawHwid = param('hwid')
  const hwid = validateText(rawHwid, 60, true).replace(/[\r\n|:=&]/g, '')
  const provided = hwid && hwid !== 'unknown'
  try {
    const banQuery = provided
      ? env.DB.prepare('SELECT kind FROM bans WHERE (kind=\'ip\' AND value=?) OR (kind=\'hwid\' AND value=?) LIMIT 1').bind(ip, hwid)
      : env.DB.prepare('SELECT kind FROM bans WHERE kind=\'ip\' AND value=? LIMIT 1').bind(ip)
    const banned = await banQuery.first<{ kind: string }>()
    if (banned) return plain ? text('DENIED|0|') : json({ status: 'DENIED', signature: '', reason: 'BANNED' })
  } catch {}
  let keyRow = await env.DB.prepare('SELECT * FROM keys WHERE value=?').bind(keyValue).first<KeyRow>()
  const placeId = param('placeid')
  let maxSessions = 1
  let projectEntitlements: ProjectEntitlement[] = []
  let projectConfig: Record<string, string | number | boolean> = {}
  let projectConfigVersion = 1
  let scriptVersionId = 'head'
  const deny = async (reason = 'DENIED'): Promise<Response> => {
    if (reason === 'HWID_MISMATCH' || reason === 'SESSION_LIMIT') await noteSharingSignal(env, keyRow, reason)
    if (!keyRow?.is_test) await recordCheckEvent(env, { keyValue, projectId: keyRow?.project_id ?? '', scriptId, keyId: keyRow?.id ?? '', status: 'DENIED', reason, hwid, ip, placeId })
    return plain ? text('DENIED|0|') : json({ status: 'DENIED', signature: '', reason })
  }
  if (scriptId) {
    const externalScript = await env.DB.prepare('SELECT * FROM scripts WHERE id=?').bind(scriptId).first<ScriptRow>()
    if (externalScript && externalScript.enabled) {
      const external = await verifyExternalKey(env, externalScript.project_id, { key: keyValue, hwid, scriptId, placeId, ip })
      if (external?.valid) {
        if (!keyRow) {
          await env.DB.prepare('INSERT INTO keys (id,project_id,value,status,created_at,expires_at,note,hwid,last_reset_at,executions,plan) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
            .bind(uid(), externalScript.project_id, keyValue, 'active', Date.now(), external.expiresAt, 'external', external.hwid || (provided ? hwid : null), null, 0, 'Starter').run()
          keyRow = await env.DB.prepare('SELECT * FROM keys WHERE value=?').bind(keyValue).first<KeyRow>()
        } else if (keyRow.project_id === externalScript.project_id) {
          await env.DB.prepare("UPDATE keys SET status='active', expires_at=COALESCE(?, expires_at), hwid=COALESCE(NULLIF(?, ''), hwid) WHERE id=?").bind(external.expiresAt, external.hwid, keyRow.id).run()
          keyRow = await env.DB.prepare('SELECT * FROM keys WHERE value=?').bind(keyValue).first<KeyRow>()
        }
      } else if (external && !external.valid) {
        if (keyRow && keyRow.project_id === externalScript.project_id) {
          await env.DB.prepare("UPDATE keys SET status='revoked' WHERE id=?").bind(keyRow.id).run()
          keyRow = { ...keyRow, status: 'revoked' }
        }
        return deny('EXTERNAL_DENIED')
      }
    }
  }
  if (!keyRow) return deny('KEY_NOT_FOUND')
  if (keyRow.status !== 'active') return deny(keyRow.status === 'paused' ? 'PAUSED' : keyRow.status === 'banned' ? 'BANNED' : 'KEY_INACTIVE')
  if (keyRow.frozen_until && keyRow.frozen_until > Date.now()) return deny('FROZEN')
  if (keyRow.expires_at !== null && keyRow.expires_at <= Date.now()) return deny('EXPIRED')
  if (scriptId) {
    const script = await env.DB.prepare('SELECT * FROM scripts WHERE id=?').bind(scriptId).first<ScriptRow>()
    if (!script || !script.enabled || script.project_id !== keyRow.project_id) return deny('SCRIPT_NOT_FOUND')
    const project = await env.DB.prepare('SELECT place_ids, max_sessions, entitlements, remote_config, remote_config_version FROM projects WHERE id=?').bind(script.project_id).first<{ place_ids: string; max_sessions?: number; entitlements?: string; remote_config?: string; remote_config_version?: number }>()
    const allowed = parsePlaceIds(project?.place_ids ?? '')
    if (allowed.length && !allowed.includes(Number(placeId))) return deny('PLACE_NOT_ALLOWED')
    const cap = Number(project?.max_sessions ?? 1)
    maxSessions = Number.isFinite(cap) ? Math.min(10, Math.max(1, Math.floor(cap))) : 1
    projectEntitlements = parseEntitlements(project?.entitlements)
    projectConfig = parseRemoteConfig(project?.remote_config)
    projectConfigVersion = Number.isFinite(Number(project?.remote_config_version)) ? Number(project?.remote_config_version) : 1
    scriptVersionId = (await selectScriptVersion(script, keyRow.id)).versionId
  }
  if (keyRow.hwid) {
    if (!provided || !equalTime(keyRow.hwid, hwid)) return deny('HWID_MISMATCH')
  } else {
    if (!provided) return deny('HWID_REQUIRED')
    await env.DB.prepare('UPDATE keys SET hwid=? WHERE id=?').bind(hwid, keyRow.id).run()
  }
  if (!configOnly) try {
    const nowMs = Date.now()
    const freshAfter = nowMs - 300000
    const existingSession = await env.DB.prepare('SELECT id FROM key_sessions WHERE key_id=? AND script_id=? AND hwid=? AND ended_at IS NULL AND last_seen_at>=? ORDER BY last_seen_at DESC LIMIT 1')
      .bind(keyRow.id, scriptId, hwid, freshAfter).first<{ id: string }>()
    if (heartbeat) {
      if (!existingSession) return deny('SESSION_ENDED')
      await env.DB.prepare('UPDATE key_sessions SET last_seen_at=?, ip=?, place_id=? WHERE id=?').bind(nowMs, ip, Number(placeId) || 0, existingSession.id).run()
    } else if (existingSession) {
      await env.DB.prepare('UPDATE key_sessions SET last_seen_at=?, ip=?, place_id=? WHERE id=?').bind(nowMs, ip, Number(placeId) || 0, existingSession.id).run()
    } else {
      const counted = await env.DB.prepare('SELECT COUNT(*) AS c FROM key_sessions WHERE key_id=? AND ended_at IS NULL AND last_seen_at>=?').bind(keyRow.id, freshAfter).first<{ c: number }>()
      const activeCount = Number(counted?.c ?? 0)
      if (activeCount >= maxSessions) return deny('SESSION_LIMIT')
      const username = validateText(param('username'), 64, true).replace(/[\r\n|]/g, '')
      const executor = validateText(param('executor'), 64, true).replace(/[\r\n|]/g, '')
      await env.DB.prepare('INSERT INTO key_sessions (id,key_id,project_id,script_id,hwid,ip,place_id,username,executor,started_at,last_seen_at,ended_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,NULL)')
        .bind(uid(), keyRow.id, keyRow.project_id, scriptId, hwid, ip, Number(placeId) || 0, username, executor, nowMs, nowMs).run()
    }
  } catch {}
  if (!configOnly) await env.DB.prepare('UPDATE keys SET executions=executions+1 WHERE id=?').bind(keyRow.id).run()
  const authExpire = keyRow.expires_at ?? 0
  const bucket = Math.floor(Date.now() / 600000) * 600000
  const session = `${keyRow.id}|${scriptId}|${authExpire}|${bucket}|${ip}|${hwid}|${placeId}|${bucket + 600000}`
  const sessionSignature = await signData(session, env.SIGNING_SECRET)
  const token = Buffer.from(`${session}|${sessionSignature}`).toString('base64url')
  if (!configOnly) void emitWebhook(env, keyRow.project_id, 'key.verified', { keyId: keyRow.id, projectId: keyRow.project_id, scriptId, ip })
  if (!configOnly && !keyRow.is_test) await recordCheckEvent(env, { keyValue, projectId: keyRow.project_id, scriptId, keyId: keyRow.id, status: 'ACTIVE', reason: 'ACTIVE', hwid, ip, placeId })
  const tierName = keyRow.plan === 'Free' ? 'free' : 'premium'
  const features = projectEntitlements.filter(item => !item.premiumOnly || tierName === 'premium').map(item => item.name)
  return plain
    ? text(`ACTIVE|${authExpire}|${token}`, 200, { 'content-type': 'text/plain; charset=utf-8' })
    : json({ status: 'ACTIVE', auth_expire: authExpire, note: keyRow.note, tier: tierName, signature: sessionSignature, token, features, entitlements: features, config: projectConfig, configVersion: projectConfigVersion, scriptVersion: scriptVersionId, announcements: await pendingJourneyMessages(env, keyRow) })
}

type SessionStep = { id: string; session_id: string; step_index: number; provider: string; label: string; ad_link: string; target_link: string; status: string; ip: string; created_at: number; completed_at: number | null; opened_at?: number | null }

type CheckpointConfig = { label: string; provider?: string; providers?: string[]; url?: string; adLinks?: Record<string, string>; targetLink?: string; puid?: string; bypassToken?: string }

function parseCheckpoints(raw: string): CheckpointConfig[] {
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter((item): item is CheckpointConfig => !!item && typeof item === 'object' && typeof (item as { label?: unknown }).label === 'string').slice(0, 4)
  } catch { return [] }
}

async function sessionSteps(env: Env, sessionId: string): Promise<SessionStep[]> {
  const result = await env.DB.prepare('SELECT * FROM reward_session_steps WHERE session_id=? ORDER BY step_index').bind(sessionId).all<SessionStep>()
  return result.results
}

async function stepToken(env: Env, sessionId: string, index: number): Promise<string> {
  const payload = `${sessionId}|${index}`
  return `${payload}.${await signData(payload, env.SIGNING_SECRET)}`
}

async function validStepToken(env: Env, token: string): Promise<{ sessionId: string; index: number } | null> {
  const parts = token.split('.')
  if (parts.length !== 2) return null
  const expected = await signData(parts[0]!, env.SIGNING_SECRET)
  if (!equalTime(parts[1]!, expected)) return null
  const fields = parts[0]!.split('|')
  const index = Number(fields[1])
  if (fields.length !== 2 || !fields[0] || !Number.isInteger(index) || index < 0) return null
  return { sessionId: fields[0]!, index }
}

async function emitWebhook(env: Env, projectId: string, event: string, data: Record<string, unknown>, force = false): Promise<string> {
  const hook = await projectWebhook(env, projectId)
  if (!hook) return 'skipped'
  if (!force && !hook.events.split(',').map(value => value.trim()).includes(event)) return 'skipped'
  const at = Date.now()
  let payloadObject: Record<string, unknown>
  if (hook.template === 'discord') {
    const lines = Object.entries(data).map(([key, value]) => `${key}: ${typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' ? value : JSON.stringify(value)}`).join('\n').slice(0, 1000)
    payloadObject = { embeds: [{ title: `LuaCentrix — ${event}`, description: lines || 'No details', timestamp: new Date(at).toISOString() }] }
  } else if (hook.template === 'slack') {
    payloadObject = { text: `LuaCentrix ${event}: ${JSON.stringify(data).slice(0, 500)}` }
  } else {
    payloadObject = { event, at, data }
  }
  const payload = JSON.stringify(payloadObject)
  const signature = hook.secret ? await signData(payload, hook.secret) : ''
  let status = 'failed'
  const target = safeWebhookUrl(hook.url)
  try {
    if (target) {
      const response = await fetch(target.toString(), { method: 'POST', headers: { 'content-type': 'application/json', 'x-luacentrix-signature': signature }, body: payload, redirect: 'error', signal: AbortSignal.timeout(8000) })
      status = response.ok ? 'delivered' : 'failed'
    }
  } catch { status = 'failed' }
  await env.DB.prepare('INSERT INTO webhook_deliveries (id,user_id,event,payload,status,created_at) VALUES (?,?,?,?,?,?)').bind(uid(), projectId, event, payload, status, Date.now()).run()
  return status
}

async function completeRewardStep(env: Env, sessionId: string, index: number, ip: string, checkIp = false): Promise<string | null> {
  const session = await env.DB.prepare('SELECT id,status,ip FROM reward_sessions WHERE id=?').bind(sessionId).first<{ id: string; status: string; ip: string }>()
  if (!session || session.status !== 'pending') return null
  if (checkIp && session.ip && session.ip !== ip) return null
  const steps = await sessionSteps(env, sessionId)
  const target = steps.find(step => step.step_index === index)
  if (!target) return null
  if (target.status !== 'completed') {
    await env.DB.prepare('UPDATE reward_session_steps SET status=?,completed_at=?,ip=? WHERE id=?').bind('completed', Date.now(), ip, target.id).run()
  }
  const freshSteps = await sessionSteps(env, sessionId)
  if (freshSteps.some(step => step.status !== 'completed')) return null
  return issueRewardKey(env, sessionId)
}

async function completeProviderStep(env: Env, sessionId: string, provider: string): Promise<string | null> {
  const steps = await sessionSteps(env, sessionId)
  const step = steps.find(item => item.status === 'pending' && item.provider === provider) ?? steps.find(item => item.status === 'pending')
  if (!step) return issueRewardKey(env, sessionId)
  return completeRewardStep(env, sessionId, step.step_index, '', false)
}

async function issueRewardKey(env: Env, sessionId: string): Promise<string | null> {
  const session = await env.DB.prepare('SELECT * FROM reward_sessions WHERE id=?').bind(sessionId).first<{ id: string; project_id: string; owner_id: string; status: string }>()
  if (!session || session.status !== 'pending') return null
  const steps = await sessionSteps(env, sessionId)
  if (steps.length && steps.some(step => step.status !== 'completed')) return null
  const project = await env.DB.prepare('SELECT * FROM projects WHERE id=?').bind(session.project_id).first<Project>()
  if (!project) return null
  let boundHwid: string | null = null
  try {
    const row = await env.DB.prepare('SELECT hwid FROM reward_sessions WHERE id=?').bind(sessionId).first<{ hwid: string | null }>()
    boundHwid = row?.hwid || null
  } catch {}
  if (!boundHwid) return null
  const value = secretForProject(project)
  await env.DB.batch([
    env.DB.prepare('INSERT INTO keys (id,project_id,value,status,created_at,expires_at,note,hwid,last_reset_at,executions,plan) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
      .bind(uid(), project.id, value, 'active', Date.now(), Date.now() + Math.round(project.reward_hours * 3600000), 'Reward key', boundHwid, null, 0, 'Starter'),
    env.DB.prepare('UPDATE reward_sessions SET status=?, completed_at=?, key_value=? WHERE id=?').bind('completed', Date.now(), value, sessionId),
  ])
  return value
}

async function tryCreateLootLocker(env: Env, projectId: string, label: string, target: string, tier: number, tasks: number): Promise<{ url: string; id: string } | null> {
  const integration = await projectIntegration(env, projectId, 'LootLabs')
  if (!integration?.token) return null
  const response = await fetch('https://creators.lootlabs.gg/api/public/content_locker', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${integration.token}` },
    body: JSON.stringify({ title: label.slice(0, 30), url: target, tier_id: tier, number_of_tasks: tasks }),
  })
  if (!response.ok) return null
  const data = await response.json() as { type?: string; message?: { loot_url?: string; short?: string } }
  if (data.type === 'error' || typeof data.message?.loot_url !== 'string') return null
  if (!data.message.loot_url.startsWith('https://')) return null
  return { url: data.message.loot_url, id: data.message.short ?? uid() }
}

async function encryptLootLabsTarget(env: Env, projectId: string, target: string): Promise<string> {
  const integration = await projectIntegration(env, projectId, 'LootLabs')
  if (!integration?.token) return ''
  const response = await fetch('https://creators.lootlabs.gg/api/public/url_encryptor', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${integration.token}` },
    body: JSON.stringify({ destination_url: target, api_token: integration.token }),
  })
  if (!response.ok) return ''
  const data = await response.json() as { type?: string; message?: string }
  return data.type === 'error' || typeof data.message !== 'string' ? '' : data.message
}

async function verifyLootLabsPostback(env: Env, url: URL): Promise<{ clickId: string; uniqueId: string; ip: string } | null> {
  const clickId = url.searchParams.get('click_id') ?? ''
  const uniqueId = url.searchParams.get('unique_id') ?? ''
  if (!clickId || !uniqueId) return null
  const inserted = await env.DB.prepare('INSERT OR IGNORE INTO lootlabs_clicks (unique_id, click_id, created_at) VALUES (?,?,?)').bind(uniqueId, clickId, Date.now()).run() as { meta?: { changes?: number } }
  if ((inserted?.meta?.changes ?? 1) === 0) return null
  return { clickId, uniqueId, ip: url.searchParams.get('ip') ?? '' }
}

async function verifyLinkvertise(request: Request, env: Env, projectId: string): Promise<boolean> {
  const hash = new URL(request.url).searchParams.get('hash') ?? ''
  if (!hash || !/^[a-f0-9]{64}$/i.test(hash)) return false
  const integration = await projectIntegration(env, projectId, 'Linkvertise')
  if (!integration?.token) return false
  const response = await fetch(`https://publisher.linkvertise.com/api/v1/anti_bypassing?token=${encodeURIComponent(integration.token)}&hash=${encodeURIComponent(hash)}`, { method: 'POST' })
  if (!response.ok) return false
  const result = (await response.text()).trim().toUpperCase()
  return result === 'TRUE' || result === '1'
}

async function createRewardSession(env: Env, userId: string, projectId: string, provider: string, request: Request): Promise<{ id: string } | null> {
  const project = await env.DB.prepare('SELECT id,checkpoints,lootlabs_tier,lootlabs_tasks FROM projects WHERE id=? AND owner_id=?').bind(projectId, userId).first<{ id: string; checkpoints: string; lootlabs_tier: number; lootlabs_tasks: number }>()
  if (!project) return null
  const id = uid()
  const ip = request.headers.get('cf-connecting-ip') ?? ''
  const configured = parseCheckpoints(project.checkpoints)
  const checkpoints = configured.length ? configured : [{ label: 'Checkpoint 1', providers: [provider] }]
  const created = Date.now()
  const inserts = [env.DB.prepare('INSERT INTO reward_sessions (id,project_id,owner_id,provider,status,ip,created_at) VALUES (?,?,?,?,?,?,?)')
    .bind(id, projectId, userId, provider, 'pending', ip, created)]
  const origin = new URL(request.url).origin
  for (const [index, checkpoint] of checkpoints.entries()) {
    const selected = checkpoint.providers?.includes(provider) ? provider : checkpoint.providers?.[0] ?? checkpoint.provider ?? provider
    let adLink = checkpoint.adLinks?.[selected] ?? (selected === checkpoint.provider ? checkpoint.url ?? '' : '')
    const target = checkpoint.targetLink ?? `${origin}/go/${hashToken(`${projectId}|${index}`)}`
    if (selected === 'LootLabs' && !adLink) {
      const locker = await tryCreateLootLocker(env, projectId, checkpoint.label, target, project.lootlabs_tier ?? 1, project.lootlabs_tasks ?? 3)
      if (locker) {
        adLink = locker.url
        adLink += `&puid=${encodeURIComponent(checkpoint.puid || id)}`
        const encrypted = await encryptLootLabsTarget(env, projectId, target)
        if (encrypted) adLink += `&data=${encodeURIComponent(encrypted)}`
      }
    }
    inserts.push(env.DB.prepare('INSERT INTO reward_session_steps (id,session_id,step_index,provider,label,ad_link,target_link,status,ip,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
      .bind(uid(), id, index, selected, checkpoint.label, adLink, target, 'pending', '', created))
  }
  await env.DB.batch(inserts)
  return { id }
}

async function resolveTargetSession(env: Env, token: string, ip: string): Promise<{ sessionId: string; projectId: string; stepIndex: number; provider: string } | null> {
  const session = await env.DB.prepare("SELECT id,project_id FROM reward_sessions WHERE ip=? AND status='pending' ORDER BY created_at DESC LIMIT 1").bind(ip).first<{ id: string; project_id: string }>()
  if (!session) return null
  const steps = await sessionSteps(env, session.id)
  const step = steps.find(item => item.status === 'pending' && hashToken(`${session.project_id}|${item.step_index}`) === token)
  if (!step) return null
  return { sessionId: session.id, projectId: session.project_id, stepIndex: step.step_index, provider: step.provider }
}

async function loaderGateMode(env: Env, project: Project): Promise<'verify' | 'open'> {
  if (project.key_system_enabled !== 0) return 'verify'
  const row = await env.DB.prepare("SELECT enabled FROM project_integrations WHERE project_id=? AND provider='ExternalKeySystem'").bind(project.id).first<{ enabled: number }>()
  return row?.enabled === 1 ? 'verify' : 'open'
}

async function customKeyUiVersion(env: Env, projectId: string): Promise<number | null> {
  try {
    const row = await env.DB.prepare('SELECT updated_at FROM project_keyuis WHERE project_id=?').bind(projectId).first<{ updated_at: number }>()
    return row?.updated_at ?? null
  } catch { return null }
}

const KEY_UI_DEFAULTS = { title: 'Enter your key', description: 'Paste your key below and press Redeem to continue.', placeholder: '', getKeyButtonText: 'Get Key', redeemButtonText: 'Check Key' }

function keyUiIconUrl(origin: string, project: { id: string; key_ui_icon?: string; key_ui_icon_updated_at?: number | null }): string {
  return project.key_ui_icon && project.key_ui_icon_updated_at ? `${origin}/keyui-icon/${project.id}?v=${project.key_ui_icon_updated_at}` : ''
}

const KEY_UI_ICON_MAX_BYTES = 1048576

function iconDataUrlInfo(value: string): { mime: string; ext: string; bytes: Uint8Array } | null {
  if (value.length > 1400000) return null
  const match = /^data:image\/(png|jpeg|jpg|webp|gif|svg\+xml);base64,([A-Za-z0-9+/=]+)$/.exec(value)
  if (!match) return null
  const kind = match[1]!
  let bytes: Uint8Array
  try { bytes = Uint8Array.from(atob(match[2]!), char => char.charCodeAt(0)) } catch { return null }
  if (bytes.length === 0 || bytes.length > KEY_UI_ICON_MAX_BYTES) return null
  const mime = kind === 'jpg' ? 'jpeg' : kind
  const ascii = (start: number, end: number) => String.fromCharCode(...bytes.slice(start, end))
  let valid = false
  if (mime === 'png') valid = bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47
  else if (mime === 'jpeg') valid = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
  else if (mime === 'webp') valid = bytes.length > 12 && ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP'
  else if (mime === 'gif') valid = ascii(0, 4) === 'GIF8'
  else if (mime === 'svg+xml') {
    const svgText = new TextDecoder().decode(bytes).trim().toLowerCase()
    valid = (svgText.startsWith('<svg') || svgText.startsWith('<?xml')) && !svgText.includes('<script')
  }
  if (!valid) return null
  const ext = mime === 'jpeg' ? 'jpg' : mime === 'svg+xml' ? 'svg' : mime
  return { mime: `image/${mime}`, ext, bytes }
}

function checkpointProviders(checkpoints: CheckpointConfig[]): string[] {
  const names = new Set<string>()
  for (const checkpoint of checkpoints) {
    const list = checkpoint.providers?.length ? checkpoint.providers : [checkpoint.provider ?? 'Custom']
    for (const provider of list) {
      if (provider === 'Linkvertise' || provider === 'LootLabs' || provider === 'Custom') names.add(provider)
    }
  }
  return [...names]
}

function keyUiSettings(project: Project): { enabled: boolean; title: string; description: string; placeholder: string; getKeyButtonText: string; redeemButtonText: string; iconUpdatedAt: number | null; hasIcon: boolean } {
  return {
    enabled: project.key_ui_enabled !== 0,
    title: project.key_ui_title?.trim() ? project.key_ui_title : KEY_UI_DEFAULTS.title,
    description: project.key_ui_desc?.trim() ? project.key_ui_desc : KEY_UI_DEFAULTS.description,
    placeholder: project.key_ui_placeholder?.trim() ? project.key_ui_placeholder : `${projectKeyPrefix(project)}_key_...`,
    getKeyButtonText: project.key_ui_get_button?.trim() ? project.key_ui_get_button : KEY_UI_DEFAULTS.getKeyButtonText,
    redeemButtonText: project.key_ui_redeem_button?.trim() ? project.key_ui_redeem_button : KEY_UI_DEFAULTS.redeemButtonText,
    iconUpdatedAt: project.key_ui_icon_updated_at ?? null,
    hasIcon: !!project.key_ui_icon,
  }
}

function buildKeyUiConfigLua(base: string, project: Project, scriptId: string): string {
  const settings = keyUiSettings(project)
  const entries: Array<[string, string]> = [
    ['Base', base],
    ['CentrixUIUrl', `${base}/lib/centrixui.luau`],
    ['ProjectId', project.id],
    ['ScriptId', scriptId],
    ['Title', settings.title],
    ['SubTitle', project.name],
    ['Description', settings.description],
    ['Placeholder', settings.placeholder],
    ['RedeemLabel', 'Key'],
    ['RedeemButtonText', settings.redeemButtonText],
    ['GetKeyButtonText', settings.getKeyButtonText],
    ['CancelButtonText', 'Cancel'],
  ]
  if (parseCheckpoints(project.checkpoints).length) entries.push(['GetKeyUrl', `${base}/getkey/${project.id}`])
  const iconInfo = settings.hasIcon ? iconDataUrlInfo(project.key_ui_icon ?? '') : null
  if (iconInfo && iconInfo.ext !== 'svg' && settings.iconUpdatedAt) {
    entries.push(['IconUrl', `${base}/keyui-icon/${project.id}?v=${settings.iconUpdatedAt}`])
    entries.push(['IconVersion', String(settings.iconUpdatedAt)])
    entries.push(['IconExt', iconInfo.ext])
  }
  return `{${entries.map(([key, value]) => `${key}="${escapeLuaString(value)}"`).join(',')}}`
}

function projectKeyPrefix(project: { key_prefix?: string | null }): string {
  const raw = (project.key_prefix ?? '').trim()
  return /^[A-Za-z0-9_-]{2,20}$/.test(raw) ? raw : 'lc'
}

function secretForProject(project: { key_prefix?: string | null }): string {
  const prefix = projectKeyPrefix(project)
  return secret(prefix === 'lc' ? 'lc_key' : prefix)
}

function buildLoader(base: string, ids: string[], placeIds: string, projectId = '', channel = '', options: { gateMode?: 'verify' | 'open'; customKeyUiVersion?: number | null; defaultKeyUiVersion?: string | null; keyUiConfigLua?: string } = {}): string {
  const channelSuffix = channel === 'beta' ? '.."&channel=beta"' : ''
  const places = parsePlaceIds(placeIds)
  const list = ids.slice(0, 50).map(id => `"${escapeLuaString(id)}"`).join(',')
  const placeBlock = places.length
    ? `local PLACE_IDS={${places.join(',')}}\nlocal allowed=false\nfor _,id in ipairs(PLACE_IDS) do if game.PlaceId==id then allowed=true break end end\nif not allowed then game:GetService("Players").LocalPlayer:Kick("Game not supported") return end\n`
    : ''
  const core = `
local PlayersSvc = game:GetService("Players")
local HttpSvc = game:GetService("HttpService")
local clonerefFn = cloneref
local LC = { version = "1.0.0", projectId = "${escapeLuaString(projectId)}", scriptIds = IDS, _scriptId = IDS[1], _status = status, _expiry = expiry }
local serviceCache = {}
LC.service = setmetatable({}, { __index = function(_, k)
  if serviceCache[k] then return serviceCache[k] end
  local s = game:GetService(k)
  if type(clonerefFn) == "function" then local ok, c = pcall(clonerefFn, s); if ok and c then s = c end end
  serviceCache[k] = s
  return s
end })
local function lcUsername()
  local n = "Unknown"
  pcall(function() local p = PlayersSvc.LocalPlayer; if p then n = p.Name end end)
  return tostring(n)
end
local function lcExecutor()
  local v = "Unknown"
  pcall(function() if identifyexecutor then v = tostring(identifyexecutor()) end end)
  return v
end
local function lcSend(payload)
  local ok, body = pcall(function() return HttpSvc:JSONEncode(payload) end)
  if not ok then
    payload.extra = nil
    ok, body = pcall(function() return HttpSvc:JSONEncode(payload) end)
    if not ok then return false end
  end
  if pcall(function() game:HttpPost(BASE .. "/api/script/report", body) end) then return true end
  return pcall(function()
    HttpSvc:RequestAsync({ Url = BASE .. "/api/script/report", Method = "POST", Headers = { ["Content-Type"] = "application/json" }, Body = body })
  end)
end
function LC.reportBug(title, message, extra)
  local tb = ""
  pcall(function() tb = debug.traceback("", 2) or "" end)
  local ln = tostring(message or ""):match(":(%d+):")
  local lineInfo = ln and (tostring(LC._scriptId or "") .. ":" .. ln) or ""
  return lcSend({
    key = KEY, hwid = hwid, scriptid = tostring(LC._scriptId or IDS[1] or ""), token = tostring(token or ""),
    username = lcUsername(), placeId = game.PlaceId, executor = lcExecutor(),
    title = tostring(title or "Bug report"), message = tostring(message or ""), traceback = tostring(tb), lineInfo = lineInfo, extra = extra,
  })
end
local function lcHandler(err)
  local msg = tostring(err)
  local tb = ""
  pcall(function() tb = debug.traceback(msg, 2) or "" end)
  LC.reportBug("Runtime error", #tb > #msg and tb or msg)
  return msg
end
function LC.call(fn, ...)
  return xpcall(fn, lcHandler, ...)
end
function LC.run(fn, ...)
  local args = { ... }
  task.spawn(function() LC.call(fn, unpack(args)) end)
end
function LC.wrap(fn)
  return function(...) return LC.call(fn, ...) end
end
function LC.keyStatus() return LC._status end
function LC.hasFeature(name) for _,f in ipairs(LC._features or {}) do if f==name then return true end end return false end
function LC.config(key, fallback) local v=(LC._config or {})[key]; if v==nil then return fallback end return v end
function LC.configVersion() return LC._configVersion or 1 end
pcall(function() local cfg=game:HttpGet(BASE.."/api/key/config?key="..KEY.."&scriptid="..IDS[1].."&hwid="..hwid.."&placeid="..tostring(game.PlaceId)); local decoded=HttpSvc:JSONDecode(tostring(cfg)); if type(decoded)=="table" and decoded.status=="ACTIVE" then LC._features=decoded.features or {}; LC._config=decoded.config or {}; LC._configVersion=decoded.configVersion or 1; LC._scriptVersion=decoded.scriptVersion; LC._announcements=decoded.announcements or {} end end)
function LC.expiry() return tonumber(LC._expiry) end
function LC.rewardSteps()
  local raw = getgenv().LuaCentrixRewardSteps
  if type(raw) == "table" then return raw end
  local ok, decoded = pcall(function() return HttpSvc:JSONDecode(tostring(raw or "{}")) end)
  if ok and type(decoded) == "table" then return decoded end
  return { completed = 0, total = 0, steps = {} }
end
getgenv().LuaCentrix = LC
getgenv().LC = LC
`
  const gateMode = options.gateMode === 'open' ? 'open' : 'verify'
  const uiPath = options.customKeyUiVersion ? `/keyui/${escapeLuaString(projectId)}?v=${options.customKeyUiVersion}` : null
  const embeddedUi = !options.customKeyUiVersion && !!options.defaultKeyUiVersion
  const uiConfigBlock = options.keyUiConfigLua ? `getgenv().LuaCentrixKeyUiConfig=${options.keyUiConfigLua}\n` : ''
  const uiRunner = options.customKeyUiVersion ? `${uiConfigBlock}local fetchDone=false
task.spawn(function()
warn("[LuaCentrix] downloading key UI")
local ok,src=pcall(function() return game:HttpGet(BASE.."${uiPath}") end)
fetchDone=true
if not ok or type(src)~="string" or src=="" then getgenv().LuaCentrixKeyUiError="could not download key UI" return end
warn("[LuaCentrix] key UI downloaded ("..tostring(#src).." bytes)")
local fn,loadErr=loadstring(src,"keyui")
if not fn then getgenv().LuaCentrixKeyUiError=tostring(loadErr) return end
local uiOk,uiErr=pcall(fn)
if not uiOk then getgenv().LuaCentrixKeyUiError=tostring(uiErr) end
end)
task.spawn(function()
local w=0
while not fetchDone and not getgenv().LuaCentrixKeyUiError and w<15 do task.wait(0.25) w=w+0.25 end
if not fetchDone and not getgenv().LuaCentrixKeyUiError then getgenv().LuaCentrixKeyUiError="could not download key UI (timeout)" end
end)
` : embeddedUi ? `task.spawn(function()
local uiOk,uiErr=pcall(function()
${uiConfigBlock}${KEYUI_TEMPLATE}
end)
if not uiOk then getgenv().LuaCentrixKeyUiError=tostring(uiErr) end
end)
` : ''
  const uiBlock = (uiPath || embeddedUi) ? `local presetKey=tostring((getgenv and getgenv().LuaCentrixKey) or ""):gsub("^%s+",""):gsub("%s+$","")
if presetKey=="" then
getgenv().LuaCentrixKeyReady=nil
getgenv().LuaCentrixKeyCancelled=nil
getgenv().LuaCentrixKeyUiError=nil
${uiRunner}warn("[LuaCentrix] waiting up to 10 minutes for key entry")
local waited=0
while not getgenv().LuaCentrixKeyReady and not getgenv().LuaCentrixKeyCancelled and not getgenv().LuaCentrixKeyUiError and waited<600 do
task.wait(0.25)
waited=waited+0.25
end
if getgenv().LuaCentrixKeyUiError then error("LuaCentrix: key UI failed: "..tostring(getgenv().LuaCentrixKeyUiError),0) end
if getgenv().LuaCentrixKeyCancelled then error("LuaCentrix: key entry cancelled",0) end
if not getgenv().LuaCentrixKeyReady then error("LuaCentrix: key UI timed out",0) end
getgenv().LuaCentrixKeyReady=nil
getgenv().LuaCentrixKeyCancelled=nil
getgenv().LuaCentrixKeyUiError=nil
getgenv().LuaCentrixKeyUiConfig=nil
else
warn("[LuaCentrix] preset key found, skipping key UI")
end
` : ''
  const verifyBlock = gateMode === 'verify' ? 'local response=game:HttpGet(BASE.."/api/key/verify?key="..KEY.."&scriptid="..IDS[1].."&hwid="..hwid.."&placeid="..tostring(game.PlaceId))\nlocal status,expiry,token=tostring(response):match("^([^|]+)|([^|]+)|(.+)$")\nif status~="ACTIVE" then error("LuaCentrix: "..tostring(status),0) end\nif not token or #token<16 then error("LuaCentrix: invalid session",0) end\npcall(function() getgenv().LuaCentrixRewardSteps=game:HttpGet(BASE.."/api/key/checkpoints?key="..KEY) end)\n' : 'local status,expiry,token="open",0,""\n'
  const heartbeatBlock = gateMode === 'verify' ? `task.spawn(function() while true do task.wait(90); local hb=game:HttpGet(BASE.."/api/key/heartbeat?format=json&key="..KEY.."&scriptid="..IDS[1].."&hwid="..hwid.."&placeid="..tostring(game.PlaceId)); local ok,decoded=pcall(function() return HttpSvc:JSONDecode(tostring(hb)) end); if not ok or type(decoded)~="table" or decoded.status~="ACTIVE" then PlayersSvc.LocalPlayer:Kick("LuaCentrix: access denied") return end; if decoded.token then token=decoded.token end; LC._status=decoded.status; LC._expiry=decoded.auth_expire; if decoded.scriptVersion and LC._scriptVersion and decoded.scriptVersion~=LC._scriptVersion then LC._scriptVersion=decoded.scriptVersion; local payload=game:HttpGet(BASE.."/p/"..tostring(LC._scriptId or IDS[1]).."?token="..token.."&hwid="..hwid.."&placeid="..tostring(game.PlaceId)); if payload~="${DENIED_SOURCE}" then else local fn,loadErr=loadstring(payload,LC._scriptId); if fn then LC.call(fn) else LC.reportBug("Load error",tostring(loadErr)) end end end end end)\n` : ''
  const payloadExpr = gateMode === 'verify' ? 'BASE.."/p/"..id.."?token="..token.."&hwid="..hwid.."&placeid="..tostring(game.PlaceId)' : 'BASE.."/p/"..id.."?hwid="..hwid.."&placeid="..tostring(game.PlaceId)'
  return `local BASE="${escapeLuaString(base)}"\nlocal IDS={${list}}\n${placeBlock}${uiBlock}local KEY=getgenv and getgenv().LuaCentrixKey or ""${gateMode === 'verify' ? 'if tostring(KEY)=="" then error("LuaCentrix: set getgenv().LuaCentrixKey to your key",0) end\n' : ''}local hwid="unknown"\npcall(function() local s=game:GetService("RbxAnalyticsService") if s and s.GetClientId then hwid=tostring(s:GetClientId()) end end)\n${verifyBlock}${core}\n${heartbeatBlock}for _,id in ipairs(IDS) do\nLC._scriptId=id\nlocal payload=game:HttpGet(${payloadExpr}${channelSuffix})\nif payload=="${DENIED_SOURCE}" then error("LuaCentrix: access denied",0) end\nlocal fn, loadErr = loadstring(payload, id)\nif fn then LC.call(fn) else LC.reportBug("Load error", tostring(loadErr)) end\nend\n`
}

function buildHubPage(projectId: string): string {
  const payload = JSON.stringify({ projectId }).replace(/</g, '\\u003c')
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Hub</title><style>body{font-family:system-ui,sans-serif;background:#0b0b0f;color:#f2f2f5;margin:0;padding:24px 16px}main{max-width:640px;margin:0 auto}h1{font-size:24px}h2{font-size:17px;margin-top:28px}input,button,select,textarea{width:100%;box-sizing:border-box;padding:12px;border-radius:10px;font-size:16px;margin-top:8px}input,select,textarea{background:#17171f;color:#fff;border:1px solid #2c2c38}button{background:#6d5bff;color:#fff;border:0;cursor:pointer;font-weight:600}button:disabled{opacity:.5}.card{background:#14141c;border:1px solid #23232f;border-radius:14px;padding:16px;margin-top:12px}code{display:block;background:#0b0b0f;border:1px solid #23232f;border-radius:8px;padding:10px;overflow-x:auto;white-space:pre;margin:8px 0}.muted{color:#9a9aa8;font-size:14px}.stars{color:#ffb02e;letter-spacing:2px}</style></head><body><main><h1 id="title">Loading hub…</h1><p class="muted" id="stats"></p><h2>Scripts</h2><label class="muted" for="key">Your key (for loader snippets)</label><input id="key" type="password" autocomplete="off" spellcheck="false" placeholder="lc_key_..."><div id="scripts"></div><h2>Reviews</h2><div id="reviews"></div><h2>Write a verified review</h2><p class="muted">Only keys that ran a script in the last 30 days can review. One review per key — submitting again updates it.</p><label class="muted" for="rkey">Key</label><input id="rkey" type="password" autocomplete="off" spellcheck="false"><label class="muted" for="rname">Display name (optional)</label><input id="rname" type="text" maxlength="40" autocomplete="off"><label class="muted" for="rrating">Rating</label><select id="rrating"><option value="5">5 stars</option><option value="4">4 stars</option><option value="3">3 stars</option><option value="2">2 stars</option><option value="1">1 star</option></select><label class="muted" for="rbody">Review</label><textarea id="rbody" rows="3" maxlength="500"></textarea><button id="send" type="button">Submit review</button><p class="muted" id="msg" role="status" aria-live="polite"></p></main><script>const DATA=${payload};const byId=function(id){return document.getElementById(id)};function el(tag,cls,text){const n=document.createElement(tag);if(cls)n.className=cls;if(text!==undefined)n.textContent=text;return n}function stars(n){return '★'.repeat(n)+'☆'.repeat(5-n)}async function load(){try{const r=await fetch('/api/hub/'+DATA.projectId);const d=await r.json();if(!r.ok||!d.project){byId('title').textContent='Hub not found';return}document.title=d.project.name+' hub';byId('title').textContent=d.project.name;byId('stats').textContent=d.stats.activeKeys+' active keys · '+d.stats.executions+' executions · '+d.stats.checks30d+' checks in 30 days'+(d.stats.reviewCount?' · '+d.stats.averageRating.toFixed(1)+' average from '+d.stats.reviewCount+' reviews':'');const scriptsEl=byId('scripts');scriptsEl.textContent='';const key=byId('key').value.trim();d.scripts.forEach(function(s){const card=el('div','card');card.appendChild(el('strong',null,s.name));const loader=location.origin+'/l/'+s.id;card.appendChild(el('code',null,'getgenv().LuaCentrixKey = "'+(key||'YOUR_KEY')+'"\\nloadstring(game:HttpGet("'+loader+'"))()'));scriptsEl.appendChild(card)});const revEl=byId('reviews');revEl.textContent='';if(!d.reviews.length)revEl.appendChild(el('p','muted','No reviews yet.'));d.reviews.forEach(function(rv){const card=el('div','card');const head=el('div',null,(rv.reviewerName||'Verified buyer')+' — ');const st=el('span','stars',stars(rv.rating));head.appendChild(st);card.appendChild(head);card.appendChild(el('p',null,rv.body||''));card.appendChild(el('div','muted',new Date(rv.createdAt).toLocaleDateString()));revEl.appendChild(card)})}catch(_e){byId('title').textContent='Could not load this hub.'}}byId('key').addEventListener('input',function(){load()});byId('send').onclick=async function(){const btn=byId('send');btn.disabled=true;byId('msg').textContent='Submitting…';try{const r=await fetch('/api/hub/'+DATA.projectId+'/reviews',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({key:byId('rkey').value.trim(),name:byId('rname').value.trim(),rating:Number(byId('rrating').value),body:byId('rbody').value.trim()})});const d=await r.json();byId('msg').textContent=d.ok?'Review published. Thank you!':(d.error||d.reason||'Could not publish.');if(d.ok){byId('rbody').value='';await load()}}catch(_e){byId('msg').textContent='Could not reach the server.'}btn.disabled=false};load();</script></body></html>`
}

function buildKeyPortalPage(projectId: string, projectName: string, scripts: Array<{ id: string; name: string }>): string {
  const payload = JSON.stringify({ projectId, projectName, scripts }).replace(/</g, '\\u003c')
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Key portal</title><style>body{font-family:system-ui,sans-serif;background:#0b0b0f;color:#f2f2f5;margin:0;padding:24px 16px}main{max-width:560px;margin:0 auto}h1{font-size:22px}input,button{width:100%;box-sizing:border-box;padding:12px;border-radius:10px;font-size:16px}input{background:#17171f;color:#fff;border:1px solid #2c2c38}select{width:100%;box-sizing:border-box;padding:12px;border-radius:10px;font-size:16px;margin-top:10px;background:#17171f;color:#fff;border:1px solid #2c2c38}button{background:#6d5bff;color:#fff;border:0;margin-top:10px;cursor:pointer;font-weight:600}button:disabled{opacity:.5}.card{background:#14141c;border:1px solid #23232f;border-radius:14px;padding:16px;margin-top:16px}code{display:block;background:#0b0b0f;border:1px solid #23232f;border-radius:8px;padding:10px;overflow-x:auto;white-space:pre;margin:8px 0}.muted{color:#9a9aa8;font-size:14px}.row{display:flex;gap:8px}.row button{width:auto;padding:8px 12px}</style></head><body><main><h1></h1><p class="muted">Paste your key to see its status, expiry, and loaders for this project. Your key never leaves this page except for the status check.</p><label class="muted" for="key">Your key</label><input id="key" type="password" autocomplete="off" spellcheck="false" placeholder="lc_key_..."><button id="go" type="button">Check key</button><div id="out" role="status" aria-live="polite"></div><div id="scripts"></div></main><script>const DATA=${payload};document.querySelector('h1').textContent=DATA.projectName+' key portal';const out=document.getElementById('out');const scriptsEl=document.getElementById('scripts');const keyEl=document.getElementById('key');const go=document.getElementById('go');function el(tag,cls,text){const n=document.createElement(tag);if(cls)n.className=cls;if(text!==undefined)n.textContent=text;return n}function showScripts(key){scriptsEl.textContent='';DATA.scripts.forEach(function(s){const card=el('div','card');card.appendChild(el('strong',null,s.name));const loader=location.origin+'/l/'+s.id;const snippet='getgenv().LuaCentrixKey = "'+key+'"\\nloadstring(game:HttpGet("'+loader+'"))()';const code=el('code',null,snippet);card.appendChild(code);const row=el('div','row');const copy=el('button',null,'Copy snippet');copy.type='button';copy.onclick=async function(){try{await navigator.clipboard.writeText(snippet);copy.textContent='Copied'}catch(_e){copy.textContent='Copy failed'}};row.appendChild(copy);card.appendChild(row);scriptsEl.appendChild(card)})}go.onclick=async function(){const key=keyEl.value.trim();if(!key){out.textContent='Paste your key first.';return}go.disabled=true;out.textContent='Checking…';scriptsEl.textContent='';try{const r=await fetch('/api/key/status',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({key:key,projectId:DATA.projectId})});const d=await r.json();out.textContent='';const card=el('div','card');card.appendChild(el('strong',null,'Status: '+d.status));if(d.status==='ACTIVE'){if(d.expiresAt)card.appendChild(el('div','muted','Expires '+new Date(d.expiresAt).toLocaleString()));else card.appendChild(el('div','muted','Never expires'));card.appendChild(el('div','muted','Device: '+(d.bound?'Bound to one device':'Not bound yet — binds on first use')));card.appendChild(el('div','muted','Executions: '+(d.executions||0)));if(d.expiresAt){const sel=el('select');sel.setAttribute('aria-label','Freeze duration in days');[1,7,30].forEach(function(n){const o=el('option',null,'Freeze for '+n+' day'+(n>1?'s':''));o.value=String(n);sel.appendChild(o)});const fb=el('button',null,'Freeze key');fb.type='button';fb.onclick=async function(){fb.disabled=true;try{const r=await fetch('/api/key/freeze',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({key:key,days:Number(sel.value)})});const dd=await r.json();if(dd.ok){out.textContent='Key frozen until '+new Date(dd.frozenUntil).toLocaleString()+'. Its expiry was extended by the frozen time.';scriptsEl.textContent=''}else out.textContent=dd.reason||dd.error||'Could not freeze.'}catch(_e){out.textContent='Could not reach the server.'}fb.disabled=false};card.appendChild(sel);card.appendChild(fb)}out.appendChild(card);showScripts(key)}else{card.appendChild(el('div','muted',d.status==='EXPIRED'?'This key has expired. Ask the seller for a renewal.':d.status==='INVALID'?'Key not found. Check for typos.':'This key cannot be used right now. Contact the seller.'));if(d.status==='FROZEN'){card.appendChild(el('div','muted','Frozen until '+new Date(d.frozenUntil).toLocaleString()));const ub=el('button',null,'Unfreeze now');ub.type='button';ub.onclick=async function(){try{const r=await fetch('/api/key/unfreeze',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({key:key})});const dd=await r.json();out.textContent=dd.ok?'Key unfrozen.':(dd.reason||dd.error||'Could not unfreeze.');if(dd.ok)go.click()}catch(_e){out.textContent='Could not reach the server.'}};card.appendChild(ub)}out.appendChild(card)}}catch(_e){out.textContent='Could not reach the server. Try again.'}go.disabled=false};keyEl.addEventListener('keydown',function(e){if(e.key==='Enter')go.click()});</script></body></html>`
}

type StoreRow = { id: string; owner_id: string; slug: string; name: string; logo: string; currency: string; status: string; bank_info: string; stripe_secret_enc: string; stripe_webhook_secret_enc: string; paypal_client_id: string; paypal_secret_enc: string; paypal_webhook_id: string; slipok_key_enc: string; created_at: number }
type StoreProductRow = { id: string; store_id: string; project_id: string; type: string; title: string; description: string; price_minor: number; currency: string; image: string; fields_json: string; tier: string; duration_hours: number | null; active: number; sold_count: number; low_stock_threshold?: number; drop_start_at?: number | null; drop_end_at?: number | null; created_at: number }
type StoreOrderRow = { id: string; store_id: string; product_id: string; quantity: number; form_json: string; amount_minor: number; discount_minor?: number; currency: string; method: string; status: string; provider_order_id: string; provider_txn: string; slip_transref: string; delivered_enc: string; receipt_hash: string; expires_at: number; created_at: number; paid_at: number | null; delivered_at: number | null }
type CouponRow = { id: string; store_id: string; code: string; percent_off: number; fixed_off_minor: number; min_spend_minor: number; max_uses: number; used_count: number; active: number; expires_at: number | null; created_at: number }

async function logModeration(env: Env, actorId: string, action: string, targetType: string, targetId: string, reason: string): Promise<void> {
  try { await env.DB.prepare('INSERT INTO moderation_log (id,actor_id,action,target_type,target_id,reason,created_at) VALUES (?,?,?,?,?,?,?)').bind(uid(), actorId, action, targetType, targetId, reason.slice(0, 500), Date.now()).run() } catch {}
}

const RESERVED_SLUGS = new Set(['official', 'support', 'help', 'admin', 'lua-centrix', 'luacentrix', 'payment', 'payments', 'checkout', 'store', 'api', 'www', 'mail', 'billing', 'security', 'staff', 'team', 'owner', 'mine', 'update', 'products', 'stock', 'orders', 'webhook'])
const SENSITIVE_FIELD_KEY = /password|passwd|passcode|otp|pin|token|secret|cvv|card|ssn/
function isSafeImageValue(value: string): boolean {
  if (!value) return true
  if (/^data:image\/(png|jpeg|jpg|gif|webp|avif);base64,[A-Za-z0-9+/=]+$/.test(value)) return true
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && !url.username && !url.password
  } catch { return false }
}
function isRasterImageBytes(bytes: Uint8Array): boolean {
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return true
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return true
  if (bytes.length >= 12 && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) return true
  return false
}

type SlipInfo = { transRef: string; transRefHash: string; amountMinor: number; receiverDigits: string; slipAt: number }

function slipDeepValue(input: Record<string, unknown>, parts: string[]): unknown {
  let current: unknown = input
  for (const part of parts) {
    if (!current || typeof current !== 'object') return undefined
    current = (current as Record<string, unknown>)[part]
  }
  return current
}

async function verifySlipOk(apiKey: string, fileBytes: Uint8Array, fileName: string, mimeType = ''): Promise<Record<string, unknown> | null> {
  try {
    const upstream = new FormData()
    upstream.append('data', new File([fileBytes.buffer.slice(fileBytes.byteOffset, fileBytes.byteOffset + fileBytes.byteLength) as ArrayBuffer], fileName || 'slip.png', mimeType ? { type: mimeType } : undefined), fileName || 'slip.png')
    upstream.append('log', '')
    const response = await fetch('https://api.slipok.com/api/v1/transfer/check', { method: 'POST', headers: { 'x-authorization': apiKey }, body: upstream })
    const parsed = await response.json().catch(() => null) as { data?: Record<string, unknown> } | Record<string, unknown> | null
    if (!response.ok || !parsed || typeof parsed !== 'object') return null
    const data = (parsed as { data?: Record<string, unknown> }).data
    return data && typeof data === 'object' ? data : parsed as Record<string, unknown>
  } catch { return null }
}

async function parseSlipInfo(data: Record<string, unknown>): Promise<SlipInfo> {
  const amount = Number(slipDeepValue(data, ['amount']))
  const receiverAccount = String(slipDeepValue(data, ['receiver', 'account', 'value', 'accountNo']) ?? slipDeepValue(data, ['receiver', 'accountNo']) ?? '')
  const transRef = String(slipDeepValue(data, ['transRef']) ?? slipDeepValue(data, ['reference']) ?? '').trim()
  const dateRaw = slipDeepValue(data, ['dateTime']) ?? slipDeepValue(data, ['date']) ?? slipDeepValue(data, ['datetime'])
  const slipDate = typeof dateRaw === 'string' ? Date.parse(dateRaw) : NaN
  return {
    transRef,
    transRefHash: transRef ? await sha256hex(transRef) : '',
    amountMinor: Number.isFinite(amount) ? Math.round(amount * 100) : 0,
    receiverDigits: receiverAccount.replace(/\D/g, ''),
    slipAt: Number.isFinite(slipDate) ? slipDate : 0,
  }
}

function slipInfoProblem(info: SlipInfo, expectedAccount: string): string {
  if (!info.transRef) return 'Slip reference missing'
  if (info.amountMinor <= 0) return 'Slip amount could not be read'
  if (expectedAccount && info.receiverDigits && !info.receiverDigits.endsWith(expectedAccount)) return 'Slip receiver does not match the expected account'
  if (info.slipAt > Date.now() + 300000) return 'Slip date is in the future'
  if (info.slipAt && Date.now() - info.slipAt > 48 * 3600000) return 'Slip is older than 48 hours'
  return ''
}

async function recordSlipAttempt(env: Env, transRefHash: string, userId: string, contextType: string, contextId: string, ok: boolean, reason: string): Promise<void> {
  try {
    await env.DB.prepare('INSERT INTO slip_attempts (id,trans_ref_hash,user_id,context_type,context_id,ok,reason,created_at) VALUES (?,?,?,?,?,?,?,?)')
      .bind(uid(), transRefHash, userId, contextType, contextId, ok ? 1 : 0, reason.slice(0, 200), Date.now()).run()
  } catch {}
}

type SlipRow = { trans_ref_hash: string; status: string; consumed_by_type: string; consumed_by_id: string; reserved_until: number }

async function claimSlip(env: Env, info: SlipInfo, mode: 'reserve' | 'consume', contextType: string, contextId: string): Promise<string> {
  if (!info.transRefHash) return 'Slip reference missing'
  const now = Date.now()
  const receiverHash = info.receiverDigits ? await sha256hex(info.receiverDigits) : ''
  const reservedUntil = mode === 'reserve' ? 0 : now
  const inserted = await env.DB.prepare('INSERT INTO used_slips (trans_ref_hash,status,consumed_by_type,consumed_by_id,amount_minor,receiver_hash,slip_at,reserved_until,created_at) VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT(trans_ref_hash) DO NOTHING')
    .bind(info.transRefHash, mode === 'reserve' ? 'reserved' : 'consumed', contextType, contextId, info.amountMinor, receiverHash, info.slipAt, reservedUntil, now).run().catch(() => null) as { meta?: { changes?: number } } | null
  if (inserted?.meta?.changes !== 0) return ''
  const existing = await env.DB.prepare('SELECT trans_ref_hash,status,consumed_by_type,consumed_by_id,reserved_until FROM used_slips WHERE trans_ref_hash=?').bind(info.transRefHash).first<SlipRow>().catch(() => null)
  if (!existing) return ''
  if (existing.consumed_by_id === contextId && existing.consumed_by_type === contextType) return ''
  if (existing.status === 'consumed') return 'This slip was already used for another payment'
  if (existing.status === 'reserved' && (existing.reserved_until === 0 || existing.reserved_until > now)) return 'This slip is already being checked for another payment'
  if (existing.status === 'reserved' || existing.status === 'released') {
    const taken = await env.DB.prepare('UPDATE used_slips SET status=?,consumed_by_type=?,consumed_by_id=?,amount_minor=?,receiver_hash=?,slip_at=?,reserved_until=? WHERE trans_ref_hash=? AND (status=? OR (status=? AND reserved_until>0 AND reserved_until<?))')
      .bind(mode === 'reserve' ? 'reserved' : 'consumed', contextType, contextId, info.amountMinor, receiverHash, info.slipAt, reservedUntil, info.transRefHash, 'released', 'reserved', now).run().catch(() => null) as { meta?: { changes?: number } } | null
    if (taken?.meta?.changes !== 0) return ''
    return 'This slip was already used for another payment'
  }
  return 'This slip was already used for another payment'
}

async function releaseSlip(env: Env, transRefHash: string, contextId: string): Promise<void> {
  if (!transRefHash) return
  await env.DB.prepare("UPDATE used_slips SET status='released', reserved_until=0 WHERE trans_ref_hash=? AND consumed_by_id=? AND status='reserved'")
    .bind(transRefHash, contextId).run().catch(() => {})
}

async function consumeSlipReservation(env: Env, transRefHash: string, contextId: string): Promise<string> {
  if (!transRefHash) return ''
  const updated = await env.DB.prepare("UPDATE used_slips SET status='consumed' WHERE trans_ref_hash=? AND consumed_by_id=? AND status='reserved'")
    .bind(transRefHash, contextId).run().catch(() => null) as { meta?: { changes?: number } } | null
  if (updated?.meta?.changes !== 0) return ''
  const existing = await env.DB.prepare('SELECT trans_ref_hash,status,consumed_by_type,consumed_by_id,reserved_until FROM used_slips WHERE trans_ref_hash=?').bind(transRefHash).first<SlipRow>().catch(() => null)
  if (!existing) return ''
  if (existing.consumed_by_id === contextId && existing.consumed_by_type === 'plan_purchase') return ''
  return 'This slip was already used for another payment'
}

async function fulfillStoreOrder(env: Env, orderId: string): Promise<string[] | null> {
  const order = await env.DB.prepare('SELECT * FROM store_orders WHERE id=?').bind(orderId).first<StoreOrderRow>()
  if (!order || order.status === 'delivered' || order.status === 'cancelled' || order.status === 'failed' || order.status === 'expired') return null
  const product = await env.DB.prepare('SELECT * FROM store_products WHERE id=?').bind(order.product_id).first<StoreProductRow>()
  if (!product) return null
  const now = Date.now()
  const values: string[] = []
  if (product.type === 'license') {
    if (!product.project_id) return null
    const keyProject = await env.DB.prepare('SELECT key_prefix FROM projects WHERE id=?').bind(product.project_id).first<{ key_prefix?: string | null }>()
    for (let i = 0; i < order.quantity; i++) {
      const value = secretForProject(keyProject ?? {})
      const expires = product.duration_hours ? now + Math.round(product.duration_hours * 3600000) : null
      await env.DB.prepare('INSERT INTO keys (id,project_id,value,status,tier,created_at,expires_at,note,hwid,last_reset_at,executions,plan,origin_order_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)')
        .bind(uid(), product.project_id, value, 'active', product.tier, now, expires, `Store order ${order.id}`, null, null, 0, product.tier === 'premium' ? 'Starter' : 'Free', order.id).run()
      values.push(value)
    }
  } else if (product.type === 'code') {
    const reserved = (await env.DB.prepare('SELECT id, code_encrypted FROM store_stock WHERE product_id=? AND claimed_order_id=? ORDER BY created_at LIMIT 10').bind(product.id, order.id).all<{ id: string; code_encrypted: string }>()).results
    for (const stock of reserved.slice(0, order.quantity)) values.push(await decryptValue(stock.code_encrypted, env))
    if (values.length < order.quantity) {
      const available = await env.DB.prepare('SELECT COUNT(*) AS c FROM store_stock WHERE product_id=? AND claimed_order_id IS NULL AND COALESCE(disabled,0)=0').bind(product.id).first<{ c: number }>()
      if (!available || Number(available.c) < order.quantity - values.length) return null
      for (let i = values.length; i < order.quantity; i++) {
        let claimed = false
        for (let attempt = 0; attempt < 3 && !claimed; attempt++) {
          const stock = await env.DB.prepare('SELECT id, code_encrypted FROM store_stock WHERE product_id=? AND claimed_order_id IS NULL AND COALESCE(disabled,0)=0 ORDER BY created_at LIMIT 1').bind(product.id).first<{ id: string; code_encrypted: string }>()
          if (!stock) return null
          const updated = await env.DB.prepare('UPDATE store_stock SET claimed_order_id=?, claimed_at=? WHERE id=? AND claimed_order_id IS NULL').bind(order.id, now, stock.id).run() as { meta?: { changes?: number } }
          if ((updated?.meta?.changes ?? 1) > 0) { values.push(await decryptValue(stock.code_encrypted, env)); claimed = true }
        }
        if (!claimed) return null
      }
    }
  }
  const deliveredEnc = values.length ? await encryptValue(JSON.stringify(values), env) : ''
  await env.DB.prepare("UPDATE store_orders SET status='delivered', delivered_enc=?, paid_at=COALESCE(paid_at,?), delivered_at=? WHERE id=? AND status IN ('pending','review','paid')").bind(deliveredEnc, now, now, order.id).run()
  await env.DB.prepare('UPDATE store_products SET sold_count=sold_count+? WHERE id=?').bind(order.quantity, product.id).run()
  return values
}

async function paypalAccessToken(env: Env, store: StoreRow): Promise<string> {
  const secretKey = await decryptValue(store.paypal_secret_enc, env)
  const basic = Buffer.from(`${store.paypal_client_id}:${secretKey}`).toString('base64')
  const response = await fetch('https://api-m.paypal.com/v1/oauth2/token', {
    method: 'POST',
    headers: { authorization: `Basic ${basic}`, 'content-type': 'application/x-www-form-urlencoded' },
    body: 'grant_type=client_credentials',
  })
  if (!response.ok) throw new Error('PayPal authentication failed')
  const data = await response.json() as { access_token?: string }
  if (!data.access_token) throw new Error('PayPal authentication failed')
  return data.access_token
}

async function handlePublic(request: Request, env: Env, path: string): Promise<Response> {
  const method = request.method
  const url = new URL(request.url)

  if (path === '/api/key/status' && method === 'POST') {
    if (!(await rateLimit(env, 'keystatus', request, 10, 3600))) return fail('Too many requests', 429)
    const body = await bodyJson(request)
    const keyValue = validateText(body.key, 256)
    const projectId = typeof body.projectId === 'string' ? body.projectId : ''
    const keyRow = await env.DB.prepare('SELECT * FROM keys WHERE value=?').bind(keyValue).first<KeyRow>()
    if (!keyRow || (projectId && keyRow.project_id !== projectId)) return json({ status: 'INVALID' })
    if (keyRow.status !== 'active') return json({ status: keyRow.status === 'paused' ? 'PAUSED' : keyRow.status === 'banned' ? 'BANNED' : 'INACTIVE' })
    if (keyRow.frozen_until && keyRow.frozen_until > Date.now()) return json({ status: 'FROZEN', frozenUntil: keyRow.frozen_until, expiresAt: keyRow.expires_at })
    if (keyRow.expires_at !== null && keyRow.expires_at <= Date.now()) return json({ status: 'EXPIRED', expiresAt: keyRow.expires_at })
    const scriptRows = await env.DB.prepare("SELECT id, name FROM scripts WHERE project_id=? AND enabled=1 ORDER BY created_at ASC LIMIT 50").bind(keyRow.project_id).all<{ id: string; name: string }>()
    return json({
      status: 'ACTIVE',
      expiresAt: keyRow.expires_at,
      tier: keyRow.plan === 'Free' ? 'free' : 'premium',
      bound: !!keyRow.hwid,
      executions: keyRow.executions,
      createdAt: keyRow.created_at,
      projectId: keyRow.project_id,
      scripts: scriptRows.results.map(row => ({ id: row.id, name: row.name, loader: `/l/${row.id}` })),
    })
  }

  if (path === '/api/key/freeze' && method === 'POST') {
    if (!(await rateLimit(env, 'keyfreeze', request, 10, 3600))) return fail('Too many requests', 429)
    const body = await bodyJson(request)
    const keyValue = validateText(body.key, 256)
    const days = Number(body.days)
    if (!Number.isInteger(days) || days < 1 || days > 30) return fail('Freeze days must be between 1 and 30', 400)
    const keyRow = await env.DB.prepare('SELECT * FROM keys WHERE value=?').bind(keyValue).first<KeyRow>()
    if (!keyRow || keyRow.status !== 'active') return json({ ok: false, reason: 'Key cannot be frozen' }, 409)
    if (keyRow.expires_at === null) return json({ ok: false, reason: 'Unlimited keys cannot be frozen' }, 409)
    if (keyRow.expires_at <= Date.now()) return json({ ok: false, reason: 'Expired keys cannot be frozen' }, 409)
    const now = Date.now()
    if (keyRow.frozen_until && keyRow.frozen_until > now) return json({ ok: false, reason: 'Key is already frozen' }, 409)
    if (keyRow.frozen_at && now - keyRow.frozen_at < 7 * 86400000) return json({ ok: false, reason: 'Freeze cooldown is active' }, 429)
    const durationMs = days * 86400000
    const frozenUntil = now + durationMs
    await env.DB.prepare('UPDATE keys SET expires_at=?, frozen_until=?, frozen_at=? WHERE id=?')
      .bind(keyRow.expires_at + durationMs, frozenUntil, now, keyRow.id).run()
    await recordCheckEvent(env, { keyValue, projectId: keyRow.project_id, scriptId: '', keyId: keyRow.id, status: 'FROZEN', reason: 'FROZEN', hwid: keyRow.hwid ?? '', ip: request.headers.get('cf-connecting-ip') ?? 'unknown', placeId: '' })
    return json({ ok: true, frozenUntil, expiresAt: keyRow.expires_at + durationMs })
  }

  if (path === '/api/key/unfreeze' && method === 'POST') {
    if (!(await rateLimit(env, 'keyunfreeze', request, 10, 3600))) return fail('Too many requests', 429)
    const body = await bodyJson(request)
    const keyValue = validateText(body.key, 256)
    const keyRow = await env.DB.prepare('SELECT * FROM keys WHERE value=?').bind(keyValue).first<KeyRow>()
    if (!keyRow || !keyRow.frozen_until || !keyRow.frozen_at || keyRow.frozen_until <= Date.now()) return json({ ok: false, reason: 'Key is not frozen' }, 409)
    if (keyRow.expires_at === null) return json({ ok: false, reason: 'Key has no expiry to adjust' }, 409)
    const now = Date.now()
    const totalMs = keyRow.frozen_until - keyRow.frozen_at
    const elapsedMs = Math.max(0, Math.min(totalMs, now - keyRow.frozen_at))
    const expiresAt = keyRow.expires_at - (totalMs - elapsedMs)
    await env.DB.prepare('UPDATE keys SET expires_at=?, frozen_until=NULL WHERE id=?').bind(expiresAt, keyRow.id).run()
    await recordCheckEvent(env, { keyValue, projectId: keyRow.project_id, scriptId: '', keyId: keyRow.id, status: 'ACTIVE', reason: 'UNFROZEN', hwid: keyRow.hwid ?? '', ip: request.headers.get('cf-connecting-ip') ?? 'unknown', placeId: '' })
    return json({ ok: true, expiresAt })
  }

  if (path === '/api/key/check' && method === 'GET') return keyCheck(request, env, false)
  if (path === '/api/key/verify' && method === 'GET') return keyCheck(request, env, true)
  if (path === '/api/key/heartbeat' && method === 'GET') return keyCheck(request, env, url.searchParams.get('format') !== 'json', undefined, true)
  if (path === '/api/key/config' && method === 'GET') return keyCheck(request, env, false, undefined, false, true)
  if ((path === '/api/key/check' || path === '/api/key/verify' || path === '/api/key/heartbeat') && method === 'POST') return keyCheck(request, env, path !== '/api/key/check', await bodyJson(request), path === '/api/key/heartbeat')
  if (path === '/api/key/config' && method === 'POST') return keyCheck(request, env, false, await bodyJson(request), false, true)

  async function maybeAutoRollback(scriptId: string, projectId: string): Promise<void> {
    try {
      const script = await env.DB.prepare('SELECT * FROM scripts WHERE id=?').bind(scriptId).first<ScriptRow>()
      if (!script?.active_version_id) return
      const now = Date.now()
      const cooldownRaw = await env.KV.get(`autorollback:${scriptId}`)
      if (cooldownRaw && now - Number(cooldownRaw) < 3600000) return
      const aggregate = await env.DB.prepare("SELECT COALESCE(SUM(count),0) AS total FROM bug_reports WHERE script_id=? AND status='open' AND last_seen_at>=?").bind(scriptId, now - 600000).first<{ total: number }>()
      const total = Number(aggregate?.total ?? 0)
      if (total < 20) return
      const versions = parseScriptVersions(script.versions)
      const index = versions.findIndex(version => version.id === script.active_version_id)
      const previous = index > 0 ? versions[index - 1] : undefined
      const targetVersionId = previous?.id ?? ''
      await env.DB.prepare("UPDATE scripts SET active_version_id=?, rollout_percent=100 WHERE id=?").bind(targetVersionId, scriptId).run()
      await env.KV.put(`autorollback:${scriptId}`, String(now), { expirationTtl: 3600 })
      await audit(env, 'system', 'script.auto_rollback', 'script', scriptId, `${total} reports in 10m rolled back to ${targetVersionId || 'head'}`)
      void emitWebhook(env, projectId, 'script.auto_rollback', { scriptId, projectId, occurrences: total, rolledBackTo: targetVersionId || 'head' }, true)
    } catch {}
  }

  if (path === '/api/script/report' && method === 'POST') {
    const body = await bodyJson(request)
    const keyValue = validateText(body.key, 256)
    const scriptId = validateText(body.scriptid, 120)
    if (!(await rateLimit(env, 'bugreport', request, 10, 3600, keyValue))) return fail('Too many requests', 429)
    if (!(await rateLimit(env, 'bugip', request, 30, 3600))) return fail('Too many requests', 429)
    const keyRow = await env.DB.prepare('SELECT * FROM keys WHERE value=?').bind(keyValue).first<KeyRow>()
    if (!keyRow || keyRow.status !== 'active') return fail('Invalid key', 403)
    const providedHwid = typeof body.hwid === 'string' ? body.hwid.slice(0, 60) : ''
    if (keyRow.hwid && providedHwid && providedHwid !== 'unknown' && providedHwid !== keyRow.hwid) return fail('Device mismatch', 403)
    const script = await env.DB.prepare('SELECT id, project_id, name FROM scripts WHERE id=?').bind(scriptId).first<{ id: string; project_id: string; name: string }>()
    if (!script || script.project_id !== keyRow.project_id) return fail('Script not found', 404)
    const project = await env.DB.prepare('SELECT id, owner_id FROM projects WHERE id=?').bind(script.project_id).first<{ id: string; owner_id: string }>()
    if (!project) return fail('Project not found', 404)
    const title = validateText(body.title ?? 'Bug report', 120, true) || 'Bug report'
    const message = validateText(body.message, 2000, true)
    if (!message) return fail('Missing message', 400)
    const traceback = typeof body.traceback === 'string' ? body.traceback.slice(0, 4000) : ''
    const lineInfo = typeof body.lineInfo === 'string' ? body.lineInfo.slice(0, 200) : ''
    const username = typeof body.username === 'string' ? body.username.slice(0, 100) : 'Unknown'
    const executor = typeof body.executor === 'string' ? body.executor.slice(0, 80) : 'Unknown'
    const placeId = Number.isFinite(Number(body.placeId)) ? Math.floor(Number(body.placeId)) : 0
    const firstLine = message.split('\n')[0] ?? message
    const hash = await sha256hex(`${script.project_id}|${script.id}|${firstLine}`)
    const now = Date.now()
    const existing = await env.DB.prepare('SELECT id, count FROM bug_reports WHERE msg_hash=? AND last_seen_at>? ORDER BY last_seen_at DESC LIMIT 1').bind(hash, now - 3600000).first<{ id: string; count: number }>()
    if (existing) {
      await env.DB.prepare('UPDATE bug_reports SET count=count+1, last_seen_at=? WHERE id=?').bind(now, existing.id).run()
      await maybeAutoRollback(script.id, script.project_id)
      return json({ ok: true, id: existing.id, count: existing.count + 1, deduplicated: true })
    }
    const id = uid()
    await env.DB.prepare('INSERT INTO bug_reports (id,project_id,script_id,owner_id,username,place_id,executor,title,message,traceback,line_info,msg_hash,count,status,created_at,last_seen_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
      .bind(id, script.project_id, script.id, project.owner_id, username, placeId, executor, title, message, traceback, lineInfo, hash, 1, 'open', now, now).run()
    await maybeAutoRollback(script.id, script.project_id)
    return json({ ok: true, id, count: 1 })
  }

  const stripeWebhookMatch = path.match(/^\/api\/store\/webhook\/stripe\/([^/]+)$/)
  if (stripeWebhookMatch && method === 'POST') {
    const store = await env.DB.prepare('SELECT * FROM stores WHERE slug=?').bind(stripeWebhookMatch[1]).first<StoreRow>()
    if (!store || !store.stripe_webhook_secret_enc) return fail('Store not found', 404)
    const rawBody = await request.text()
    const signatureHeader = request.headers.get('stripe-signature') ?? ''
    const timestamp = signatureHeader.split(',').find(part => part.startsWith('t='))?.slice(2) ?? ''
    const signature = signatureHeader.split(',').find(part => part.startsWith('v1='))?.slice(3) ?? ''
    const webhookSecret = await decryptValue(store.stripe_webhook_secret_enc, env)
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(webhookSecret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
    const expectedBytes = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${timestamp}.${rawBody}`)))
    const expected = Array.from(expectedBytes).map(byte => byte.toString(16).padStart(2, '0')).join('')
    if (!timestamp || !signature || !equalTime(signature, expected)) return fail('Invalid signature', 400)
    let event: { type?: string; data?: { object?: { metadata?: { orderId?: string }; amount_total?: number; currency?: string } } }
    try { event = JSON.parse(rawBody) } catch { return fail('Invalid payload', 400) }
    if (event.type === 'checkout.session.completed') {
      const orderId = event.data?.object?.metadata?.orderId
      if (orderId) {
        const order = await env.DB.prepare('SELECT * FROM store_orders WHERE id=?').bind(orderId).first<StoreOrderRow>()
        if (order && order.store_id === store.id) {
          const total = event.data?.object?.amount_total
          if (total === undefined || total === order.amount_minor) {
            await env.DB.prepare("UPDATE store_orders SET status='paid', paid_at=COALESCE(paid_at,?) WHERE id=? AND status IN ('pending','review')").bind(Date.now(), orderId).run()
            await fulfillStoreOrder(env, orderId)
          }
        }
      }
    }
    return json({ ok: true })
  }

  if (path === '/api/billing/webhook' && method === 'POST') {
    const webhookSecret = env.BILLING_STRIPE_WEBHOOK_SECRET ?? ''
    if (!webhookSecret) return fail('Billing is not configured', 503)
    const rawBody = await request.text()
    const signatureHeader = request.headers.get('stripe-signature') ?? ''
    const timestamp = signatureHeader.split(',').find(part => part.startsWith('t='))?.slice(2) ?? ''
    const signature = signatureHeader.split(',').find(part => part.startsWith('v1='))?.slice(3) ?? ''
    const hmacKey = await crypto.subtle.importKey('raw', new TextEncoder().encode(webhookSecret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
    const expectedBytes = new Uint8Array(await crypto.subtle.sign('HMAC', hmacKey, new TextEncoder().encode(`${timestamp}.${rawBody}`)))
    const expected = Array.from(expectedBytes).map(byte => byte.toString(16).padStart(2, '0')).join('')
    if (!timestamp || !signature || !equalTime(signature, expected)) return fail('Invalid signature', 400)
    let event: { type?: string; data?: { object?: Record<string, unknown> } }
    try { event = JSON.parse(rawBody) } catch { return fail('Invalid payload', 400) }
    const eventObject = event.data?.object ?? {}
    const textValue = (source: Record<string, unknown>, name: string): string => typeof source[name] === 'string' ? source[name] as string : ''
    const numberValue = (source: Record<string, unknown>, name: string): number | null => typeof source[name] === 'number' && Number.isFinite(source[name]) ? source[name] as number : null
    const metadata = eventObject.metadata && typeof eventObject.metadata === 'object' ? eventObject.metadata as Record<string, unknown> : {}
    const customerId = textValue(eventObject, 'customer')
    const subscriptionId = event.type?.startsWith('customer.subscription.') ? textValue(eventObject, 'id') : textValue(eventObject, 'subscription')
    const priceId = (() => { const items = eventObject.items as { data?: Array<{ price?: { id?: string } }> } | undefined; return items?.data?.[0]?.price?.id ?? '' })()
    const planForPrice = async (): Promise<string> => {
      if (!priceId) return ''
      try {
        const raw = await env.KV.get('billing_prices')
        const map = raw ? JSON.parse(raw) as Record<string, string> : {}
        const plan = map[priceId]
        return plan && plan in PLAN_LIMITS ? plan : ''
      } catch { return '' }
    }
    const resolveUser = async (): Promise<string> => {
      const hinted = metadata.userId ? String(metadata.userId) : event.type === 'checkout.session.completed' ? textValue(eventObject, 'client_reference_id') : ''
      if (hinted) {
        const row = await env.DB.prepare('SELECT id FROM users WHERE id=?').bind(hinted).first<{ id: string }>()
        if (row) return row.id
      }
      if (customerId) {
        const row = await env.DB.prepare('SELECT id FROM users WHERE billing_customer_id=?').bind(customerId).first<{ id: string }>()
        if (row) return row.id
      }
      if (subscriptionId) {
        const row = await env.DB.prepare('SELECT user_id FROM billing_subscriptions WHERE provider_subscription_id=?').bind(subscriptionId).first<{ user_id: string }>()
        if (row) return row.user_id
      }
      return ''
    }
    const userId = await resolveUser()
    if (event.type === 'checkout.session.completed' && userId && customerId) {
      await env.DB.prepare("UPDATE users SET billing_customer_id=? WHERE id=? AND billing_customer_id=''").bind(customerId, userId).run()
    }
    if (event.type?.startsWith('customer.subscription.') && userId && subscriptionId) {
      const plan = await planForPrice()
      const status = textValue(eventObject, 'status') || 'unknown'
      const periodEndSeconds = numberValue(eventObject, 'current_period_end')
      const periodEnd = periodEndSeconds ? periodEndSeconds * 1000 : null
      const cancelAtPeriodEnd = eventObject.cancel_at_period_end === true ? 1 : 0
      const existing = await env.DB.prepare('SELECT id, plan FROM billing_subscriptions WHERE provider_subscription_id=?').bind(subscriptionId).first<{ id: string; plan: string }>()
      const effectivePlan = plan || existing?.plan || ''
      if (existing) await env.DB.prepare('UPDATE billing_subscriptions SET plan=?, status=?, current_period_end=?, cancel_at_period_end=?, provider_customer_id=?, updated_at=? WHERE id=?').bind(effectivePlan, status, periodEnd, cancelAtPeriodEnd, customerId, Date.now(), existing.id).run()
      else if (effectivePlan) await env.DB.prepare('INSERT INTO billing_subscriptions (id,user_id,provider,provider_subscription_id,provider_customer_id,plan,status,current_period_end,cancel_at_period_end,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)').bind(uid(), userId, 'stripe', subscriptionId, customerId, effectivePlan, status, periodEnd, cancelAtPeriodEnd, Date.now(), Date.now()).run()
      if (event.type === 'customer.subscription.deleted') await env.DB.prepare("UPDATE users SET plan='Free', plan_expires_at=NULL WHERE id=?").bind(userId).run()
      else if (effectivePlan && (status === 'active' || status === 'trialing' || status === 'past_due')) await env.DB.prepare('UPDATE users SET plan=?, plan_expires_at=? WHERE id=?').bind(effectivePlan, periodEnd, userId).run()
    }
    if ((event.type === 'invoice.paid' || event.type === 'invoice.payment_failed') && userId) {
      const invoiceId = textValue(eventObject, 'id')
      if (invoiceId) {
        const subscription = subscriptionId ? await env.DB.prepare('SELECT plan FROM billing_subscriptions WHERE provider_subscription_id=?').bind(subscriptionId).first<{ plan: string }>() : null
        const amount = event.type === 'invoice.paid' ? numberValue(eventObject, 'amount_paid') : numberValue(eventObject, 'amount_due')
        const periodEndSeconds = numberValue(eventObject, 'period_end')
        const periodStartSeconds = numberValue(eventObject, 'period_start')
        await env.DB.prepare('INSERT INTO billing_invoices (id,user_id,provider_invoice_id,subscription_id,plan,amount_minor,currency,status,period_start,period_end,hosted_invoice_url,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(provider_invoice_id) DO UPDATE SET status=excluded.status, amount_minor=excluded.amount_minor').bind(uid(), userId, invoiceId, subscriptionId, subscription?.plan ?? '', amount ?? 0, (textValue(eventObject, 'currency') || 'usd').toUpperCase(), event.type === 'invoice.paid' ? 'paid' : 'failed', periodStartSeconds ? periodStartSeconds * 1000 : null, periodEndSeconds ? periodEndSeconds * 1000 : null, textValue(eventObject, 'hosted_invoice_url'), Date.now()).run()
        if (event.type === 'invoice.paid' && periodEndSeconds && subscription?.plan) await env.DB.prepare('UPDATE users SET plan=?, plan_expires_at=? WHERE id=?').bind(subscription.plan, periodEndSeconds * 1000, userId).run()
      }
    }
    return json({ ok: true })
  }

  const paypalWebhookMatch = path.match(/^\/api\/store\/webhook\/paypal\/([^/]+)$/)
  if (paypalWebhookMatch && method === 'POST') {
    const store = await env.DB.prepare('SELECT * FROM stores WHERE slug=?').bind(paypalWebhookMatch[1]).first<StoreRow>()
    if (!store || !store.paypal_client_id || !store.paypal_webhook_id) return fail('Store not found', 404)
    const eventBody = await request.clone().json().catch(() => null) as Record<string, unknown> | null
    if (!eventBody || typeof eventBody !== 'object') return fail('Invalid payload', 400)
    try {
      const accessToken = await paypalAccessToken(env, store)
      const verifyResponse = await fetch('https://api-m.paypal.com/v1/notifications/verify-webhook-signature', {
        method: 'POST',
        headers: { authorization: `Bearer ${accessToken}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          auth_algo: request.headers.get('paypal-auth-algo') ?? '',
          cert_url: request.headers.get('paypal-cert-url') ?? '',
          transmission_id: request.headers.get('paypal-transmission-id') ?? '',
          transmission_sig: request.headers.get('paypal-transmission-sig') ?? '',
          transmission_time: request.headers.get('paypal-transmission-time') ?? '',
          webhook_id: store.paypal_webhook_id,
          webhook_event: eventBody,
        }),
      })
      const verification = await verifyResponse.json().catch(() => null) as { verification_status?: string } | null
      if (verification?.verification_status !== 'SUCCESS') return fail('Invalid signature', 400)
    } catch { return fail('Invalid signature', 400) }
    const resource = (eventBody.resource ?? {}) as { purchase_units?: Array<{ reference_id?: string; payments?: { captures?: Array<{ id?: string; status?: string }> } }>; supplementary_data?: { related_ids?: { order_id?: string } }; id?: string }
    const referenceId = resource.purchase_units?.[0]?.reference_id
    const orderId = referenceId || resource.supplementary_data?.related_ids?.order_id || ''
    if (orderId && (eventBody.event_type === 'CHECKOUT.ORDER.APPROVED' || eventBody.event_type === 'PAYMENT.CAPTURE.COMPLETED')) {
      const order = await env.DB.prepare('SELECT * FROM store_orders WHERE id=?').bind(orderId).first<StoreOrderRow>()
      if (order && order.store_id === store.id && order.status !== 'delivered') {
        if (eventBody.event_type === 'CHECKOUT.ORDER.APPROVED' && order.provider_order_id) {
          try {
            const accessToken = await paypalAccessToken(env, store)
            const captureResponse = await fetch(`https://api-m.paypal.com/v2/checkout/orders/${encodeURIComponent(order.provider_order_id)}/capture`, { method: 'POST', headers: { authorization: `Bearer ${accessToken}`, 'content-type': 'application/json' } })
            const capture = await captureResponse.json().catch(() => null) as { purchase_units?: Array<{ payments?: { captures?: Array<{ id?: string; status?: string }> } }> } | null
            const captured = capture?.purchase_units?.[0]?.payments?.captures?.[0]
            if (captured?.status === 'COMPLETED') {
              await env.DB.prepare("UPDATE store_orders SET status='paid', provider_txn=?, paid_at=COALESCE(paid_at,?) WHERE id=? AND status IN ('pending','review')").bind(captured.id ?? '', Date.now(), orderId).run()
            }
          } catch {}
        }
        await fulfillStoreOrder(env, orderId)
      }
    }
    return json({ ok: true })
  }

  if (path === '/api/store' && method === 'POST') {
    const user = await auth(request, env)
    if (!user) return fail('Unauthorized', 401)
    const effective = isOwner(user, env) ? user.plan : user.plan_expires_at && user.plan_expires_at <= Date.now() ? 'Free' : user.plan
    if (effective !== 'Intermediate' && effective !== 'Advance') return fail('A store requires the Intermediate or Advance plan', 403)
    const body = await bodyJson(request)
    const slug = validateText(body.slug, 32).toLowerCase()
    if (!/^[a-z0-9][a-z0-9-]{2,31}$/.test(slug)) return fail('Store slug must be 3-32 lowercase letters, digits, or hyphens')
    if (RESERVED_SLUGS.has(slug)) return fail('That store name is reserved', 409)
    const name = validateText(body.name, 80)
    const logo = validateText(body.logo ?? '', 350000, true)
    if (!isSafeImageValue(logo)) return fail('Logo must be an HTTPS image URL or a PNG/JPEG/WebP/GIF image')
    const currencyRaw = typeof body.currency === 'string' && /^[A-Z]{3}$/.test(body.currency) ? body.currency : 'THB'
    const mine = await env.DB.prepare('SELECT id FROM stores WHERE owner_id=?').bind(user.id).first()
    if (mine) return fail('You already have a store', 409)
    const taken = await env.DB.prepare('SELECT id FROM stores WHERE slug=?').bind(slug).first()
    if (taken) return fail('Store name is taken', 409)
    const id = uid()
    await env.DB.prepare('INSERT INTO stores (id,owner_id,slug,name,logo,currency,status,bank_info,stripe_secret_enc,stripe_webhook_secret_enc,paypal_client_id,paypal_secret_enc,paypal_webhook_id,slipok_key_enc,created_at) VALUES (?,?,?,?,?,?,?,\'\',\'\',\'\',\'\',\'\',\'\',\'\',?)')
      .bind(id, user.id, slug, name, logo, currencyRaw, 'active', Date.now()).run()
    return json({ ok: true, id, slug })
  }

  if (path.startsWith('/api/store/')) {
    const account = await auth(request, env)
    const ownStore = account ? await env.DB.prepare('SELECT * FROM stores WHERE owner_id=?').bind(account.id).first<StoreRow>() : null
    const storeBySlug = async (slug: string) => env.DB.prepare('SELECT * FROM stores WHERE slug=?').bind(slug).first<StoreRow>()
    const stockCounts = async (storeId: string) => {
      const rows = await env.DB.prepare('SELECT ps.product_id AS product_id, COUNT(*) AS c FROM store_stock ps JOIN store_products p ON p.id = ps.product_id WHERE p.store_id=? AND ps.claimed_order_id IS NULL AND COALESCE(ps.disabled,0)=0 GROUP BY ps.product_id').bind(storeId).all<{ product_id: string; c: number }>()
      return new Map(rows.results.map(row => [row.product_id, Number(row.c) || 0]))
    }
    const couponDiscountFor = (coupon: CouponRow, baseMinor: number) => coupon.percent_off > 0 ? Math.min(baseMinor, Math.round(baseMinor * coupon.percent_off / 100)) : Math.min(baseMinor, coupon.fixed_off_minor)
    const loadCoupon = async (storeId: string, codeRaw: unknown, baseMinor: number): Promise<{ coupon: CouponRow; discountMinor: number } | { error: string }> => {
      const code = validateText(codeRaw ?? '', 64, true).toUpperCase()
      if (!code) return { error: 'Enter a coupon code' }
      const coupon = await env.DB.prepare('SELECT * FROM coupons WHERE store_id=? AND code=?').bind(storeId, code).first<CouponRow>().catch(() => null)
      if (!coupon || coupon.active !== 1) return { error: 'Coupon not found' }
      if (coupon.expires_at !== null && coupon.expires_at <= Date.now()) return { error: 'Coupon expired' }
      if (coupon.max_uses > 0 && coupon.used_count >= coupon.max_uses) return { error: 'Coupon fully redeemed' }
      if (baseMinor < coupon.min_spend_minor) return { error: `Coupon needs a minimum spend of ${coupon.min_spend_minor / 100}` }
      return { coupon, discountMinor: couponDiscountFor(coupon, baseMinor) }
    }
    const publicProduct = (row: StoreProductRow, counts: Map<string, number>) => {
      let fields: unknown = []
      try { fields = JSON.parse(row.fields_json) } catch {}
      const now = Date.now()
      return { id: row.id, type: row.type, title: row.title, description: row.description, priceMinor: row.price_minor, currency: row.currency, image: row.image, fields: Array.isArray(fields) ? fields : [], tier: row.tier, durationHours: row.duration_hours, soldCount: row.sold_count, stock: row.type === 'code' ? (counts.get(row.id) ?? 0) : null, dropStart: row.drop_start_at ?? null, dropEnd: row.drop_end_at ?? null, dropState: row.drop_start_at && now < row.drop_start_at ? 'scheduled' : row.drop_end_at && now > row.drop_end_at ? 'ended' : 'live' }
    }

    if (path === '/api/store/mine' && method === 'GET') {
      if (!account) return fail('Unauthorized', 401)
      if (!ownStore) return json({ store: null })
      const products = (await env.DB.prepare('SELECT * FROM store_products WHERE store_id=? ORDER BY created_at DESC LIMIT 500').bind(ownStore.id).all<StoreProductRow>()).results
      const counts = await stockCounts(ownStore.id)
      const stripeLast4 = ownStore.stripe_secret_enc ? (await decryptValue(ownStore.stripe_secret_enc, env).catch(() => '')).slice(-4) : ''
      return json({
        store: { id: ownStore.id, slug: ownStore.slug, name: ownStore.name, logo: ownStore.logo, currency: ownStore.currency, status: ownStore.status, bankInfo: ownStore.bank_info },
        products: products.map(row => ({ ...publicProduct(row, counts), active: row.active === 1, projectId: row.project_id })),
        payments: { stripe: !!ownStore.stripe_secret_enc, stripeLast4, paypal: !!ownStore.paypal_client_id, slipok: !!ownStore.slipok_key_enc },
      })
    }

    if (path === '/api/store/update' && method === 'POST') {
      if (!account || !ownStore) return fail('Store not found', 404)
      const body = await bodyJson(request)
      const sets: string[] = []
      const values: unknown[] = []
      if ('name' in body) { sets.push('name=?'); values.push(validateText(body.name, 80)) }
      if ('logo' in body) { const logoValue = validateText(body.logo ?? '', 350000, true); if (!isSafeImageValue(logoValue)) return fail('Logo must be an HTTPS image URL or a PNG/JPEG/WebP/GIF image'); sets.push('logo=?'); values.push(logoValue) }
      if ('bankInfo' in body) { sets.push('bank_info=?'); values.push(validateText(body.bankInfo ?? '', 500, true)) }
      if (!sets.length) return fail('Nothing to update')
      values.push(ownStore.id)
      await env.DB.prepare(`UPDATE stores SET ${sets.join(',')} WHERE id=?`).bind(...values).run()
      return json({ ok: true })
    }

    if (path === '/api/store/payment-settings' && method === 'POST') {
      if (!account || !ownStore) return fail('Store not found', 404)
      const body = await bodyJson(request)
      const sets: string[] = []
      const values: unknown[] = []
      const applySecret = async (field: string, column: string) => {
        if (!(field in body)) return
        const raw = validateText(body[field] ?? '', 512, true)
        sets.push(`${column}=?`)
        values.push(raw ? await encryptValue(raw, env) : '')
      }
      await applySecret('stripeSecret', 'stripe_secret_enc')
      await applySecret('stripeWebhookSecret', 'stripe_webhook_secret_enc')
      await applySecret('paypalSecret', 'paypal_secret_enc')
      await applySecret('slipokKey', 'slipok_key_enc')
      if ('paypalClientId' in body) { sets.push('paypal_client_id=?'); values.push(validateText(body.paypalClientId ?? '', 200, true)) }
      if ('paypalWebhookId' in body) { sets.push('paypal_webhook_id=?'); values.push(validateText(body.paypalWebhookId ?? '', 200, true)) }
      if (!sets.length) return fail('Nothing to update')
      values.push(ownStore.id)
      await env.DB.prepare(`UPDATE stores SET ${sets.join(',')} WHERE id=?`).bind(...values).run()
      return json({ ok: true })
    }

    if (path === '/api/store/products' && method === 'POST') {
      if (!account || !ownStore) return fail('Store not found', 404)
      const body = await bodyJson(request)
      const type = body.type === 'code' || body.type === 'service' ? body.type : 'license'
      const title = validateText(body.title, 120)
      const description = validateText(body.description ?? '', 2000, true)
      const priceMinor = Math.floor(Number(body.priceMinor))
      if (!Number.isFinite(priceMinor) || priceMinor < 0 || priceMinor > 100000000) return fail('Invalid price')
      const image = validateText(body.image ?? '', 350000, true)
      if (!isSafeImageValue(image)) return fail('Product image must be an HTTPS image URL or a PNG/JPEG/WebP/GIF image')
      const tier = body.tier === 'premium' ? 'premium' : 'free'
      const durationHours = body.durationHours === null || body.durationHours === undefined ? null : Number(body.durationHours)
      if (durationHours !== null && (!Number.isFinite(durationHours) || durationHours <= 0 || durationHours > 87600)) return fail('Invalid duration')
      const projectId = typeof body.projectId === 'string' ? body.projectId : ''
      if (type === 'license') {
        if (!projectId) return fail('Select a project for license products', 400)
        const project = await env.DB.prepare('SELECT id, owner_id FROM projects WHERE id=?').bind(projectId).first<{ id: string; owner_id: string }>()
        if (!project) return fail('Project not found', 404)
        if (project.owner_id !== account.id && !isOwner(account, env)) return fail('Project owner access required', 403)
      }
      const rawFields = Array.isArray(body.fields) ? body.fields : []
      const fields = rawFields.slice(0, 6).map(field => {
        const record = (field ?? {}) as Record<string, unknown>
        const key = validateText(record.key, 32, true)
        if (!/^[a-z][a-z0-9_]{0,31}$/.test(key)) throw new Error('Invalid field key')
        if (SENSITIVE_FIELD_KEY.test(key)) throw new Error('Field keys cannot ask for passwords, PINs, tokens, or card details')
        return { key, label: validateText(record.label, 60), required: record.required === true }
      })
      if (new Set(fields.map(field => field.key)).size !== fields.length) return fail('Duplicate form field')
      const parseDropTime = (value: unknown): number | null => {
        if (value === null || value === undefined || value === '') return null
        const numeric = Number(value)
        if (Number.isFinite(numeric) && numeric > 0) return Math.floor(numeric)
        const parsed = Date.parse(String(value))
        return Number.isFinite(parsed) ? parsed : null
      }
      const dropStartAt = parseDropTime(body.dropStartAt)
      const dropEndAt = parseDropTime(body.dropEndAt)
      if (dropStartAt && dropEndAt && dropEndAt <= dropStartAt) return fail('Drop end must be after drop start')
      const id = uid()
      await env.DB.prepare('INSERT INTO store_products (id,store_id,project_id,type,title,description,price_minor,currency,image,fields_json,tier,duration_hours,active,sold_count,drop_start_at,drop_end_at,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
        .bind(id, ownStore.id, type === 'license' ? projectId : '', type, title, description, priceMinor, ownStore.currency, image, JSON.stringify(fields), tier, durationHours, 1, 0, dropStartAt, dropEndAt, Date.now()).run()
      return json({ ok: true, id })
    }

    if (path === '/api/store/products/delete' && method === 'POST') {
      if (!account || !ownStore) return fail('Store not found', 404)
      const body = await bodyJson(request)
      const productId = validateText(body.id, 120)
      const product = await env.DB.prepare('SELECT id, store_id FROM store_products WHERE id=?').bind(productId).first<{ id: string; store_id: string }>()
      if (!product || product.store_id !== ownStore.id) return fail('Product not found', 404)
      await env.DB.prepare('UPDATE store_products SET active=0 WHERE id=?').bind(productId).run()
      return json({ ok: true })
    }

    if (path === '/api/store/products/update' && method === 'POST') {
      if (!account || !ownStore) return fail('Store not found', 404)
      const body = await bodyJson(request)
      const productId = validateText(body.id, 120)
      const product = await env.DB.prepare('SELECT id, store_id FROM store_products WHERE id=?').bind(productId).first<{ id: string; store_id: string }>()
      if (!product || product.store_id !== ownStore.id) return fail('Product not found', 404)
      const sets: string[] = []
      const values: unknown[] = []
      if ('title' in body) { sets.push('title=?'); values.push(validateText(body.title, 120)) }
      if ('description' in body) { sets.push('description=?'); values.push(validateText(body.description ?? '', 2000, true)) }
      if ('priceMinor' in body) {
        const price = Math.floor(Number(body.priceMinor))
        if (!Number.isFinite(price) || price < 0 || price > 100000000) return fail('Invalid price')
        sets.push('price_minor=?'); values.push(price)
      }
      if ('active' in body) { sets.push('active=?'); values.push(body.active ? 1 : 0) }
      if ('lowStockThreshold' in body) {
        const threshold = Math.floor(Number(body.lowStockThreshold))
        if (!Number.isFinite(threshold) || threshold < 0 || threshold > 10000) return fail('Invalid threshold')
        sets.push('low_stock_threshold=?'); values.push(threshold)
      }
      for (const [field, column] of [['dropStartAt', 'drop_start_at'], ['dropEndAt', 'drop_end_at']] as const) {
        if (!(field in body)) continue
        const raw = body[field]
        let parsed: number | null = null
        if (raw !== null && raw !== undefined && raw !== '') {
          const numeric = Number(raw)
          parsed = Number.isFinite(numeric) && numeric > 0 ? Math.floor(numeric) : Date.parse(String(raw))
          if (!Number.isFinite(parsed)) return fail('Invalid drop time')
        }
        sets.push(`${column}=?`); values.push(parsed)
      }
      if (sets.includes('drop_start_at=?') || sets.includes('drop_end_at=?')) {
        const row = await env.DB.prepare('SELECT drop_start_at, drop_end_at FROM store_products WHERE id=?').bind(productId).first<{ drop_start_at: number | null; drop_end_at: number | null }>()
        const start = sets.includes('drop_start_at=?') ? values[sets.indexOf('drop_start_at=?')] as number | null : row?.drop_start_at ?? null
        const end = sets.includes('drop_end_at=?') ? values[sets.indexOf('drop_end_at=?')] as number | null : row?.drop_end_at ?? null
        if (start && end && end <= start) return fail('Drop end must be after drop start')
      }
      if (!sets.length) return fail('Nothing to update')
      values.push(productId)
      await env.DB.prepare(`UPDATE store_products SET ${sets.join(',')} WHERE id=?`).bind(...values).run()
      return json({ ok: true })
    }

    if (path === '/api/store/products/duplicate' && method === 'POST') {
      if (!account || !ownStore) return fail('Store not found', 404)
      const body = await bodyJson(request)
      const productId = validateText(body.id, 120)
      const source = await env.DB.prepare('SELECT * FROM store_products WHERE id=?').bind(productId).first<StoreProductRow>()
      if (!source || source.store_id !== ownStore.id) return fail('Product not found', 404)
      const id = uid()
      await env.DB.prepare('INSERT INTO store_products (id,store_id,project_id,type,title,description,price_minor,currency,image,fields_json,tier,duration_hours,active,sold_count,low_stock_threshold,drop_start_at,drop_end_at,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
        .bind(id, source.store_id, source.project_id, source.type, `${source.title} (copy)`.slice(0, 120), source.description, source.price_minor, source.currency, source.image, source.fields_json, source.tier, source.duration_hours, 0, 0, source.low_stock_threshold ?? 5, source.drop_start_at ?? null, source.drop_end_at ?? null, Date.now()).run()
      return json({ ok: true, id })
    }

    if (path === '/api/store/stock' && method === 'POST') {
      if (!account || !ownStore) return fail('Store not found', 404)
      const body = await bodyJson(request)
      const productId = validateText(body.productId, 120)
      const product = await env.DB.prepare('SELECT id, store_id, type FROM store_products WHERE id=?').bind(productId).first<{ id: string; store_id: string; type: string }>()
      if (!product || product.store_id !== ownStore.id) return fail('Product not found', 404)
      if (product.type !== 'code') return fail('Stock codes only apply to code products', 400)
      const rawCodes = validateText(body.codesText, 200000).split(/\r?\n|,/).map(line => line.trim()).filter(Boolean)
      if (!rawCodes.length || rawCodes.length > 2000) return fail('Add between 1 and 2000 codes')
      if (rawCodes.some(code => code.length > 200)) return fail('A code is too long')
      const seen = new Set<string>()
      const codes: string[] = []
      for (const code of rawCodes) { if (!seen.has(code)) { seen.add(code); codes.push(code) } }
      let added = 0
      let skipped = rawCodes.length - codes.length
      for (const code of codes) {
        const codeHash = await sha256hex(`${productId}:${code}`)
        const existing = await env.DB.prepare('SELECT id FROM store_stock WHERE product_id=? AND code_hash=?').bind(productId, codeHash).first<{ id: string }>().catch(() => null)
        if (existing) { skipped++; continue }
        await env.DB.prepare('INSERT INTO store_stock (id,product_id,code_encrypted,code_hash,disabled,claimed_order_id,created_at,claimed_at) VALUES (?,?,?, ?,0,NULL,?,NULL)').bind(uid(), productId, await encryptValue(code, env), codeHash, Date.now()).run()
        added++
      }
      return json({ ok: true, added, skipped })
    }

    if (path === '/api/store/stock' && method === 'GET') {
      if (!account || !ownStore) return fail('Store not found', 404)
      const productId = validateText(new URL(request.url).searchParams.get('productId') ?? '', 120)
      const product = await env.DB.prepare('SELECT id, store_id, type, low_stock_threshold FROM store_products WHERE id=?').bind(productId).first<Record<string, unknown> & { id: string; store_id: string; type: string }>()
      if (!product || product.store_id !== ownStore.id) return fail('Product not found', 404)
      const rows = await env.DB.prepare('SELECT id, code_encrypted, claimed_order_id, disabled, created_at, claimed_at FROM store_stock WHERE product_id=? ORDER BY created_at DESC LIMIT 500').bind(productId).all<{ id: string; code_encrypted: string; claimed_order_id: string | null; disabled: number; created_at: number; claimed_at: number | null }>()
      const codes: Array<{ id: string; masked: string; status: string; orderId: string | null; createdAt: number; claimedAt: number | null }> = []
      const counts = { available: 0, reserved: 0, sold: 0, disabled: 0 }
      for (const row of rows.results) {
        const status = row.disabled ? 'disabled' : row.claimed_order_id ? 'sold' : 'available'
        counts[status as keyof typeof counts]++
        let masked = '••••••••'
        try { const plain = await decryptValue(row.code_encrypted, env); masked = `••••${plain.slice(-4)}` } catch {}
        codes.push({ id: row.id, masked, status, orderId: row.claimed_order_id, createdAt: row.created_at, claimedAt: row.claimed_at })
      }
      return json({ ok: true, threshold: Number(product.low_stock_threshold ?? 5), counts, codes })
    }

    if (path === '/api/store/stock/manage' && method === 'POST') {
      if (!account || !ownStore) return fail('Store not found', 404)
      const body = await bodyJson(request)
      const stockId = validateText(body.id, 120)
      const action = body.action === 'disable' || body.action === 'enable' || body.action === 'delete' ? body.action : ''
      if (!action) return fail('Invalid action')
      const row = await env.DB.prepare('SELECT ps.id, ps.product_id, ps.claimed_order_id FROM store_stock ps JOIN store_products p ON p.id = ps.product_id WHERE ps.id=? AND p.store_id=?').bind(stockId, ownStore.id).first<{ id: string; product_id: string; claimed_order_id: string | null }>()
      if (!row) return fail('Stock code not found', 404)
      if (row.claimed_order_id) return fail('Sold codes cannot be changed', 409)
      if (action === 'delete') await env.DB.prepare('DELETE FROM store_stock WHERE id=?').bind(stockId).run()
      else await env.DB.prepare('UPDATE store_stock SET disabled=? WHERE id=?').bind(action === 'disable' ? 1 : 0, stockId).run()
      return json({ ok: true })
    }

    if (path === '/api/store/products/threshold' && method === 'POST') {
      if (!account || !ownStore) return fail('Store not found', 404)
      const body = await bodyJson(request)
      const productId = validateText(body.productId, 120)
      const threshold = Math.floor(Number(body.threshold))
      if (!Number.isFinite(threshold) || threshold < 0 || threshold > 10000) return fail('Invalid threshold')
      const updated = await env.DB.prepare('UPDATE store_products SET low_stock_threshold=? WHERE id=? AND store_id=?').bind(threshold, productId, ownStore.id).run() as { meta?: { changes?: number } }
      if (!updated?.meta?.changes) return fail('Product not found', 404)
      return json({ ok: true, threshold })
    }

    if (path === '/api/store/coupons' && method === 'GET') {
      if (!account || !ownStore) return fail('Store not found', 404)
      const rows = await env.DB.prepare('SELECT * FROM coupons WHERE store_id=? ORDER BY created_at DESC LIMIT 200').bind(ownStore.id).all()
      return json({ coupons: rows.results })
    }

    if (path === '/api/store/coupons' && method === 'POST') {
      if (!account || !ownStore) return fail('Store not found', 404)
      const body = await bodyJson(request)
      const code = validateText(body.code, 64).toUpperCase()
      if (!/^[A-Z0-9][A-Z0-9_-]{2,31}$/.test(code)) return fail('Code must be 3-32 letters, numbers, - or _')
      const percentOff = Math.floor(Number(body.percentOff ?? 0))
      const fixedOffMinor = Math.floor(Number(body.fixedOffMinor ?? 0))
      if ((!percentOff && !fixedOffMinor) || percentOff < 0 || percentOff > 100 || fixedOffMinor < 0) return fail('Set a valid percent or fixed discount')
      const maxUses = Math.floor(Number(body.maxUses ?? 0))
      const minSpendMinor = Math.floor(Number(body.minSpendMinor ?? 0))
      if (!Number.isFinite(maxUses) || maxUses < 0 || !Number.isFinite(minSpendMinor) || minSpendMinor < 0) return fail('Invalid limits')
      const expiresAt = body.expiresAt ? Math.floor(Number(body.expiresAt)) : null
      if (expiresAt !== null && (!Number.isFinite(expiresAt) || expiresAt <= Date.now())) return fail('Expiry must be in the future')
      const existing = await env.DB.prepare('SELECT id FROM coupons WHERE store_id=? AND code=?').bind(ownStore.id, code).first<{ id: string }>()
      if (existing) return fail('That coupon code already exists', 409)
      const id = uid()
      await env.DB.prepare('INSERT INTO coupons (id,store_id,code,percent_off,fixed_off_minor,min_spend_minor,max_uses,used_count,active,expires_at,created_at) VALUES (?,?,?,?,?,?,?,?,1,?,?)')
        .bind(id, ownStore.id, code, percentOff, fixedOffMinor, minSpendMinor, maxUses, 0, expiresAt, Date.now()).run()
      return json({ ok: true, id })
    }

    if (path === '/api/store/coupons/delete' && method === 'POST') {
      if (!account || !ownStore) return fail('Store not found', 404)
      const id = validateText((await bodyJson(request)).id, 120)
      await env.DB.prepare('DELETE FROM coupons WHERE id=? AND store_id=?').bind(id, ownStore.id).run()
      return json({ ok: true })
    }

    if (path === '/api/store/analytics' && method === 'GET') {
      if (!account || !ownStore) return fail('Store not found', 404)
      const days = Math.min(90, Math.max(1, Math.floor(Number(new URL(request.url).searchParams.get('days') ?? 30)) || 30))
      const since = Date.now() - days * 86400000
      const orders = (await env.DB.prepare("SELECT o.*, p.title AS product_title FROM store_orders o LEFT JOIN store_products p ON p.id = o.product_id WHERE o.store_id=? AND o.created_at>=? ORDER BY o.created_at ASC LIMIT 5000").bind(ownStore.id, since).all<StoreOrderRow & { product_title: string }>()).results
      const paid = orders.filter(order => order.status === 'delivered' || order.status === 'paid')
      const revenueMinor = paid.reduce((sum, order) => sum + order.amount_minor, 0)
      const byDayMap = new Map<string, { day: string; orders: number; revenueMinor: number }>()
      for (let i = days - 1; i >= 0; i--) {
        const date = new Date(Date.now() - i * 86400000)
        const day = date.toISOString().slice(0, 10)
        byDayMap.set(day, { day, orders: 0, revenueMinor: 0 })
      }
      const productMap = new Map<string, { productId: string; title: string; orders: number; revenueMinor: number }>()
      const methodMap = new Map<string, number>()
      for (const order of orders) {
        const day = new Date(order.created_at).toISOString().slice(0, 10)
        const bucket = byDayMap.get(day)
        if (bucket) { bucket.orders++; if (order.status === 'delivered' || order.status === 'paid') bucket.revenueMinor += order.amount_minor }
        const current = productMap.get(order.product_id) ?? { productId: order.product_id, title: order.product_title ?? order.product_id, orders: 0, revenueMinor: 0 }
        current.orders++
        if (order.status === 'delivered' || order.status === 'paid') current.revenueMinor += order.amount_minor
        productMap.set(order.product_id, current)
        methodMap.set(order.method, (methodMap.get(order.method) ?? 0) + 1)
      }
      const counts = await stockCounts(ownStore.id)
      const products = (await env.DB.prepare('SELECT id, title, type, low_stock_threshold FROM store_products WHERE store_id=? AND active=1 LIMIT 500').bind(ownStore.id).all<{ id: string; title: string; type: string; low_stock_threshold: number }>()).results
      const lowStock = products.filter(product => product.type === 'code' && (counts.get(product.id) ?? 0) <= Number(product.low_stock_threshold ?? 5)).map(product => ({ productId: product.id, title: product.title, available: counts.get(product.id) ?? 0, threshold: Number(product.low_stock_threshold ?? 5) }))
      return json({
        days,
        totals: { orders: orders.length, paidOrders: paid.length, revenueMinor, freeClaims: orders.filter(order => order.method === 'free').length, cancelled: orders.filter(order => order.status === 'cancelled').length, averageOrderMinor: paid.length ? Math.round(revenueMinor / paid.length) : 0 },
        byDay: [...byDayMap.values()],
        byProduct: [...productMap.values()].sort((a, b) => b.revenueMinor - a.revenueMinor).slice(0, 10),
        byMethod: [...methodMap.entries()].map(([method, count]) => ({ method, count })),
        lowStock,
      })
    }

    if (path === '/api/store/orders/evidence' && method === 'GET') {
      if (!account || !ownStore) return fail('Store not found', 404)
      const orderId = validateText(new URL(request.url).searchParams.get('id') ?? '', 120)
      const order = await env.DB.prepare('SELECT * FROM store_orders WHERE id=?').bind(orderId).first<StoreOrderRow>()
      if (!order || order.store_id !== ownStore.id) return fail('Order not found', 404)
      const product = await env.DB.prepare('SELECT id,title,type,tier FROM store_products WHERE id=?').bind(order.product_id).first<{ id: string; title: string; type: string; tier: string }>()
      const slip = await env.DB.prepare('SELECT status,amount_minor,slip_at,created_at FROM used_slips WHERE consumed_by_type=? AND consumed_by_id=?').bind('store_order', order.id).first<{ status: string; amount_minor: number; slip_at: number; created_at: number }>().catch(() => null)
      let deliveredCodes: string[] = []
      if (order.delivered_enc) {
        try { const parsed = JSON.parse(await decryptValue(order.delivered_enc, env)); if (Array.isArray(parsed)) deliveredCodes = parsed.map(String) } catch {}
      }
      const maskedCodes = deliveredCodes.map(code => code.length > 8 ? `${code.slice(0, 4)}…${code.slice(-2)}` : '••••')
      const keyIds: string[] = []
      for (const code of deliveredCodes.slice(0, 10)) {
        const keyRow = await env.DB.prepare('SELECT id FROM keys WHERE value=?').bind(code).first<{ id: string }>().catch(() => null)
        if (keyRow) keyIds.push(keyRow.id)
      }
      let keyEvents = 0
      let lastActiveAt: number | null = null
      if (keyIds.length) {
        const placeholders = keyIds.map(() => '?').join(',')
        const usage = await env.DB.prepare(`SELECT COUNT(*) AS total, MAX(created_at) AS last_active FROM key_check_events WHERE key_id IN (${placeholders})`).bind(...keyIds).first<{ total: number; last_active: number | null }>().catch(() => null)
        keyEvents = Number(usage?.total ?? 0)
        lastActiveAt = usage?.last_active ?? null
      }
      const packet = {
        generatedAt: Date.now(),
        order: {
          id: order.id,
          storeId: order.store_id,
          productId: order.product_id,
          quantity: order.quantity,
          amountMinor: order.amount_minor,
          currency: order.currency,
          method: order.method,
          status: order.status,
          providerOrderId: order.provider_order_id,
          providerTxn: order.provider_txn,
          createdAt: order.created_at,
          paidAt: order.paid_at,
          deliveredAt: order.delivered_at,
        },
        store: { id: ownStore.id, slug: ownStore.slug, name: ownStore.name },
        product: product ? { id: product.id, title: product.title, type: product.type, tier: product.tier } : null,
        payment: {
          method: order.method,
          amountMinor: order.amount_minor,
          currency: order.currency,
          slipTransRefTail: order.slip_transref ? `…${order.slip_transref.slice(-4)}` : '',
          slipVerified: !!slip && slip.status === 'consumed',
          slip: slip ? { status: slip.status, amountMinor: slip.amount_minor, slipAt: slip.slip_at, consumedAt: slip.created_at } : null,
        },
        delivery: { deliveredAt: order.delivered_at, count: deliveredCodes.length, maskedCodes },
        licenseUsage: { keyEvents, lastActiveAt },
      }
      return json({ evidence: packet })
    }

    if (path === '/api/store/orders' && method === 'GET') {
      if (!account || !ownStore) return fail('Store not found', 404)
      const rows = await env.DB.prepare('SELECT o.*, p.title AS product_title FROM store_orders o JOIN store_products p ON p.id = o.product_id WHERE o.store_id=? ORDER BY o.created_at DESC LIMIT 200').bind(ownStore.id).all()
      return json({ orders: rows.results })
    }

    if (path === '/api/store/orders/status' && method === 'POST') {
      if (!account || !ownStore) return fail('Store not found', 404)
      const body = await bodyJson(request)
      const orderId = validateText(body.id, 120)
      const order = await env.DB.prepare('SELECT * FROM store_orders WHERE id=?').bind(orderId).first<StoreOrderRow>()
      if (!order || order.store_id !== ownStore.id) return fail('Order not found', 404)
      const product = await env.DB.prepare('SELECT type FROM store_products WHERE id=?').bind(order.product_id).first<{ type: string }>()
      if (body.action === 'confirm-paid') {
        await env.DB.prepare("UPDATE store_orders SET status='paid', paid_at=COALESCE(paid_at,?) WHERE id=? AND status IN ('pending','review')").bind(Date.now(), orderId).run()
        const delivered = await fulfillStoreOrder(env, orderId)
        return json({ ok: true, delivered: delivered !== null })
      }
      if (body.action === 'cancel') {
        await env.DB.prepare("UPDATE store_orders SET status='cancelled' WHERE id=? AND status IN ('pending','review')").bind(orderId).run()
        await env.DB.prepare('UPDATE store_stock SET claimed_order_id=NULL, claimed_at=NULL WHERE claimed_order_id=?').bind(orderId).run().catch(() => {})
        return json({ ok: true })
      }
      if (body.action === 'deliver-service' && product?.type === 'service') {
        const now = Date.now()
        await env.DB.prepare("UPDATE store_orders SET status='delivered', paid_at=COALESCE(paid_at,?), delivered_at=? WHERE id=? AND status IN ('pending','review','paid')").bind(now, now, orderId).run()
        await env.DB.prepare('UPDATE store_products SET sold_count=sold_count+? WHERE id=?').bind(order.quantity, order.product_id).run()
        return json({ ok: true })
      }
      return fail('Invalid action', 400)
    }

    if (path === '/api/store/orders/refund' && method === 'POST') {
      if (!account || !ownStore) return fail('Store not found', 404)
      const body = await bodyJson(request)
      const orderId = validateText(body.id, 120)
      const reason = validateText(body.reason, 500)
      const order = await env.DB.prepare('SELECT * FROM store_orders WHERE id=?').bind(orderId).first<StoreOrderRow>()
      if (!order || order.store_id !== ownStore.id) return fail('Order not found', 404)
      if (order.status !== 'delivered' && order.status !== 'paid') return fail('Only paid or delivered orders can be refunded', 409)
      const now = Date.now()
      let delivered: string[] = []
      if (order.delivered_enc) {
        try { const parsed = JSON.parse(await decryptValue(order.delivered_enc, env)); if (Array.isArray(parsed)) delivered = parsed.map(String) } catch {}
      }
      let frozen = 0
      const frozenUntil = now + 3650 * 86400000
      for (const value of delivered) {
        const result = await env.DB.prepare('UPDATE keys SET frozen_until=?, frozen_at=COALESCE(frozen_at,?) WHERE value=? AND (frozen_until IS NULL OR frozen_until<?)').bind(frozenUntil, now, value, now).run() as { meta?: { changes?: number } }
        frozen += result?.meta?.changes ?? 0
      }
      const refunded = await env.DB.prepare("UPDATE store_orders SET status='refunded' WHERE id=? AND status IN ('delivered','paid')").bind(orderId).run() as { meta?: { changes?: number } }
      if (!refunded?.meta?.changes) return fail('Order was already processed', 409)
      await env.DB.prepare('UPDATE store_orders SET refund_reason=? WHERE id=?').bind(reason.slice(0, 500), orderId).run().catch(() => {})
      await logModeration(env, account.id, 'order.refund', 'store_order', orderId, reason)
      await audit(env, account.id, 'store.order_refund', 'store_order', orderId, `${frozen} keys frozen · ${reason}`)
      const productRow = await env.DB.prepare('SELECT project_id FROM store_products WHERE id=?').bind(order.product_id).first<{ project_id: string }>().catch(() => null)
      if (productRow?.project_id) void emitWebhook(env, productRow.project_id, 'order.refunded', { orderId, reason, frozenKeys: frozen }).catch(() => {})
      return json({ ok: true, frozenKeys: frozen })
    }

    const slugMatch = path.match(/^\/api\/store\/([^/]+)(?:\/(.*))?$/)
    if (slugMatch) {
      const slug = slugMatch[1]!
      const subpath = slugMatch[2] ?? ''
      const store = await storeBySlug(slug)
      if (!store || store.status !== 'active') return fail('Store not found', 404)

      if (subpath === '' && method === 'GET') {
        const products = (await env.DB.prepare('SELECT * FROM store_products WHERE store_id=? AND active=1 ORDER BY created_at DESC LIMIT 500').bind(store.id).all<StoreProductRow>()).results
        const counts = await stockCounts(store.id)
        return json({ store: { id: store.id, slug: store.slug, name: store.name, logo: store.logo, currency: store.currency, payments: { stripe: !!store.stripe_secret_enc, paypal: !!store.paypal_client_id, slip: !!store.slipok_key_enc && !!store.bank_info } }, products: products.map(row => publicProduct(row, counts)) })
      }

      const productMatch = subpath.match(/^product\/([^/]+)$/)
      if (productMatch && method === 'GET') {
        const product = await env.DB.prepare('SELECT * FROM store_products WHERE id=? AND store_id=? AND active=1').bind(productMatch[1], store.id).first<StoreProductRow>()
        if (!product) return fail('Product not found', 404)
        const counts = await stockCounts(store.id)
        return json({ store: { id: store.id, slug: store.slug, name: store.name, logo: store.logo, currency: store.currency, payments: { stripe: !!store.stripe_secret_enc, paypal: !!store.paypal_client_id, slip: !!store.slipok_key_enc && !!store.bank_info } }, product: publicProduct(product, counts) })
      }

      if (subpath === 'coupon-preview' && method === 'POST') {
        const body = await bodyJson(request)
        const product = await env.DB.prepare('SELECT * FROM store_products WHERE id=? AND store_id=? AND active=1').bind(validateText(body.productId, 120), store.id).first<StoreProductRow>()
        if (!product) return fail('Product not found', 404)
        const quantity = Math.min(10, Math.max(1, Math.floor(Number(body.quantity)) || 1))
        const baseMinor = product.price_minor * quantity
        const loaded = await loadCoupon(store.id, body.couponCode, baseMinor)
        if ('error' in loaded) return fail(loaded.error, 400)
        return json({ ok: true, discountMinor: loaded.discountMinor, amountMinor: baseMinor - loaded.discountMinor, couponCode: loaded.coupon.code })
      }

      if (subpath === 'orders' && method === 'POST') {
        if (!(await rateLimit(env, 'storeorder', request, 10, 3600))) return fail('Too many requests', 429)
        const body = await bodyJson(request)
        const productId = validateText(body.productId, 120)
        const product = await env.DB.prepare('SELECT * FROM store_products WHERE id=? AND store_id=? AND active=1').bind(productId, store.id).first<StoreProductRow>()
        if (!product) return fail('Product not found', 404)
        const quantity = Math.floor(Number(body.quantity))
        if (!Number.isFinite(quantity) || quantity < 1 || quantity > 10) return fail('Invalid quantity')
        const dropNow = Date.now()
        if (product.drop_start_at && dropNow < product.drop_start_at) return fail('This drop has not started yet', 409)
        if (product.drop_end_at && dropNow > product.drop_end_at) return fail('This drop has ended', 409)
        const isFree = product.price_minor === 0
        let methodChoice = isFree ? 'free' : body.method === 'stripe' || body.method === 'paypal' || body.method === 'slip' ? body.method : ''
        if (!methodChoice) return fail('Invalid payment method')
        if (isFree && quantity !== 1) return fail('Free products are limited to 1 per claim')
        if (methodChoice === 'stripe' && !store.stripe_secret_enc) return fail('Stripe is not configured for this store', 400)
        if (methodChoice === 'paypal' && (!store.paypal_client_id || !store.paypal_secret_enc)) return fail('PayPal is not configured for this store', 400)
        if (methodChoice === 'slip' && (!store.slipok_key_enc || !store.bank_info)) return fail('Bank transfer is not configured for this store', 400)
        if (product.type === 'code') {
          const counts = await stockCounts(store.id)
          if ((counts.get(product.id) ?? 0) < quantity) return fail('Out of stock', 409)
        }
        let fields: Array<{ key: string; label: string; required?: boolean }> = []
        try { const parsed = JSON.parse(product.fields_json); if (Array.isArray(parsed)) fields = parsed } catch {}
        const formInput = (body.form ?? {}) as Record<string, unknown>
        const form: Record<string, string> = {}
        for (const field of fields) {
          const value = typeof formInput[field.key] === 'string' ? String(formInput[field.key]).slice(0, 500) : ''
          if (field.required && !value.trim()) return fail(`Please fill in ${field.label}`, 400)
          form[field.key] = value
        }
        let amountMinor = product.price_minor * quantity
        let discountMinor = 0
        let appliedCoupon: CouponRow | null = null
        if (!isFree && typeof body.couponCode === 'string' && body.couponCode.trim()) {
          const loaded = await loadCoupon(store.id, body.couponCode, amountMinor)
          if ('error' in loaded) return fail(loaded.error, 400)
          appliedCoupon = loaded.coupon
          discountMinor = loaded.discountMinor
          amountMinor = Math.max(0, amountMinor - discountMinor)
          if (amountMinor === 0) methodChoice = 'free'
        }
        const receiptToken = secret('rcpt')
        const receiptHash = await sha256hex(receiptToken)
        const orderId = uid()
        const now = Date.now()
        const origin = new URL(request.url).origin
        let freeClaimKey = ''
        if (isFree) {
          const identityField = fields.find(field => /email|discord|user|name/i.test(field.key + field.label))
          const identity = (identityField ? form[identityField.key] : '')?.trim().toLowerCase() || (request.headers.get('cf-connecting-ip') ?? 'unknown')
          freeClaimKey = await sha256hex(`${product.id}|${identity}`)
          const recent = await env.DB.prepare('SELECT id FROM free_claims WHERE product_id=? AND claim_key=? AND created_at>?').bind(product.id, freeClaimKey, now - 86400000).first<{ id: string }>().catch(() => null)
          if (recent) return fail('This free item is limited to 1 claim per day', 409)
          const claimed = await env.DB.prepare('INSERT INTO free_claims (id,product_id,claim_key,order_id,created_at) VALUES (?,?,?,?,?)').bind(uid(), product.id, freeClaimKey, orderId, now).run() as { meta?: { changes?: number } }
          if (!claimed?.meta?.changes) return fail('This free item is limited to 1 claim per day', 409)
        }
        if (product.type === 'code') {
          await env.DB.prepare("UPDATE store_stock SET claimed_order_id=NULL, claimed_at=NULL WHERE claimed_order_id IN (SELECT id FROM store_orders WHERE status='pending' AND expires_at<?)").bind(now).run().catch(() => {})
          const reservedIds: string[] = []
          let reservationFailed = false
          for (let i = 0; i < quantity && !reservationFailed; i++) {
            let claimed = false
            for (let attempt = 0; attempt < 3 && !claimed; attempt++) {
              const stock = await env.DB.prepare('SELECT id FROM store_stock WHERE product_id=? AND claimed_order_id IS NULL AND COALESCE(disabled,0)=0 ORDER BY created_at LIMIT 1').bind(product.id).first<{ id: string }>()
              if (!stock) { reservationFailed = true; break }
              const updated = await env.DB.prepare('UPDATE store_stock SET claimed_order_id=?, claimed_at=? WHERE id=? AND claimed_order_id IS NULL').bind(orderId, now, stock.id).run() as { meta?: { changes?: number } }
              if ((updated?.meta?.changes ?? 1) > 0) { reservedIds.push(stock.id); claimed = true }
            }
            if (!claimed) reservationFailed = true
          }
          if (reservationFailed) {
            for (const reservedId of reservedIds) await env.DB.prepare('UPDATE store_stock SET claimed_order_id=NULL, claimed_at=NULL WHERE id=? AND claimed_order_id=?').bind(reservedId, orderId).run().catch(() => {})
            if (freeClaimKey) await env.DB.prepare('DELETE FROM free_claims WHERE order_id=?').bind(orderId).run().catch(() => {})
            return fail('Out of stock', 409)
          }
        }
        await env.DB.prepare('INSERT INTO store_orders (id,store_id,product_id,quantity,form_json,amount_minor,discount_minor,currency,method,status,provider_order_id,provider_txn,slip_transref,delivered_enc,receipt_hash,expires_at,created_at,paid_at,delivered_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
          .bind(orderId, store.id, product.id, quantity, JSON.stringify(form), amountMinor, discountMinor, store.currency, methodChoice, 'pending', '', '', '', '', receiptHash, now + 1800000, now, null, null).run()
        if (appliedCoupon) {
          await env.DB.prepare('INSERT INTO coupon_redemptions (id,coupon_id,order_id,discount_minor,created_at) VALUES (?,?,?,?,?)').bind(uid(), appliedCoupon.id, orderId, discountMinor, now).run().catch(() => {})
          await env.DB.prepare('UPDATE coupons SET used_count=used_count+1 WHERE id=?').bind(appliedCoupon.id).run().catch(() => {})
        }
        if (amountMinor === 0) {
          await env.DB.prepare("UPDATE store_orders SET status='paid', paid_at=? WHERE id=?").bind(now, orderId).run()
          await fulfillStoreOrder(env, orderId)
          return json({ ok: true, orderId, receiptToken, delivered: true })
        }
        if (methodChoice === 'stripe') {
          const stripeKey = await decryptValue(store.stripe_secret_enc, env)
          const params = new URLSearchParams()
          params.set('mode', 'payment')
          params.set('success_url', `${origin}/store/${slug}/order/${orderId}?t=${receiptToken}`)
          params.set('cancel_url', `${origin}/store/${slug}/product/${product.id}?cancelled=1`)
          params.set('line_items[0][quantity]', String(quantity))
          params.set('line_items[0][price_data][currency]', store.currency.toLowerCase())
          params.set('line_items[0][price_data][unit_amount]', String(product.price_minor))
          params.set('line_items[0][price_data][product_data][name]', product.title.slice(0, 250))
          params.set('metadata[orderId]', orderId)
          params.set('metadata[storeId]', store.id)
          const sessionResponse = await fetch('https://api.stripe.com/v1/checkout/sessions', {
            method: 'POST',
            headers: { authorization: `Bearer ${stripeKey}`, 'content-type': 'application/x-www-form-urlencoded' },
            body: params.toString(),
          })
          const session = await sessionResponse.json().catch(() => null) as { id?: string; url?: string } | null
          if (!sessionResponse.ok || !session?.url) return fail('Payment provider error', 502)
          await env.DB.prepare('UPDATE store_orders SET provider_order_id=? WHERE id=?').bind(session.id ?? '', orderId).run()
          return json({ ok: true, orderId, receiptToken, checkoutUrl: session.url })
        }
        if (methodChoice === 'paypal') {
          const accessToken = await paypalAccessToken(env, store)
          const orderResponse = await fetch('https://api-m.paypal.com/v2/checkout/orders', {
            method: 'POST',
            headers: { authorization: `Bearer ${accessToken}`, 'content-type': 'application/json' },
            body: JSON.stringify({ intent: 'CAPTURE', purchase_units: [{ reference_id: orderId, description: product.title.slice(0, 127), amount: { currency_code: store.currency, value: (amountMinor / 100).toFixed(2) } }] }),
          })
          const paypalOrder = await orderResponse.json().catch(() => null) as { id?: string; links?: Array<{ rel?: string; href?: string }> } | null
          const approveUrl = paypalOrder?.links?.find(link => link.rel === 'approve')?.href
          if (!orderResponse.ok || !paypalOrder?.id || !approveUrl) return fail('Payment provider error', 502)
          await env.DB.prepare('UPDATE store_orders SET provider_order_id=? WHERE id=?').bind(paypalOrder.id, orderId).run()
          const pending = json({ ok: true, orderId, receiptToken, approveUrl })
          pending.headers.append('set-cookie', `lc_pending=${encodeURIComponent(`${orderId}:${receiptToken}`)}; HttpOnly${new URL(request.url).protocol === 'https:' ? '; Secure' : ''}; SameSite=Lax; Path=/; Max-Age=1800`)
          return pending
        }
        return json({ ok: true, orderId, receiptToken, bankInfo: store.bank_info })
      }

      if (subpath === 'order-recover' && method === 'POST') {
        const body = await bodyJson(request)
        const recoverOrderId = validateText(body.orderId, 120)
        const proof = validateText(body.proof, 500).trim().toLowerCase()
        if (!proof || proof.length < 3) return fail('Enter the email, Discord, or username used at checkout', 400)
        if (!(await rateLimit(env, 'orderrecover', request, 5, 3600, recoverOrderId))) return fail('Too many attempts', 429)
        const order = await env.DB.prepare('SELECT * FROM store_orders WHERE id=? AND store_id=?').bind(recoverOrderId, store.id).first<StoreOrderRow>()
        if (!order) return fail('Order not found', 404)
        if (order.status === 'cancelled' || order.status === 'failed') return fail('This order cannot be recovered', 409)
        let formValues: string[] = []
        try { const parsed = JSON.parse(order.form_json); if (parsed && typeof parsed === 'object') formValues = Object.values(parsed).map(value => String(value).trim().toLowerCase()) } catch {}
        if (!formValues.some(value => value === proof)) return fail('Details do not match this order', 403)
        const receiptToken = secret('rcpt')
        await env.DB.prepare('UPDATE store_orders SET receipt_hash=? WHERE id=?').bind(await sha256hex(receiptToken), order.id).run()
        return json({ ok: true, orderId: order.id, receiptToken })
      }

      if (subpath === 'pending-order' && method === 'GET') {
        const raw = cookieValue(request, 'lc_pending')
        const pendingOrderId = raw.split(':')[0] ?? ''
        if (!pendingOrderId) return fail('No pending order', 404)
        const order = await env.DB.prepare('SELECT id FROM store_orders WHERE id=? AND store_id=?').bind(pendingOrderId, store.id).first<{ id: string }>()
        if (!order) return fail('No pending order', 404)
        return json({ orderId: order.id })
      }

      const receiptMatch = subpath.match(/^order\/([^/]+)$/)
      if (receiptMatch && method === 'GET') {
        const receiptToken = new URL(request.url).searchParams.get('t') ?? ''
        if (!receiptToken) return fail('Missing receipt token', 400)
        const order = await env.DB.prepare('SELECT * FROM store_orders WHERE id=? AND store_id=?').bind(receiptMatch[1], store.id).first<StoreOrderRow>()
        if (!order) return fail('Order not found', 404)
        if (!equalTime(await sha256hex(receiptToken), order.receipt_hash)) return fail('Invalid receipt token', 403)
        let delivered: string[] = []
        const receiptExpired = order.delivered_at !== null && Date.now() - order.delivered_at > 30 * 86400000
        if (!receiptExpired && order.status === 'delivered' && order.delivered_enc) {
          try { const parsed = JSON.parse(await decryptValue(order.delivered_enc, env)); if (Array.isArray(parsed)) delivered = parsed.map(String) } catch {}
        }
        return json({ order: { id: order.id, status: order.status, method: order.method, amountMinor: order.amount_minor, currency: order.currency, quantity: order.quantity, createdAt: order.created_at, paidAt: order.paid_at, deliveredAt: order.delivered_at }, delivered, expired: receiptExpired })
      }

      const captureMatch = subpath.match(/^order\/([^/]+)\/capture$/)
      if (captureMatch && method === 'POST') {
        const order = await env.DB.prepare('SELECT * FROM store_orders WHERE id=? AND store_id=?').bind(captureMatch[1], store.id).first<StoreOrderRow>()
        if (!order || order.method !== 'paypal') return fail('Order not found', 404)
        let receiptToken = request.headers.get('x-receipt-token') ?? ''
        if (!receiptToken) {
          const raw = cookieValue(request, 'lc_pending')
          const [cookieOrderId, cookieToken] = raw.split(':')
          if (cookieOrderId === order.id && cookieToken) receiptToken = cookieToken
        }
        if (!receiptToken || !equalTime(await sha256hex(receiptToken), order.receipt_hash)) return fail('Invalid receipt token', 403)
        const clearPending = (response: Response) => { response.headers.append('set-cookie', 'lc_pending=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0'); return response }
        if (order.status === 'delivered') return clearPending(json({ ok: true, delivered: true, receiptToken }))
        const accessToken = await paypalAccessToken(env, store)
        const captureResponse = await fetch(`https://api-m.paypal.com/v2/checkout/orders/${encodeURIComponent(order.provider_order_id)}/capture`, { method: 'POST', headers: { authorization: `Bearer ${accessToken}`, 'content-type': 'application/json' } })
        const capture = await captureResponse.json().catch(() => null) as { purchase_units?: Array<{ payments?: { captures?: Array<{ id?: string; status?: string; amount?: { value?: string; currency_code?: string } }> } }> } | null
        const captured = capture?.purchase_units?.[0]?.payments?.captures?.[0]
        if (!captureResponse.ok || captured?.status !== 'COMPLETED') return fail('Payment not completed', 400)
        await env.DB.prepare("UPDATE store_orders SET status='paid', provider_txn=?, paid_at=COALESCE(paid_at,?) WHERE id=? AND status IN ('pending','review')").bind(captured.id ?? '', Date.now(), order.id).run()
        await fulfillStoreOrder(env, order.id)
        return clearPending(json({ ok: true, delivered: true, receiptToken }))
      }

      const slipMatch = subpath.match(/^order\/([^/]+)\/slip$/)
      if (slipMatch && method === 'POST') {
        const order = await env.DB.prepare('SELECT * FROM store_orders WHERE id=? AND store_id=?').bind(slipMatch[1], store.id).first<StoreOrderRow>()
        if (!order || order.method !== 'slip') return fail('Order not found', 404)
        const receiptToken = request.headers.get('x-receipt-token') ?? ''
        if (!receiptToken || !equalTime(await sha256hex(receiptToken), order.receipt_hash)) return fail('Invalid receipt token', 403)
        if (!(await rateLimit(env, 'storeslip', request, 5, 3600, order.id))) return fail('Too many requests', 429)
        const formData = await request.formData().catch(() => null)
        const file = formData?.get('slip')
        if (!formData || !(file instanceof File) || file.size === 0 || file.size > 5242880) return fail('Upload a payment slip image under 5 MB', 400)
        if (Date.now() > order.expires_at && order.status === 'pending') return fail('This order has expired', 400)
        const fileBytes = new Uint8Array(await file.arrayBuffer())
        if (!isRasterImageBytes(fileBytes)) return fail('Upload a PNG, JPEG, or WebP slip image', 400)
        if (!store.slipok_key_enc) return fail('Slip verification is not configured', 400)
        const slipokKey = await decryptValue(store.slipok_key_enc, env)
        const slipData = await verifySlipOk(slipokKey, fileBytes, file.name || 'slip.png', file.type || 'image/png')
        const info: SlipInfo = slipData ? await parseSlipInfo(slipData) : { transRef: '', transRefHash: '', amountMinor: 0, receiverDigits: '', slipAt: 0 }
        const transRef = info.transRef
        const expectedAccounts = store.bank_info.match(/\d{9,}/g) ?? []
        const expectedAccount = expectedAccounts.sort((a, b) => b.length - a.length)[0] ?? ''
        let reason = ''
        if (!slipData) reason = 'Slip verification service unavailable'
        else if (info.amountMinor !== order.amount_minor) reason = 'Slip amount does not match the order total'
        else reason = slipInfoProblem(info, expectedAccount)
        if (!reason) reason = await claimSlip(env, info, 'consume', 'store_order', order.id)
        await recordSlipAttempt(env, info.transRefHash, '', 'store_order', order.id, !reason, reason)
        if (reason) {
          await env.DB.prepare("UPDATE store_orders SET status='review' WHERE id=? AND status='pending'").bind(order.id).run()
          if (transRef) await env.DB.prepare('UPDATE store_orders SET slip_transref=? WHERE id=? AND slip_transref=\'\'').bind(transRef, order.id).run().catch(() => {})
          return json({ ok: false, review: true, reason })
        }
        await env.DB.prepare("UPDATE store_orders SET status='paid', slip_transref=?, paid_at=? WHERE id=? AND status IN ('pending','review')").bind(transRef, Date.now(), order.id).run()
        await fulfillStoreOrder(env, order.id)
        return json({ ok: true, delivered: true })
      }

      return fail('Store route not found', 404)
    }
  }

  if (path === '/api/key/checkpoints' && method === 'GET') {
    const keyValue = validateText(url.searchParams.get('key') ?? '', 256)
    const session = await env.DB.prepare('SELECT id,status FROM reward_sessions WHERE key_value=?').bind(keyValue).first<{ id: string; status: string }>()
    if (!session) return json({ completed: 0, total: 0, steps: [] })
    const steps = await sessionSteps(env, session.id)
    return json({
      completed: steps.filter(step => step.status === 'completed').length,
      total: steps.length,
      steps: steps.map(step => ({ index: step.step_index, provider: step.provider, label: step.label, status: step.status })),
    })
  }

  if (path === '/api/reward/steps' && method === 'GET') {
    const sessionId = validateText(url.searchParams.get('session') ?? '', 120)
    const session = await env.DB.prepare('SELECT id,status,key_value FROM reward_sessions WHERE id=?').bind(sessionId).first<{ id: string; status: string; key_value: string }>()
    if (!session) return fail('Reward session not found', 404)
    const steps = await sessionSteps(env, sessionId)
    return json({
      sessionId,
      status: session.status,
      key: session.key_value || null,
      steps: await Promise.all(steps.map(async step => ({
        index: step.step_index,
        provider: step.provider,
        label: step.label,
        status: step.status,
        targetLink: step.target_link,
        adLink: step.ad_link,
        token: await stepToken(env, sessionId, step.step_index),
      }))),
    })
  }

  if (path === '/api/getkey/choose' && method === 'POST') {
    if (!(await rateLimit(env, 'getkeycreate', request, 5, 3600))) return fail('Too many requests', 429)
    const body = await bodyJson(request)
    const projectId = validateText(body.projectId, 120)
    const provider = typeof body.provider === 'string' ? body.provider : ''
    const hwid = validateText(typeof body.hwid === 'string' ? body.hwid : '', 60).replace(/[\r\n|:=&]/g, '')
    if (hwid === 'unknown') return fail('HWID is required', 400)
    const project = await env.DB.prepare('SELECT * FROM projects WHERE id=?').bind(projectId).first<Project>()
    if (!project) return fail('Project not found', 404)
    if (!checkpointProviders(parseCheckpoints(project.checkpoints)).includes(provider)) return fail('Provider not available for this project', 400)
    const ip = request.headers.get('cf-connecting-ip') ?? ''
    const cutoff = Date.now() - 30 * 60 * 1000
    const existing = ip ? await env.DB.prepare("SELECT rs.id, rs.hwid, (SELECT provider FROM reward_session_steps WHERE session_id=rs.id ORDER BY step_index LIMIT 1) AS provider FROM reward_sessions rs WHERE rs.ip=? AND rs.project_id=? AND rs.status='pending' AND rs.created_at>=? ORDER BY rs.created_at DESC LIMIT 1").bind(ip, project.id, cutoff).first<{ id: string; hwid: string | null; provider: string }>() : null
    let sessionId: string
    if (existing && existing.provider === provider && (!existing.hwid || existing.hwid === hwid)) {
      sessionId = existing.id
      await env.DB.prepare("UPDATE reward_sessions SET hwid=? WHERE id=? AND (hwid IS NULL OR hwid='' OR hwid=?)").bind(hwid, sessionId, hwid).run()
    } else {
      const created = await createRewardSession(env, project.owner_id, project.id, provider, request)
      if (!created) return fail('Project not found', 404)
      sessionId = created.id
      await env.DB.prepare('UPDATE reward_sessions SET hwid=? WHERE id=?').bind(hwid, sessionId).run()
    }
    const step = await env.DB.prepare('SELECT ad_link, target_link FROM reward_session_steps WHERE session_id=? ORDER BY step_index LIMIT 1').bind(sessionId).first<{ ad_link: string; target_link: string }>()
    const redirectUrl = step?.ad_link || step?.target_link || ''
    if (!redirectUrl) return fail('No checkpoint link configured', 400)
    return json({ sessionId, redirectUrl })
  }

  if (path === '/api/reward/open' && method === 'POST') {
    if (!(await rateLimit(env, 'rewardopen', request, 30, 60))) return fail('Too many requests', 429)
    const body = await bodyJson(request)
    const sessionId = validateText(body.sessionId, 120)
    const index = Number(body.index)
    if (!Number.isInteger(index) || index < 0 || index > 9) return fail('Invalid step', 400)
    const session = await env.DB.prepare('SELECT id,ip,status FROM reward_sessions WHERE id=?').bind(sessionId).first<{ id: string; ip: string; status: string }>()
    if (!session || session.status !== 'pending') return fail('Reward session not found', 404)
    const ip = request.headers.get('cf-connecting-ip') ?? ''
    if (session.ip && ip && session.ip !== ip) return fail('Invalid session', 401)
    const step = await env.DB.prepare('SELECT id,opened_at FROM reward_session_steps WHERE session_id=? AND step_index=?').bind(sessionId, index).first<{ id: string; opened_at: number | null }>()
    if (!step) return fail('Step not found', 404)
    if (!step.opened_at) await env.DB.prepare('UPDATE reward_session_steps SET opened_at=? WHERE id=?').bind(Date.now(), step.id).run()
    return json({ ok: true })
  }

  if (path === '/api/reward/hwid' && method === 'POST') {
    if (!(await rateLimit(env, 'rewardhwid', request, 30, 60))) return fail('Too many requests', 429)
    const body = await bodyJson(request)
    const verified = await validStepToken(env, validateText(body.token, 512))
    if (!verified) return fail('Invalid step token', 400)
    const hwid = validateText(typeof body.hwid === 'string' ? body.hwid : '', 60, true).replace(/[\r\n|:=&]/g, '')
    if (!hwid || hwid === 'unknown') return fail('HWID is required', 400)
    const sessionRow = await env.DB.prepare('SELECT hwid FROM reward_sessions WHERE id=?').bind(verified.sessionId).first<{ hwid: string | null }>()
    if (sessionRow?.hwid && sessionRow.hwid !== hwid) return fail('HWID_LOCKED', 400)
    await env.DB.prepare("UPDATE reward_sessions SET hwid=? WHERE id=? AND status=? AND (hwid IS NULL OR hwid='' OR hwid=?)").bind(hwid, verified.sessionId, 'pending', hwid).run()
    return json({ ok: true })
  }

  if (path === '/api/reward/complete' && method === 'POST') {
    if (!(await rateLimit(env, 'reward', request, 30, 600))) return fail('Too many requests', 429)
    if (!(await requireVerify(request, env))) return fail('Human verification required', 403)
    const body = await bodyJson(request)
    const verified = await validStepToken(env, validateText(body.token, 512))
    if (!verified) return fail('Invalid step token', 400)
    const index = Number(body.index)
    if (!Number.isInteger(index) || index !== verified.index) return fail('Invalid step', 400)
    const submittedHwid = validateText(typeof body.hwid === 'string' ? body.hwid : '', 60, true).replace(/[\r\n|:=&]/g, '')
    if (submittedHwid && submittedHwid !== 'unknown') {
      const sessionHwid = (await env.DB.prepare('SELECT hwid FROM reward_sessions WHERE id=?').bind(verified.sessionId).first<{ hwid: string | null }>())?.hwid ?? null
      if (sessionHwid && sessionHwid !== submittedHwid) return fail('HWID_MISMATCH', 400)
      if (!sessionHwid) {
        try { await env.DB.prepare("UPDATE reward_sessions SET hwid=? WHERE id=? AND status=? AND (hwid IS NULL OR hwid='')").bind(submittedHwid, verified.sessionId, 'pending').run() } catch {}
      }
    }
    const ip = request.headers.get('cf-connecting-ip') ?? ''
    const key = await completeRewardStep(env, verified.sessionId, index, ip, true)
    if (!key) {
      const sessionRow = await env.DB.prepare('SELECT status FROM reward_sessions WHERE id=?').bind(verified.sessionId).first<{ status: string }>()
      if (sessionRow?.status !== 'completed') {
        const remaining = await env.DB.prepare("SELECT COUNT(*) AS c FROM reward_session_steps WHERE session_id=? AND status!='completed'").bind(verified.sessionId).first<{ c: number }>()
        return fail(remaining && remaining.c === 0 ? 'HWID required to generate key' : 'Step unavailable', 400)
      }
    }
    return json({ ok: true, key })
  }

  if (path === '/api/request' && method === 'POST') {
    if (!(await rateLimit(env, 'request', request, 10, 600))) return fail('Too many requests', 429)
    if (!(await requireVerify(request, env))) return fail('Human verification required', 403)
    const body = await bodyJson(request)
    const baseUrl = validateText(body.baseUrl ?? body.url, 2048)
    let parsed: URL
    try { parsed = new URL(baseUrl) } catch { return fail('Invalid base URL') }
    if (!['http:', 'https:'].includes(parsed.protocol)) return fail('Base URL must use HTTP or HTTPS')
    const owner = await env.DB.prepare("SELECT id FROM users WHERE role='owner' LIMIT 1").first<{ id: string }>()
    if (!owner) return fail('Workspace owner not found', 500)
    const ip = request.headers.get('cf-connecting-ip') ?? ''
    await env.DB.prepare('INSERT INTO messages (id,owner_id,from_user,base_url,body,created_at,read) VALUES (?,?,?,?,?,?,0)')
      .bind(uid(), owner.id, ip || 'external-program', baseUrl, validateText(body.body ?? '', 2000, true), Date.now()).run()
    return json({ ok: true })
  }

  if (path === '/api/lootlabs/postback' && (method === 'GET' || method === 'POST')) {
    const url = new URL(request.url)
    const body = method === 'POST' ? await bodyJson(request) : {}
    const clickId = String(url.searchParams.get('click_id') ?? body.click_id ?? '')
    const sessionId = String(url.searchParams.get('session') ?? body.session ?? clickId ?? '')
    const verified = await verifyLootLabsPostback(env, url)
    if (!verified || (clickId && clickId !== sessionId)) return fail('Invalid postback', 401)
    const session = await env.DB.prepare('SELECT id,project_id,ip FROM reward_sessions WHERE id=?').bind(sessionId).first<{ id: string; project_id: string; ip: string }>()
    if (!session) return fail('Reward session not found', 404)
    if (session.ip && verified.ip && session.ip !== verified.ip) return fail('Invalid postback', 401)
    const pendingStep = await env.DB.prepare("SELECT opened_at FROM reward_session_steps WHERE session_id=? AND provider='LootLabs' AND status='pending' ORDER BY step_index LIMIT 1").bind(sessionId).first<{ opened_at: number | null }>()
    if (pendingStep && !pendingStep.opened_at) return fail('Invalid postback', 401)
    const key = await completeProviderStep(env, sessionId, 'LootLabs')
    if (!key) return json({ ok: true, completed: true })
    return json({ key })
  }

  if (path === '/api/linkvertise/callback') {
    const sessionId = new URL(request.url).searchParams.get('session') ?? ''
    const session = await env.DB.prepare('SELECT id,project_id FROM reward_sessions WHERE id=?').bind(sessionId).first<{ id: string; project_id: string }>()
    if (!session) return fail('Reward session not found', 404)
    if (!(await verifyLinkvertise(request, env, session.project_id))) return fail('Invalid callback token', 401)
    const key = await completeProviderStep(env, sessionId, 'Linkvertise')
    if (!key) return json({ ok: true, completed: true })
    return json({ key })
  }

  const keyuiMatch = path.match(/^\/keyui\/([a-zA-Z0-9-]+)$/)
  if (keyuiMatch && method === 'GET') {
    let keyUiRow: { source: string } | null = null
    try { keyUiRow = await env.DB.prepare('SELECT source FROM project_keyuis WHERE project_id=?').bind(keyuiMatch[1]).first<{ source: string }>() } catch {}
    if (!keyUiRow) return text('error("LuaCentrix: custom key UI not found", 0)', 404)
    return text(keyUiRow.source, 200, { 'content-type': 'text/plain; charset=utf-8', 'x-content-type-options': 'nosniff', 'cache-control': 'no-store' })
  }

  if (path === '/keyui-template' && method === 'GET') {
    const headers: Record<string, string> = { 'content-type': 'text/plain; charset=utf-8', 'x-content-type-options': 'nosniff', 'cache-control': 'no-store' }
    if (url.searchParams.get('download') === '1') headers['content-disposition'] = 'attachment; filename="CentrixUI_KeyUI.luau"'
    return text(KEYUI_TEMPLATE, 200, headers)
  }

  if (path === '/lib/centrixui.luau' && method === 'GET') {
    return text(CENTRIXUI_LIB, 200, { 'content-type': 'text/plain; charset=utf-8', 'x-content-type-options': 'nosniff', 'cache-control': 'no-store' })
  }

  const keyuiIconMatch = path.match(/^\/keyui-icon\/([a-zA-Z0-9-]+)$/)
  if (keyuiIconMatch && method === 'GET') {
    if (!(await rateLimit(env, 'keyuiicon', request, 120, 300))) return text('rate limited', 429)
    let iconRow: { key_ui_icon?: string; key_ui_icon_updated_at?: number | null } | null = null
    try { iconRow = await env.DB.prepare('SELECT key_ui_icon, key_ui_icon_updated_at FROM projects WHERE id=?').bind(keyuiIconMatch[1]).first<{ key_ui_icon?: string; key_ui_icon_updated_at?: number | null }>() } catch {}
    const iconInfo = iconRow ? iconDataUrlInfo(iconRow.key_ui_icon ?? '') : null
    if (!iconInfo) return text('icon not found', 404)
    const cacheControl = url.searchParams.has('v') ? 'public, max-age=31536000, immutable' : 'no-store'
    const bytes = iconInfo.bytes
    return new Response(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer, { status: 200, headers: { 'content-type': iconInfo.mime, 'x-content-type-options': 'nosniff', 'cache-control': cacheControl } })
  }

  const bundleMatch = path.match(/^\/l\/([a-zA-Z0-9-]+)\/all$/)
  if (bundleMatch && method === 'GET') {
    const project = await env.DB.prepare('SELECT * FROM projects WHERE id=?').bind(bundleMatch[1]).first<Project>()
    if (!project) return text('error("LuaCentrix: project not found", 0)')
    const bundleScripts = (await env.DB.prepare('SELECT id FROM scripts WHERE project_id=? AND enabled=1 ORDER BY created_at ASC').bind(project.id).all<{ id: string }>()).results
    if (!bundleScripts.length) return text('error("LuaCentrix: project has no enabled scripts", 0)')
    const bundleGateMode = await loaderGateMode(env, project)
    const bundleKeyUiVersion = await customKeyUiVersion(env, project.id)
    const bundleDefaultKeyUiVersion = !bundleKeyUiVersion && bundleGateMode === 'verify' && keyUiSettings(project).enabled ? KEYUI_TEMPLATE_VERSION : null
    const bundleKeyUiConfig = bundleKeyUiVersion || bundleDefaultKeyUiVersion ? buildKeyUiConfigLua(url.origin, project, bundleScripts[0]!.id) : ''
    return text(buildLoader(url.origin, bundleScripts.map(item => item.id), project.place_ids, project.id, url.searchParams.get('channel') === 'beta' ? 'beta' : 'stable', { gateMode: bundleGateMode, customKeyUiVersion: bundleKeyUiVersion, defaultKeyUiVersion: bundleDefaultKeyUiVersion, keyUiConfigLua: bundleKeyUiConfig }), 200, { 'content-type': 'text/plain; charset=utf-8', 'x-content-type-options': 'nosniff' })
  }

  const loaderMatch = path.match(/^\/l\/([a-zA-Z0-9-]+)$/)
  if (loaderMatch && method === 'GET') {
    const script = await env.DB.prepare('SELECT * FROM scripts WHERE id=?').bind(loaderMatch[1]).first<ScriptRow>()
    if (!script || !script.enabled) return text('error("LuaCentrix: script not found or not enabled", 0)')
    const project = await env.DB.prepare('SELECT * FROM projects WHERE id=?').bind(script.project_id).first<Project>()
    if (!project) return text('error("LuaCentrix: project not found", 0)')
    const gateMode = await loaderGateMode(env, project)
    const customKeyUiVersionValue = await customKeyUiVersion(env, project.id)
    const defaultKeyUiVersionValue = !customKeyUiVersionValue && gateMode === 'verify' && keyUiSettings(project).enabled ? KEYUI_TEMPLATE_VERSION : null
    const keyUiConfigValue = customKeyUiVersionValue || defaultKeyUiVersionValue ? buildKeyUiConfigLua(url.origin, project, script.id) : ''
    return text(buildLoader(url.origin, [script.id], project.place_ids, project.id, url.searchParams.get('channel') === 'beta' ? 'beta' : 'stable', { gateMode, customKeyUiVersion: customKeyUiVersionValue, defaultKeyUiVersion: defaultKeyUiVersionValue, keyUiConfigLua: keyUiConfigValue }), 200, { 'content-type': 'text/plain; charset=utf-8', 'x-content-type-options': 'nosniff' })
  }

  const payloadMatch = path.match(/^\/p\/([a-zA-Z0-9-]+)$/)
  if (payloadMatch && method === 'GET') {
    if (!(await rateLimit(env, 'payload', request, 60, 300))) return text(DENIED_SOURCE)
    const token = url.searchParams.get('token') ?? ''
    const script = await env.DB.prepare('SELECT * FROM scripts WHERE id=?').bind(payloadMatch[1]).first<ScriptRow>()
    if (!script || !script.enabled) return text(DENIED_SOURCE)
    const project = await env.DB.prepare('SELECT * FROM projects WHERE id=?').bind(script.project_id).first<Project>()
    if (!project) return text(DENIED_SOURCE)
    const gateMode = await loaderGateMode(env, project)
    let keyIdForWatermark = script.id
    let sessionNonce: string | undefined
    if (gateMode === 'verify') {
      if (!token || token.length > 2000) return text(DENIED_SOURCE)
      const decoded = Buffer.from(token, 'base64url').toString('utf8')
      const parts = decoded.split('|')
      const signature = parts.pop()
      const session = parts.join('|')
      if (!session || !signature || !equalTime(signature, await signData(session, env.SIGNING_SECRET))) return text(DENIED_SOURCE)
      const sessionFields = session.split('|')
      const [keyId, scriptId, expiry, nonceValue, tokenIp, tokenHwid, tokenPlace] = sessionFields
      sessionNonce = nonceValue
      const sessionExp = sessionFields[7] ? Number(sessionFields[7]) : 0
      if (sessionExp && sessionExp <= Date.now()) return text(DENIED_SOURCE)
      const requestIp = request.headers.get('cf-connecting-ip') ?? ''
      const requestHwid = url.searchParams.get('hwid') ?? ''
      const requestPlace = url.searchParams.get('placeid') ?? ''
      if (Number(expiry) > 0 && Number(expiry) <= Date.now()) return text(DENIED_SOURCE)
      if (!tokenIp || tokenIp !== requestIp) return text(DENIED_SOURCE)
      if (tokenHwid && tokenHwid !== requestHwid) return text(DENIED_SOURCE)
      if (tokenPlace && tokenPlace !== requestPlace) return text(DENIED_SOURCE)
      const tokenScript = await env.DB.prepare('SELECT project_id FROM scripts WHERE id=?').bind(scriptId).first<{ project_id: string }>()
      if (!tokenScript || tokenScript.project_id !== script.project_id) return text(DENIED_SOURCE)
      const keyRow = await env.DB.prepare('SELECT id,project_id,status FROM keys WHERE id=?').bind(keyId).first<{ id: string; project_id: string; status: string }>()
      if (!keyRow || keyRow.status !== 'active' || keyRow.project_id !== script.project_id) return text(DENIED_SOURCE)
      keyIdForWatermark = keyRow.id
      if (!sessionExp) {
        const stored = await env.KV.get(`session:${keyRow.id}:${scriptId}:${requestIp}`)
        if (!stored || stored !== token) return text(DENIED_SOURCE)
      }
    }
    const channel = url.searchParams.get('channel') === 'beta' ? 'beta' : 'stable'
    let servedSource = script.source
    let servedVersionId = 'head'
    if (channel === 'beta') {
      try {
        const versions = JSON.parse(script.versions ?? '[]') as Array<{ source?: unknown; channel?: unknown }>
        if (Array.isArray(versions)) {
          const beta = [...versions].reverse().find(version => version && typeof version === 'object' && version.channel === 'beta' && typeof version.source === 'string')
          if (beta && typeof beta.source === 'string') { servedSource = beta.source; servedVersionId = 'beta' }
        }
      } catch {}
    } else {
      const selected = await selectScriptVersion(script, keyIdForWatermark)
      servedSource = selected.source
      servedVersionId = selected.versionId
    }
    const sourceHash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(servedSource))), byte => byte.toString(16).padStart(2, '0')).join('')
    const pinnedHash = await env.KV.get(`srchash:${script.id}:${channel}:${servedVersionId}`)
    if (pinnedHash && pinnedHash !== sourceHash) return text(DENIED_SOURCE)
    if (!pinnedHash) await env.KV.put(`srchash:${script.id}:${channel}:${servedVersionId}`, sourceHash)
    const watermark = (await signData(`${keyIdForWatermark}|${script.id}|${sessionNonce ?? ''}`, env.SIGNING_SECRET)).slice(0, 24)
    return text(`local _lcwm="${watermark}"\n${servedSource}`, 200, { 'content-type': 'text/plain; charset=utf-8', 'x-content-type-options': 'nosniff', 'x-lc-version': servedVersionId })
  }

  const rewardMatch = path.match(/^\/reward\/([a-zA-Z0-9-]+)$/)
  if (rewardMatch && method === 'GET') {
    const rawHwid = (url.searchParams.get('hwid') ?? '').trim().slice(0, 60)
    const hwidSuffix = rawHwid && rawHwid.toLowerCase() !== 'unknown' ? `?hwid=${encodeURIComponent(rawHwid)}` : ''
    return text('', 302, { location: `/get/${rewardMatch[1]}${hwidSuffix}` })
  }

  const getkeyMatch = path.match(/^\/get\/([a-zA-Z0-9-]+)$/)
  if (getkeyMatch && method === 'GET') {
    const session = await env.DB.prepare('SELECT id,project_id,hwid FROM reward_sessions WHERE id=?').bind(getkeyMatch[1]).first<{ id: string; project_id: string; hwid: string | null }>()
    if (!session) return text('Reward session not found', 404)
    const project = await env.DB.prepare('SELECT id,name,key_ui_icon,key_ui_icon_updated_at,checkpoints FROM projects WHERE id=?').bind(session.project_id).first<{ id: string; name: string; key_ui_icon?: string; key_ui_icon_updated_at?: number | null; checkpoints: string }>()
    if (!project) return text('Project not found', 404)
    let sessionHwid = session.hwid ?? ''
    const queryHwid = (url.searchParams.get('hwid') ?? '').trim().slice(0, 60).replace(/[\r\n|:=&]/g, '')
    if (!sessionHwid && queryHwid && queryHwid.toLowerCase() !== 'unknown') {
      await env.DB.prepare("UPDATE reward_sessions SET hwid=? WHERE id=? AND (hwid IS NULL OR hwid='')").bind(queryHwid, session.id).run()
      sessionHwid = queryHwid
    }
    const page = buildKeyPage({ projectId: project.id, projectName: project.name, iconUrl: keyUiIconUrl(url.origin, project), hwid: '', providers: checkpointProviders(parseCheckpoints(project.checkpoints)), sessionId: session.id, sessionHwid })
    return text(page, 200, { 'content-type': 'text/html; charset=utf-8' })
  }

  if (path === '/getkey' && method === 'GET') return text('<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Get a key · LuaCentrix</title><style>body{margin:0;min-height:100dvh;display:grid;place-items:center;background:radial-gradient(1200px 600px at 50% -10%,#17171B 0%,#0A0A0B 45%,#000 100%);color:#F5F5F5;font:14px/1.6 system-ui,sans-serif;padding:20px;text-align:center}.box{max-width:420px;background:linear-gradient(180deg,rgba(30,30,34,.85),rgba(8,8,9,.98));border-radius:20px;padding:32px}a{color:#A1A1AA}</style></head><body><div class="box"><h1 style="font-size:20px;margin:0 0 8px">Get a key</h1><p style="color:#A1A1AA;margin:0">Open the get key link provided by the creator to begin.</p></div></body></html>', 200, { 'content-type': 'text/html; charset=utf-8' })

  const realGetkeyMatch = path.match(/^\/getkey\/([a-zA-Z0-9-]+)$/)
  if (realGetkeyMatch && method === 'GET') {
    const session = await env.DB.prepare('SELECT id FROM reward_sessions WHERE id=?').bind(realGetkeyMatch[1]).first<{ id: string }>()
    if (session) return text('', 302, { location: `/get/${session.id}` })
    const project = await env.DB.prepare('SELECT id,name,key_ui_icon,key_ui_icon_updated_at,checkpoints FROM projects WHERE id=?').bind(realGetkeyMatch[1]).first<{ id: string; name: string; key_ui_icon?: string; key_ui_icon_updated_at?: number | null; checkpoints: string }>()
    if (!project) return text('Reward session not found', 404)
    const rawHwid = (url.searchParams.get('hwid') ?? '').trim().slice(0, 60).replace(/[\r\n|:=&]/g, '')
    const hwid = rawHwid.toLowerCase() === 'unknown' ? '' : rawHwid
    const page = buildKeyPage({ projectId: project.id, projectName: project.name, iconUrl: keyUiIconUrl(url.origin, project), hwid, providers: checkpointProviders(parseCheckpoints(project.checkpoints)) })
    return text(page, 200, { 'content-type': 'text/html; charset=utf-8' })
  }

  const hubPageMatch = path.match(/^\/hub\/([a-zA-Z0-9-]+)$/)
  if (hubPageMatch && method === 'GET') {
    const project = await env.DB.prepare('SELECT id FROM projects WHERE id=?').bind(hubPageMatch[1]).first<{ id: string }>()
    if (!project) return text('Hub not found', 404)
    return text(buildHubPage(project.id), 200, { 'content-type': 'text/html; charset=utf-8' })
  }

  const hubApiMatch = path.match(/^\/api\/hub\/([a-zA-Z0-9-]+)(\/reviews)?$/)
  if (hubApiMatch && method === 'GET' && !hubApiMatch[2]) {
    const project = await env.DB.prepare('SELECT id, name FROM projects WHERE id=?').bind(hubApiMatch[1]).first<{ id: string; name: string }>()
    if (!project) return fail('Project not found', 404)
    const scriptRows = await env.DB.prepare("SELECT id, name FROM scripts WHERE project_id=? AND enabled=1 ORDER BY created_at ASC LIMIT 50").bind(project.id).all<{ id: string; name: string }>()
    const keyStats = await env.DB.prepare("SELECT COUNT(*) AS active_keys, COALESCE(SUM(executions),0) AS executions FROM keys WHERE project_id=? AND status='active'").bind(project.id).first<{ active_keys: number; executions: number }>().catch(() => null)
    const since = Date.now() - 30 * 86400000
    const checkStats = await env.DB.prepare("SELECT COUNT(*) AS c FROM key_check_events WHERE project_id=? AND status='ACTIVE' AND created_at>=?").bind(project.id, since).first<{ c: number }>().catch(() => null)
    const reviewRows = await env.DB.prepare('SELECT reviewer_name, rating, body, created_at, updated_at FROM hub_reviews WHERE project_id=? ORDER BY updated_at DESC LIMIT 20').bind(project.id).all<{ reviewer_name: string; rating: number; body: string; created_at: number; updated_at: number }>().catch(() => null)
    const reviews = (reviewRows?.results ?? []).map(row => ({ reviewerName: row.reviewer_name, rating: row.rating, body: row.body, createdAt: row.created_at, updatedAt: row.updated_at }))
    const averageRating = reviews.length ? reviews.reduce((sum, row) => sum + row.rating, 0) / reviews.length : 0
    return json({
      project: { id: project.id, name: project.name },
      scripts: scriptRows.results.map(row => ({ id: row.id, name: row.name })),
      stats: {
        activeKeys: Number(keyStats?.active_keys ?? 0),
        executions: Number(keyStats?.executions ?? 0),
        checks30d: Number(checkStats?.c ?? 0),
        reviewCount: reviews.length,
        averageRating,
      },
      reviews,
    })
  }

  if (hubApiMatch && method === 'POST' && hubApiMatch[2] === '/reviews') {
    if (!(await rateLimit(env, 'hubreview', request, 10, 3600))) return fail('Too many requests', 429)
    const body = await bodyJson(request)
    const keyValue = validateText(body.key, 256)
    const rating = Number(body.rating)
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) return fail('Rating must be between 1 and 5', 400)
    const reviewBody = validateText(body.body ?? '', 500, true)
    const reviewerName = typeof body.name === 'string' ? validateText(body.name, 40, true) : ''
    const keyRow = await env.DB.prepare('SELECT * FROM keys WHERE value=?').bind(keyValue).first<KeyRow>()
    if (!keyRow || keyRow.project_id !== hubApiMatch[1]) return fail('Key not found for this hub', 404)
    const since = Date.now() - 30 * 86400000
    const verified = await env.DB.prepare("SELECT id FROM key_check_events WHERE key_id=? AND status='ACTIVE' AND created_at>=? ORDER BY created_at DESC LIMIT 1").bind(keyRow.id, since).first<{ id: string }>()
    if (!verified) return fail('Only keys that ran a script in the last 30 days can review', 403)
    const now = Date.now()
    await env.DB.prepare('INSERT INTO hub_reviews (id,project_id,key_id,reviewer_name,rating,body,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(key_id) DO UPDATE SET reviewer_name=excluded.reviewer_name, rating=excluded.rating, body=excluded.body, updated_at=excluded.updated_at')
      .bind(uid(), keyRow.project_id, keyRow.id, reviewerName, rating, reviewBody, now, now).run()
    return json({ ok: true })
  }

  const keyPortalMatch = path.match(/^\/key\/([a-zA-Z0-9-]+)$/)
  if (keyPortalMatch && method === 'GET') {
    const project = await env.DB.prepare('SELECT id, name FROM projects WHERE id=?').bind(keyPortalMatch[1]).first<{ id: string; name: string }>()
    if (!project) return text('Project not found', 404)
    const scriptRows = await env.DB.prepare("SELECT id, name FROM scripts WHERE project_id=? AND enabled=1 ORDER BY created_at ASC LIMIT 50").bind(project.id).all<{ id: string; name: string }>()
    return text(buildKeyPortalPage(project.id, project.name, scriptRows.results), 200, { 'content-type': 'text/html; charset=utf-8' })
  }

  const goMatch = path.match(/^\/go\/([A-Za-z0-9._|-]+)$/)
  if (goMatch && method === 'GET') {
    const raw = decodeURIComponent(goMatch[1])
    const ip = request.headers.get('cf-connecting-ip') ?? ''
    const hash = url.searchParams.get('hash') ?? ''
    if (hash) {
      const inserted = await env.DB.prepare('INSERT OR IGNORE INTO used_link_hashes (hash, created_at) VALUES (?,?)').bind(hash, Date.now()).run() as { meta?: { changes?: number } }
      if ((inserted?.meta?.changes ?? 1) === 0) return text('Reward link already used', 400)
    }
    const verified = await validStepToken(env, raw)
    if (verified) {
      const step = await env.DB.prepare('SELECT target_link FROM reward_session_steps WHERE session_id=? AND step_index=?').bind(verified.sessionId, verified.index).first<{ target_link: string }>()
      const target = step?.target_link
      if (!target || !/^https:\/\//i.test(target) || target.includes('@')) return text('Reward target not configured', 400)
      return text('', 302, { location: target })
    }
    const resolved = await resolveTargetSession(env, raw, ip)
    if (!resolved) return text('Invalid reward link', 400)
    if (resolved.provider === 'Linkvertise' && !(await verifyLinkvertise(request, env, resolved.projectId))) return text('Invalid completion hash', 401)
    if (resolved.provider === 'LootLabs') return text('', 302, { location: `/getkey/${resolved.sessionId}` })
    await completeRewardStep(env, resolved.sessionId, resolved.stepIndex, ip, true)
    return text('', 302, { location: `/getkey/${resolved.sessionId}` })
  }

  return fail('Not found', 404)
}

type QrSessionRow = { id: string; poll_secret_hash: string; status: string; ip: string; user_agent: string; approved_user_id: string | null; result_api_key_encrypted: string | null; created_at: number; expires_at: number }

async function loadQrSession(env: Env, sessionId: string): Promise<QrSessionRow | null> {
  return await env.DB.prepare('SELECT * FROM qr_login_sessions WHERE id=?').bind(sessionId).first<QrSessionRow>()
}

async function expireQrSession(env: Env, row: QrSessionRow): Promise<QrSessionRow> {
  if (row.status === 'pending' && row.expires_at <= Date.now()) {
    await env.DB.prepare("UPDATE qr_login_sessions SET status='expired' WHERE id=? AND status='pending'").bind(row.id).run()
    return { ...row, status: 'expired' }
  }
  return row
}

async function handleApi(request: Request, env: Env, path: string): Promise<Response> {
  const method = request.method

  if (path === '/api/auth/discord' && method === 'GET') {
    if (!env.DISCORD_CLIENT_ID) return fail('Discord sign-in is not configured', 503)
    if (!(await rateLimit(env, 'discord', request, 10, 60))) return fail('Too many requests', 429)
    const url = new URL(request.url)
    const redirectUri = env.DISCORD_REDIRECT_URI ?? `${url.origin}/api/auth/discord/callback`
    const appOrigin = (env.ALLOWED_ORIGIN ?? '').split(',').map(value => value.trim()).filter(Boolean)[0] ?? url.origin
    const from = safeRelativePath(url.searchParams.get('from'))
    const remember = url.searchParams.get('remember') === '1'
    let linkUid = ''
    if (url.searchParams.get('mode') === 'link') {
      const linkUser = await auth(request, env)
      if (!linkUser) return fail('Sign in before connecting Discord', 401)
      linkUid = linkUser.id
    }
    const statePayload = Buffer.from(JSON.stringify({ appOrigin, from, remember, exp: Date.now() + 600000, mode: linkUid ? 'link' : 'login', uid: linkUid || undefined }), 'utf8').toString('base64url')
    const state = `${statePayload}.${await signData(statePayload, env.SIGNING_SECRET)}`
    const authorize = new URL('https://discord.com/api/oauth2/authorize')
    authorize.searchParams.set('client_id', env.DISCORD_CLIENT_ID)
    authorize.searchParams.set('redirect_uri', redirectUri)
    authorize.searchParams.set('response_type', 'code')
    authorize.searchParams.set('scope', 'identify')
    authorize.searchParams.set('state', state)
    return text('', 302, { location: authorize.toString() })
  }

  if (path === '/api/auth/discord/callback' && method === 'GET') {
    const url = new URL(request.url)
    const code = url.searchParams.get('code') ?? ''
    const state = url.searchParams.get('state') ?? ''
    const stateParts = state.split('.')
    if (!code || stateParts.length !== 2 || !equalTime(stateParts[1]!, await signData(stateParts[0]!, env.SIGNING_SECRET))) return fail('Invalid Discord callback state', 400)
    let appOrigin = url.origin
    let from = '/app'
    let stateMode = ''
    let stateUid = ''
    let stateRemember = false
    try {
      const parsed = JSON.parse(Buffer.from(stateParts[0]!, 'base64url').toString('utf8')) as { appOrigin?: string; from?: string; remember?: boolean; exp?: number; mode?: string; uid?: string }
      if (!parsed.exp || parsed.exp <= Date.now()) return fail('Invalid Discord callback state', 400)
      const allowed = (env.ALLOWED_ORIGIN ?? '').split(',').map(value => value.trim()).filter(Boolean)
      appOrigin = parsed.appOrigin && (allowed.includes(parsed.appOrigin) || parsed.appOrigin === url.origin) ? parsed.appOrigin : url.origin
      from = safeRelativePath(parsed.from)
      stateMode = parsed.mode ?? ''
      stateUid = parsed.uid ?? ''
      stateRemember = parsed.remember === true
    } catch { return fail('Invalid Discord callback state', 400) }
    if (!env.DISCORD_CLIENT_ID || !env.DISCORD_CLIENT_SECRET) return fail('Discord sign-in is not configured', 503)
    const redirectUri = env.DISCORD_REDIRECT_URI ?? `${url.origin}/api/auth/discord/callback`
    const tokenResponse = await fetch('https://discord.com/api/oauth2/token', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: env.DISCORD_CLIENT_ID, client_secret: env.DISCORD_CLIENT_SECRET, grant_type: 'authorization_code', code, redirect_uri: redirectUri }).toString(),
    })
    if (!tokenResponse.ok) {
      const detail = await tokenResponse.text().catch(() => '')
      try {
        const parsed = JSON.parse(detail) as { error?: string; error_description?: string }
        console.error('discord token exchange failed', tokenResponse.status, parsed.error ?? '', parsed.error_description ?? '')
      } catch { console.error('discord token exchange failed', tokenResponse.status) }
      return fail('Discord token exchange failed', 401)
    }
    const token = await tokenResponse.json() as { access_token?: string }
    if (!token.access_token) {
      console.error('discord token exchange failed', tokenResponse.status, 'missing access_token')
      return fail('Discord token exchange failed', 401)
    }
    const profileResponse = await fetch('https://discord.com/api/users/@me', { headers: { authorization: `Bearer ${token.access_token}` } })
    if (!profileResponse.ok) return fail('Discord profile failed', 401)
    const profile = await profileResponse.json() as { id: string; username?: string; global_name?: string | null; avatar?: string | null; email?: string | null }
    const discordId = validateText(profile.id, 120)
    if (stateMode === 'link') {
      if (!stateUid) return fail('Invalid Discord link state', 400)
      const target = await env.DB.prepare('SELECT id FROM users WHERE id=? AND status<>\'suspended\'').bind(stateUid).first<{ id: string }>()
      if (!target) return fail('Account not found', 404)
      const conflict = await env.DB.prepare('SELECT id FROM users WHERE discord_id=? AND id<>?').bind(discordId, stateUid).first<{ id: string }>()
      if (conflict) return text('', 302, { location: `${appOrigin}/app/account?tab=security&discord=conflict` })
      await env.DB.prepare('UPDATE users SET discord_id=?, avatar_hash=? WHERE id=?').bind(discordId, profile.avatar ?? null, stateUid).run()
      await audit(env, stateUid, 'discord.link_self', 'user', stateUid, discordId)
      return text('', 302, { location: `${appOrigin}/app/account?tab=security&discord=linked` })
    }
    const name = (profile.global_name || profile.username || 'Discord user').slice(0, 80)
    const envOwner = isEnvOwner(env, discordId)
    let user = await env.DB.prepare('SELECT id,name,email,discord_id,role,plan,api_key,avatar_hash FROM users WHERE discord_id=?').bind(discordId).first<User>()
    if (user) {
      const role = envOwner ? 'owner' : user.role
      const plan = envOwner ? 'Advance' : user.plan
      await env.DB.prepare('UPDATE users SET name=?, role=?, plan=?, avatar_hash=? WHERE id=?').bind(name, role, plan, profile.avatar ?? user.avatar_hash ?? null, user.id).run()
      user = { ...user, name, role, plan, avatar_hash: profile.avatar ?? user.avatar_hash ?? null }
    } else {
      const id = uid()
      const role = envOwner ? 'owner' : 'member'
      const plan = envOwner ? 'Advance' : 'Free'
      const apiKey = secret(envOwner ? 'lc_owner' : 'lc_key')
      await env.DB.prepare('INSERT INTO users (id,name,email,password_hash,discord_id,role,plan,api_key,avatar_hash,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)').bind(id, name, profile.email ?? null, null, discordId, role, plan, apiKey, profile.avatar ?? null, Date.now()).run()
      user = { id, name, email: profile.email ?? null, discord_id: discordId, avatar_hash: profile.avatar ?? null, role, plan, api_key: apiKey }
    }
    const loginCode = secret('dcode')
    await env.DB.prepare('INSERT INTO discord_login_codes (code_hash, user_id, expires_at) VALUES (?,?,?)').bind(await sha256hex(loginCode), user.id, Date.now() + 120000).run()
    await env.DB.prepare('DELETE FROM discord_login_codes WHERE expires_at<=?').bind(Date.now()).run().catch(() => {})
    return text('', 302, { location: `${appOrigin}/auth/discord/complete?code=${encodeURIComponent(loginCode)}&next=${encodeURIComponent(from)}&remember=${stateRemember ? '1' : '0'}` })
  }

  if (path === '/api/auth/discord/consume' && method === 'POST') {
    if (!(await rateLimit(env, 'discordconsume', request, 10, 60))) return fail('Too many requests', 429)
    const body = await bodyJson(request)
    const code = typeof body.code === 'string' ? body.code : ''
    if (!code || code.length > 120) return fail('Invalid or expired code', 401)
    const codeHash = await sha256hex(code)
    await env.DB.prepare('DELETE FROM discord_login_codes WHERE expires_at<=?').bind(Date.now()).run().catch(() => {})
    const row = await env.DB.prepare('SELECT user_id, expires_at FROM discord_login_codes WHERE code_hash=?').bind(codeHash).first<{ user_id: string; expires_at: number }>()
    if (!row || row.expires_at <= Date.now()) return fail('Invalid or expired code', 401)
    const consumed = await env.DB.prepare('UPDATE discord_login_codes SET consumed_at=? WHERE code_hash=? AND consumed_at IS NULL AND expires_at>?').bind(Date.now(), codeHash, Date.now()).run() as { meta?: { changes?: number } }
    if (consumed.meta?.changes !== 1) return fail('Invalid or expired code', 401)
    const user = await env.DB.prepare('SELECT id,name,email,discord_id,role,plan,api_key,avatar_hash,status FROM users WHERE id=?').bind(row.user_id).first<User>()
    if (!user) return fail('Invalid or expired code', 401)
    if (user.status === 'suspended') return fail('This account is suspended. Contact the workspace owner.', 403)
    const remember = body.remember === true
    await recordLogin(env, user.id, 'discord', request)
    return withWebSession(json({ apiKey: user.api_key, user: withAvatar(user) }), user.id, request, env, remember)
  }

  if (path === '/api/auth/qr/start' && method === 'POST') {
    if (!(await rateLimit(env, 'qrstart', request, 10, 300))) return fail('Too many requests', 429)
    const sessionId = secret('qr')
    const pollSecret = secret('qrpoll')
    const now = Date.now()
    const expiresAt = now + 180000
    await env.DB.prepare('INSERT INTO qr_login_sessions (id, poll_secret_hash, status, ip, user_agent, created_at, expires_at) VALUES (?,?,?,?,?,?,?)')
      .bind(sessionId, await sha256hex(pollSecret), 'pending', request.headers.get('cf-connecting-ip') ?? 'unknown', (request.headers.get('user-agent') ?? '').slice(0, 120), now, expiresAt).run()
    const qrResponse = json({ sessionId, pollSecret, expiresAt })
    qrResponse.headers.append('set-cookie', `lc_qr_poll=${encodeURIComponent(`${sessionId}:${pollSecret}`)}; HttpOnly${new URL(request.url).protocol === 'https:' ? '; Secure' : ''}; SameSite=Lax; Path=/api/auth/qr; Max-Age=300`)
    return qrResponse
  }

  if (path === '/api/auth/qr/poll' && method === 'GET') {
    const pollParams = new URL(request.url).searchParams
    const sessionId = validateText(pollParams.get('session') ?? '', 120)
    const remember = pollParams.get('remember') === '1'
    if (!(await rateLimit(env, 'qrpoll', request, 90, 60, sessionId))) return fail('Too many requests', 429)
    let pollSecret = request.headers.get('x-qr-poll-secret') ?? ''
    if (!pollSecret) {
      const raw = cookieValue(request, 'lc_qr_poll')
      const [cookieSessionId, cookieSecret] = raw.split(':')
      if (cookieSessionId === sessionId && cookieSecret) pollSecret = cookieSecret
    }
    const row = await loadQrSession(env, sessionId)
    if (!row || !pollSecret || !(await equalTime(await sha256hex(pollSecret), row.poll_secret_hash))) return fail('Invalid session', 403)
    const session = await expireQrSession(env, row)
    if (session.status === 'pending') return json({ status: 'pending' })
    if (session.status === 'denied') return json({ status: 'denied' })
    if (session.status === 'expired') return json({ status: 'expired' })
    if (session.status !== 'approved') return json({ status: session.status })
    const consumed = await env.DB.prepare("UPDATE qr_login_sessions SET status='consumed', result_api_key_encrypted=NULL WHERE id=? AND status='approved'").bind(session.id).run() as { meta?: { changes?: number } }
    if (consumed.meta?.changes !== 1) return json({ status: 'consumed' })
    const apiKey = await decryptValue(session.result_api_key_encrypted ?? '', env)
    const user = session.approved_user_id ? await env.DB.prepare('SELECT id,name,email,discord_id,role,plan,api_key,avatar_hash FROM users WHERE id=?').bind(session.approved_user_id).first<User>() : null
    if (!apiKey || !user) return json({ status: 'expired' })
    return withWebSession(json({ status: 'approved', apiKey, user: withAvatar(user) }), user.id, request, env, remember)
  }

  if (path === '/api/auth/qr/session' && method === 'GET') {
    const approver = await auth(request, env)
    if (!approver) return fail('Unauthorized', 401)
    if (!(await rateLimit(env, 'qrsession', request, 30, 60, approver.id))) return fail('Too many requests', 429)
    const sessionId = validateText(new URL(request.url).searchParams.get('session') ?? '', 120)
    const row = await loadQrSession(env, sessionId)
    if (!row) return fail('Session not found', 404)
    const session = await expireQrSession(env, row)
    return json({ status: session.status, ip: session.ip, userAgent: session.user_agent, createdAt: session.created_at, expiresAt: session.expires_at })
  }

  if (path === '/api/auth/qr/approve' && method === 'POST') {
    const approver = await auth(request, env)
    if (!approver) return fail('Unauthorized', 401)
    if (!(await rateLimit(env, 'qrapprove', request, 10, 60, approver.id))) return fail('Too many requests', 429)
    if (!(await requireVerify(request, env))) return fail('Human verification required', 403)
    const body = await bodyJson(request)
    const sessionId = validateText(body.sessionId ?? '', 120)
    const row = await loadQrSession(env, sessionId)
    if (!row) return fail('Session not found', 404)
    const session = await expireQrSession(env, row)
    if (session.status !== 'pending') return fail('Session is no longer pending', 409)
    const updated = await env.DB.prepare("UPDATE qr_login_sessions SET status='approved', approved_user_id=?, result_api_key_encrypted=? WHERE id=? AND status='pending'").bind(approver.id, await encryptValue(approver.api_key, env), session.id).run() as { meta?: { changes?: number } }
    if (updated.meta?.changes !== 1) return fail('Session is no longer pending', 409)
    return json({ ok: true })
  }

  if (path === '/api/auth/qr/deny' && method === 'POST') {
    const approver = await auth(request, env)
    if (!approver) return fail('Unauthorized', 401)
    if (!(await rateLimit(env, 'qrdeny', request, 10, 60, approver.id))) return fail('Too many requests', 429)
    const body = await bodyJson(request)
    const sessionId = validateText(body.sessionId ?? '', 120)
    const row = await loadQrSession(env, sessionId)
    if (!row) return fail('Session not found', 404)
    const session = await expireQrSession(env, row)
    if (session.status !== 'pending') return fail('Session is no longer pending', 409)
    const updated = await env.DB.prepare("UPDATE qr_login_sessions SET status='denied' WHERE id=? AND status='pending'").bind(session.id).run() as { meta?: { changes?: number } }
    if (updated.meta?.changes !== 1) return fail('Session is no longer pending', 409)
    return json({ ok: true })
  }

  if (path === '/api/flags' && method === 'GET') {
    let flags: Array<{ key: string; enabled: number }> = []
    try { flags = (await env.DB.prepare('SELECT key, enabled FROM feature_flags').all<{ key: string; enabled: number }>()).results } catch {}
    const maintenanceMessage = await env.KV.get('maintenance_message').catch(() => null)
    return json({ flags, maintenanceMessage: maintenanceMessage ?? '' })
  }

  if (path === '/api/plans' && method === 'GET') {
    const raw = await env.KV.get('plan_prices').catch(() => null)
    let prices: Record<string, number> = {}
    try { const parsed = raw ? JSON.parse(raw) : {}; if (parsed && typeof parsed === 'object') prices = parsed } catch {}
    return json({ prices, limits: PLAN_LIMITS })
  }

  if (path === '/api/health' && method === 'GET') return json({ ok: true, service: 'luacentrix', version: '1.4', discordConfigured: !!env.DISCORD_CLIENT_ID, time: Date.now() })

  if (path === '/api/updates' && method === 'GET') {
    let updates: unknown[] = []
    try { const raw = await env.KV.get('updates'); const parsed = raw ? JSON.parse(raw) : []; if (Array.isArray(parsed)) updates = parsed } catch {}
    return json({ updates })
  }

  if (path === '/api/status' && method === 'GET') {
    if (!statusCache || Date.now() - statusCache.at >= 60000) {
      let database = 'down'
      let cache = 'down'
      try { const probe = await env.DB.prepare('SELECT 1 AS ok').first<{ ok: number }>(); database = probe?.ok === 1 ? 'up' : 'down' } catch {}
      try { await env.KV.get('updates'); cache = 'up' } catch {}
      statusCache = { at: Date.now(), database, cache }
    }
    const status = statusCache.database === 'up' && statusCache.cache === 'up' ? 'operational' : 'degraded'
    return json({ status, discordConfigured: !!env.DISCORD_CLIENT_ID, checks: { api: 'up', database: statusCache.database, cache: statusCache.cache }, time: Date.now() }, status === 'operational' ? 200 : 503)
  }

  if (path === '/api/verify/challenge' && method === 'POST') {
    if (!(await rateLimit(env, 'verify', request, 20, 60))) return fail('Too many requests', 429)
    const seed = secret('pow')
    const difficulty = 5
    const ip = request.headers.get('cf-connecting-ip') ?? 'unknown'
    const payload = `${seed}|${Date.now() + 120000}|${difficulty}|${ip}`
    const id = `${payload}.${await signData(payload, env.SIGNING_SECRET)}`
    return json({ id, seed, difficulty, ip })
  }

  if (path === '/api/verify/submit' && method === 'POST') {
    if (!(await rateLimit(env, 'verify', request, 20, 60))) return fail('Too many requests', 429)
    const body = await bodyJson(request)
    const id = validateText(body.id, 400)
    const nonce = validateText(body.nonce, 16)
    const ip = request.headers.get('cf-connecting-ip') ?? 'unknown'
    const dot = id.lastIndexOf('.')
    const signed = dot > 0 ? [id.slice(0, dot), id.slice(dot + 1)] : []
    if (signed.length !== 2 || !equalTime(signed[1]!, await signData(signed[0]!, env.SIGNING_SECRET))) return fail('Challenge expired or invalid', 400)
    const [seed, expRaw, difficultyRaw, boundIp] = signed[0]!.split('|')
    if (!seed || boundIp !== ip) return fail('Challenge expired or invalid', 400)
    const challenge = { seed, difficulty: Number(difficultyRaw), ip, createdAt: Number(expRaw) - 120000 }
    if (!(await verifyProof(challenge, nonce, ip))) return fail('Proof verification failed', 400)
    const payload = `verify|${seed}|${Date.now() + 10 * 60 * 1000}|${ip}`
    const token = `${payload}.${await signData(payload, env.SIGNING_SECRET)}`
    return json({ token })
  }

  if (path === '/api/auth/register' && method === 'POST') {
    if (!(await rateLimit(env, 'register', request, 5, 3600))) return fail('Too many requests', 429)
    if (!(await requireVerify(request, env))) return fail('Human verification required', 403)
    const body = await bodyJson(request)
    const name = validateText(body.name, 80)
    const email = validateText(body.email, 200).toLowerCase()
    const password = validateText(body.password, 200)
    if (password.length < 8) return fail('Password must be at least 8 characters')
    const salt = secret('salt')
    const hash = await hashPassword(password, salt)
    const existing = await env.DB.prepare('SELECT id FROM users WHERE email=?').bind(email).first()
    if (existing) return fail('Email already registered', 409)
    const ownerCount = await env.DB.prepare("SELECT COUNT(*) AS count FROM users WHERE role='owner'").first<{ count: number }>()
    const isFirst = (!ownerCount || ownerCount.count === 0) && envOwnerIds(env).length === 0
    const user: User = { id: uid(), name, email, discord_id: null, role: isFirst ? 'owner' : 'member', plan: isFirst ? 'Advance' : 'Starter', api_key: secret('lc_key') }
    await env.DB.prepare('INSERT INTO users (id,name,email,password_hash,discord_id,role,plan,api_key,created_at) VALUES (?,?,?,?,?,?,?,?,?)')
      .bind(user.id, user.name, user.email, `${salt}:${hash}`, null, user.role, user.plan, user.api_key, Date.now()).run()
    return withWebSession(json({ apiKey: user.api_key, user }), user.id, request, env, body.remember === true)
  }

  if (path === '/api/auth/login' && method === 'POST') {
    if (!(await rateLimit(env, 'login', request, 10, 300))) return fail('Too many requests', 429)
    const body = await bodyJson(request)
    const email = validateText(body.email, 200).toLowerCase()
    const password = validateText(body.password, 200)
    const row = await env.DB.prepare('SELECT * FROM users WHERE email=?').bind(email).first<{ password_hash: string } & User>()
    if (!row || !row.password_hash) return fail('Invalid credentials', 401)
    const [salt, hash] = row.password_hash.split(':')
    if (!salt || !hash || !equalTime(await hashPassword(password, salt), hash)) return fail('Invalid credentials', 401)
    if (row.status === 'suspended') return fail('This account is suspended. Contact the workspace owner.', 403)
    const twoFactor = row as typeof row & { totp_enabled?: number; totp_secret?: string }
    if (twoFactor.totp_enabled) {
      const secret = twoFactor.totp_secret ? await decryptValue(twoFactor.totp_secret, env) : ''
      const code = typeof body.code === 'string' ? body.code.trim() : ''
      if (!secret || !(await verifyTotp(secret, code))) return fail('Two-factor code required', 401)
    }
    const user = await env.DB.prepare('SELECT id,name,email,discord_id,role,plan,api_key,avatar_hash,status,plan_expires_at FROM users WHERE id=?').bind(row.id).first<User>()
    if (!user) return fail('Invalid credentials', 401)
    await recordLogin(env, user.id, 'password', request)
    return withWebSession(json({ apiKey: user.api_key, user: withAvatar(user) }), user.id, request, env, body.remember === true)
  }

  if (path === '/api/auth/session' && method === 'POST') {
    if (!(await rateLimit(env, 'sessionexchange', request, 10, 300))) return fail('Too many requests', 429)
    const body = await bodyJson(request)
    const presented = typeof body.apiKey === 'string' ? body.apiKey : ''
    if (!presented || presented.length > 256) return fail('Invalid credentials', 401)
    const pseudo = new Request(request.url, { headers: { authorization: `Bearer ${presented}` } })
    const sessionUser = await auth(pseudo, env)
    if (!sessionUser) return fail('Invalid credentials', 401)
    return withWebSession(json({ ok: true, user: withAvatar(sessionUser) }), sessionUser.id, request, env, body.remember === true)
  }

  if (path === '/api/auth/passkey/login/options' && method === 'POST') {
    if (!(await rateLimit(env, 'passkey', request, 30, 60))) return fail('Too many requests', 429)
    const { rpId, origin } = passkeyContext(request)
    const challenge = b64urlEncode(crypto.getRandomValues(new Uint8Array(32)))
    const token = await signPasskeyChallenge(env, { kind: 'login', challenge, exp: Date.now() + 300000, rpId, origin })
    return json({ challenge, rpId, timeout: 300000, userVerification: 'preferred', token })
  }

  if (path === '/api/auth/passkey/login' && method === 'POST') {
    if (!(await rateLimit(env, 'passkey', request, 30, 60))) return fail('Too many requests', 429)
    const body = await bodyJson(request)
    const challenge = await readPasskeyChallenge(env, typeof body.token === 'string' ? body.token : '')
    if (!challenge || challenge.kind !== 'login') return fail('Passkey challenge expired', 401)
    const response = body.response && typeof body.response === 'object' ? body.response as Record<string, unknown> : {}
    const rawId = typeof response.rawId === 'string' ? response.rawId : typeof response.id === 'string' ? response.id : ''
    const clientDataJSON = typeof response.clientDataJSON === 'string' ? response.clientDataJSON : ''
    const authenticatorData = typeof response.authenticatorData === 'string' ? response.authenticatorData : ''
    const signature = typeof response.signature === 'string' ? response.signature : ''
    if (!rawId || !clientDataJSON || !authenticatorData || !signature) return fail('Invalid passkey response', 400)
    let clientData: { type?: string; challenge?: string; origin?: string }
    try { clientData = JSON.parse(Buffer.from(clientDataJSON, 'base64url').toString('utf8')) as typeof clientData } catch { return fail('Invalid passkey response', 400) }
    if (clientData.type !== 'webauthn.get' || clientData.challenge !== challenge.challenge || clientData.origin !== challenge.origin) return fail('Invalid passkey response', 400)
    const passkey = await env.DB.prepare('SELECT id, user_id, cose_key, alg, counter FROM passkeys WHERE credential_id=?').bind(rawId).first<{ id: string; user_id: string; cose_key: string; alg: number; counter: number }>()
    if (!passkey) return fail('Passkey not recognized', 401)
    const authData = b64urlDecode(authenticatorData)
    const parsed = parseAuthenticatorData(authData)
    if ((parsed.flags & 0x01) === 0) return fail('User verification required', 401)
    if (bytesToHex(parsed.rpIdHash) !== await sha256hex(challenge.rpId)) return fail('Invalid passkey response', 400)
    const clientHash = new Uint8Array(await crypto.subtle.digest('SHA-256', new Uint8Array(b64urlDecode(clientDataJSON))))
    const signed = new Uint8Array(authData.length + clientHash.length)
    signed.set(authData)
    signed.set(clientHash, authData.length)
    const verifyKey = await importCoseKey(parseCoseKey(b64urlDecode(passkey.cose_key)))
    const signatureBytes = new Uint8Array(b64urlDecode(signature))
    const valid = passkey.alg === -7
      ? await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, verifyKey, new Uint8Array(derToRaw(signatureBytes)), signed)
      : await crypto.subtle.verify({ name: 'RSASSA-PKCS1-v1_5' }, verifyKey, signatureBytes, signed)
    if (!valid) return fail('Passkey verification failed', 401)
    if (parsed.counter > 0 && passkey.counter > 0 && parsed.counter <= passkey.counter) return fail('Passkey counter check failed', 401)
    await env.DB.prepare('UPDATE passkeys SET counter=?, last_used_at=? WHERE id=?').bind(parsed.counter, Date.now(), passkey.id).run()
    const passkeyUser = await env.DB.prepare('SELECT * FROM users WHERE id=?').bind(passkey.user_id).first<User>()
    if (!passkeyUser) return fail('Passkey not recognized', 401)
    if (passkeyUser.status === 'suspended') return fail('This account is suspended. Contact the workspace owner.', 403)
    await recordLogin(env, passkeyUser.id, 'passkey', request)
    return withWebSession(json({ apiKey: passkeyUser.api_key, user: withAvatar(passkeyUser) }), passkeyUser.id, request, env, body.remember === true)
  }

  if (path === '/api/auth/logout' && method === 'POST') {
    const token = cookieValue(request, 'lc_session')
    if (token) await env.DB.prepare('DELETE FROM web_sessions WHERE token_hash=?').bind(await sha256hex(token)).run().catch(() => {})
    const response = json({ ok: true })
    response.headers.append('set-cookie', sessionCookie('', request, 0))
    return response
  }

  const user = await auth(request, env)
  if (!user) return fail('Unauthorized', 401)
  if (user._viaCookie && method !== 'GET' && request.headers.get('x-lc-request') !== '1') return fail('Missing request header', 403)

  if (user.plan_expires_at && user.plan_expires_at <= Date.now() && !isOwner(user, env) && user.plan !== 'Free') {
    await env.DB.prepare("UPDATE users SET plan='Free', plan_expires_at=NULL WHERE id=?").bind(user.id).run().catch(() => {})
    user.plan = 'Free'
    user.plan_expires_at = null
  }

  if (path === '/api/me' && method === 'GET') {
    const { password_hash: _passwordHash, avatar_hash: avatarHash, totp_secret: _totpSecret, ...safeUser } = user as User & { password_hash?: string; avatar_hash?: string | null; totp_secret?: string }
    return json({ user: { ...safeUser, avatar: safeUser.discord_id ? discordAvatar(safeUser.discord_id, avatarHash) : '' } })
  }

  if (path === '/api/me/sessions' && method === 'GET') {
    const token = cookieValue(request, 'lc_session')
    const currentHash = token ? await sha256hex(token) : ''
    const rows = await env.DB.prepare('SELECT id, token_hash, ip, user_agent, created_at, last_seen_at, expires_at FROM web_sessions WHERE user_id=? AND expires_at>? ORDER BY last_seen_at DESC LIMIT 50').bind(user.id, Date.now()).all<{ id: string; token_hash: string; ip: string; user_agent: string; created_at: number; last_seen_at: number; expires_at: number }>()
    return json({ sessions: rows.results.map(row => ({ id: row.id, ip: row.ip, userAgent: row.user_agent, createdAt: row.created_at, lastSeenAt: row.last_seen_at, expiresAt: row.expires_at, current: row.token_hash === currentHash })) })
  }

  if (path === '/api/me/sessions/revoke' && method === 'POST') {
    const id = validateText((await bodyJson(request)).id, 120)
    const deleted = await env.DB.prepare('DELETE FROM web_sessions WHERE id=? AND user_id=?').bind(id, user.id).run() as { meta?: { changes?: number } }
    if (!deleted?.meta?.changes) return fail('Session not found', 404)
    return json({ ok: true })
  }

  if (path === '/api/me/sessions/revoke-all' && method === 'POST') {
    const deleted = await env.DB.prepare('DELETE FROM web_sessions WHERE user_id=?').bind(user.id).run() as { meta?: { changes?: number } }
    const response = json({ ok: true, revoked: deleted?.meta?.changes ?? 0 })
    response.headers.append('set-cookie', sessionCookie('', request, 0))
    return response
  }

  if (path === '/api/usage' && method === 'GET') {
    const period = usagePeriod()
    const limit = usageLimit(user, env)
    const row = await env.DB.prepare('SELECT used FROM obfuscation_usage WHERE user_id=? AND period=?').bind(user.id, period).first<{ used: number }>()
    const used = row?.used ?? 0
    return json({ period, used, limit: limit < 0 ? null : limit, remaining: limit < 0 ? null : Math.max(0, limit - used), plan: usagePlan(user, env), unlimited: limit < 0 })
  }

  if (path === '/api/usage/obfuscation' && method === 'POST') {
    if (!(await rateLimit(env, 'usage', request, 120, 60, user.id))) return fail('Too many requests', 429)
    const body = await bodyJson(request)
    const idem = validateText(body.idem, 120)
    if (idem.length < 8) return fail('Invalid idempotency key')
    const period = usagePeriod()
    const sourceBytes = typeof body.sourceBytes === 'number' && Number.isFinite(body.sourceBytes) ? Math.max(0, Math.min(1048576, Math.round(body.sourceBytes))) : 0
    const projectId = typeof body.projectId === 'string' ? body.projectId.slice(0, 120) : ''
    let target: UsageSubject = user
    if (projectId) {
      const project = await env.DB.prepare('SELECT owner_id FROM projects WHERE id=?').bind(projectId).first<{ owner_id: string }>()
      if (!project) return fail('Project not found', 404)
      target = await env.DB.prepare('SELECT id,name,plan,plan_expires_at,role,discord_id FROM users WHERE id=?').bind(project.owner_id).first<UsageSubject>() ?? user
    }
    const limit = usageLimit(target, env)
    if (limit < 0) return json({ ok: true, period, used: 0, limit: null, remaining: null, unlimited: true })
    const existing = await env.DB.prepare('SELECT used FROM obfuscation_usage WHERE user_id=? AND period=?').bind(target.id, period).first<{ used: number }>()
    const used = existing?.used ?? 0
    if (used >= limit) return fail('Obfuscation limit reached for this plan', 429)
    const inserted = await env.DB.prepare('INSERT OR IGNORE INTO obfuscation_events (id,user_id,project_id,idem,source_bytes,created_at) VALUES (?,?,?,?,?,?)').bind(uid(), target.id, projectId, idem, sourceBytes, Date.now()).run() as { meta?: { changes?: number } }
    if ((inserted.meta?.changes ?? 1) === 0) {
      const current = await env.DB.prepare('SELECT used FROM obfuscation_usage WHERE user_id=? AND period=?').bind(target.id, period).first<{ used: number }>()
      const nowUsed = current?.used ?? used
      return json({ ok: true, period, used: nowUsed, limit, remaining: Math.max(0, limit - nowUsed) })
    }
    const updated = await env.DB.prepare('INSERT INTO obfuscation_usage (user_id,period,used,updated_at) VALUES (?,?,1,?) ON CONFLICT(user_id,period) DO UPDATE SET used=used+1, updated_at=excluded.updated_at WHERE used < ?').bind(target.id, period, Date.now(), limit).run() as { meta?: { changes?: number } }
    if ((updated.meta?.changes ?? 1) === 0) {
      await env.DB.prepare('DELETE FROM obfuscation_events WHERE idem=?').bind(idem).run().catch(() => {})
      return fail('Obfuscation limit reached for this plan', 429)
    }
    const after = await env.DB.prepare('SELECT used FROM obfuscation_usage WHERE user_id=? AND period=?').bind(target.id, period).first<{ used: number }>()
    const nowUsed = after?.used ?? used + 1
    return json({ ok: true, period, used: nowUsed, limit, remaining: Math.max(0, limit - nowUsed) })
  }

  if (path === '/api/key/lookup' && method === 'POST') {
    if (!(await rateLimit(env, 'keylookup', request, 60, 60, user.id))) return fail('Too many requests', 429)
    const body = await bodyJson(request)
    const value = validateText(body.key, 256)
    const row = await env.DB.prepare('SELECT k.id, k.value, k.status, k.plan, k.tier, k.hwid, k.expires_at, k.executions, k.is_test, k.created_at, k.origin_order_id, p.id AS project_id, p.name AS project_name, p.owner_id FROM keys k JOIN projects p ON p.id=k.project_id WHERE k.value=?').bind(value).first<{ id: string; value: string; status: string; plan: string; tier: string; hwid: string | null; expires_at: number | null; executions: number; is_test: number; created_at: number; origin_order_id?: string; project_id: string; project_name: string; owner_id: string }>()
    if (!row) return fail('Key not found', 404)
    let allowed = isOwner(user, env) || row.owner_id === user.id
    if (!allowed) {
      const member = await env.DB.prepare('SELECT role FROM project_members WHERE project_id=? AND user_id=?').bind(row.project_id, user.id).first<{ role: string }>()
      allowed = !!member
    }
    if (!allowed) return fail('Key not found', 404)
    const first = await env.DB.prepare('SELECT created_at, status FROM key_check_events WHERE key_id=? ORDER BY created_at ASC LIMIT 1').bind(row.id).first<{ created_at: number; status: string }>()
    const last = await env.DB.prepare('SELECT created_at, status FROM key_check_events WHERE key_id=? ORDER BY created_at DESC LIMIT 1').bind(row.id).first<{ created_at: number; status: string }>()
    const mask = (raw: string) => raw.length <= 8 ? '••••' : `${raw.slice(0, 4)}…${raw.slice(-4)}`
    return json({ ok: true, key: { masked: mask(row.value), projectId: row.project_id, projectName: row.project_name, status: row.status, plan: row.plan, tier: row.tier, isTest: row.is_test === 1, hwidBound: !!row.hwid, hwidMasked: row.hwid ? mask(row.hwid) : null, expiresAt: row.expires_at, executions: row.executions, createdAt: row.created_at, originOrderId: row.origin_order_id || '', firstUsedAt: first?.created_at ?? null, lastUsedAt: last?.created_at ?? null, lastStatus: last?.status ?? null } })
  }

  const ticketStaff = isOwner(user, env) || await hasOwnerPermission(env, user, 'tickets.reply').catch(() => false)
  const ticketViewer = ticketStaff || await hasOwnerPermission(env, user, 'tickets.view_all').catch(() => false)
  const sniffAttachment = (bytes: Uint8Array, filename: string): { mime: string; kind: string; ext: string } | null => {
    const ext = (filename.split('.').pop() ?? '').toLowerCase().replace(/[^a-z0-9]/g, '')
    const png = bytes.length > 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47
    const jpg = bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
    const gif = bytes.length > 4 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38
    const webp = bytes.length > 12 && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
    if (png) return { mime: 'image/png', kind: 'image', ext: 'png' }
    if (jpg) return { mime: 'image/jpeg', kind: 'image', ext: 'jpg' }
    if (gif) return { mime: 'image/gif', kind: 'image', ext: 'gif' }
    if (webp) return { mime: 'image/webp', kind: 'image', ext: 'webp' }
    if (bytes.length > 2 && bytes[0] === 0x4d && bytes[1] === 0x5a) return null
    if (bytes.length > 4 && bytes[0] === 0x7f && bytes[1] === 0x45 && bytes[2] === 0x4c && bytes[3] === 0x46) return null
    const textExts: Record<string, string> = { txt: 'text/plain', log: 'text/plain', lua: 'text/plain', json: 'application/json', md: 'text/markdown' }
    if (ext in textExts) return { mime: textExts[ext]!, kind: 'file', ext }
    if (ext === 'pdf' && bytes.length > 4 && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46) return { mime: 'application/pdf', kind: 'file', ext }
    if (ext === 'zip' && bytes.length > 4 && bytes[0] === 0x50 && bytes[1] === 0x4b) return { mime: 'application/zip', kind: 'file', ext }
    return null
  }
  const loadTicket = async (ticketId: string) => env.DB.prepare('SELECT * FROM support_tickets WHERE id=?').bind(ticketId).first<TicketRow>()
  const canAccessTicket = async (ticket: TicketRow) => {
    if (ticket.requester_id === user.id || ticketViewer) return true
    if (ticket.store_id) {
      const store = await env.DB.prepare('SELECT id FROM stores WHERE id=? AND owner_id=?').bind(ticket.store_id, user.id).first<{ id: string }>()
      if (store) return true
    }
    return false
  }
  const bindAttachments = async (ticketId: string, messageId: string, ids: unknown) => {
    if (!Array.isArray(ids)) return
    for (const raw of ids.slice(0, 3)) {
      const attachmentId = validateText(raw, 120, true)
      if (!attachmentId) continue
      await env.DB.prepare("UPDATE support_attachments SET ticket_id=?, message_id=?, status='attached' WHERE id=? AND uploader_id=? AND status='pending'").bind(ticketId, messageId, attachmentId, user.id).run()
    }
  }

  if (path === '/api/support/tickets' && method === 'GET') {
    await runMaintenanceSweeps(env).catch(() => {})
    const statusFilter = new URL(request.url).searchParams.get('status') ?? ''
    let rows: TicketRow[]
    if (ticketViewer) {
      rows = (await env.DB.prepare('SELECT * FROM support_tickets ORDER BY last_message_at DESC LIMIT 200').all<TicketRow>()).results
    } else {
      rows = (await env.DB.prepare('SELECT * FROM support_tickets WHERE requester_id=? OR store_id IN (SELECT id FROM stores WHERE owner_id=?) ORDER BY last_message_at DESC LIMIT 200').bind(user.id, user.id).all<TicketRow>()).results
    }
    if (statusFilter) rows = rows.filter(row => row.status === statusFilter)
    const withUnread: Array<TicketRow & { unread: number }> = []
    for (const row of rows) {
      const read = await env.DB.prepare('SELECT last_read_at FROM ticket_reads WHERE ticket_id=? AND user_id=?').bind(row.id, user.id).first<{ last_read_at: number }>().catch(() => null)
      const since = read?.last_read_at ?? 0
      const kindFilter = ticketStaff ? '' : " AND kind<>'internal'"
      const countRow = await env.DB.prepare(`SELECT COUNT(*) AS c FROM support_messages WHERE ticket_id=? AND author_id<>? AND created_at>?${kindFilter}`).bind(row.id, user.id, since).first<{ c: number }>().catch(() => null)
      withUnread.push({ ...row, unread: Number(countRow?.c ?? 0) })
    }
    return json({ tickets: withUnread, staff: ticketStaff })
  }

  if (path === '/api/support/tickets' && method === 'POST') {
    if (!(await rateLimit(env, 'ticketcreate', request, 5, 86400, user.id))) return fail('Too many tickets created today', 429)
    const body = await bodyJson(request)
    const subject = validateText(body.subject, 160)
    const category = ['billing', 'store', 'account', 'bug', 'other'].includes(String(body.category)) ? String(body.category) : 'other'
    const text = validateText(body.body ?? '', 4000, true)
    if (!subject || (!text && !Array.isArray(body.attachmentIds))) return fail('Subject and message are required')
    const storeIdRaw = typeof body.storeId === 'string' ? validateText(body.storeId, 120, true) : ''
    let storeId: string | null = storeIdRaw || null
    if (!storeId && typeof body.storeSlug === 'string' && body.storeSlug) {
      const slugStore = await env.DB.prepare('SELECT id FROM stores WHERE slug=?').bind(validateText(body.storeSlug, 120, true)).first<{ id: string }>().catch(() => null)
      storeId = slugStore?.id ?? null
    }
    const ticketId = uid()
    const now = Date.now()
    await env.DB.prepare('INSERT INTO support_tickets (id,requester_id,store_id,order_id,category,subject,status,priority,created_at,updated_at,last_message_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
      .bind(ticketId, user.id, storeId, typeof body.orderId === 'string' ? validateText(body.orderId, 120, true) : null, category, subject, 'open', category === 'billing' ? 'high' : 'normal', now, now, now).run()
    const messageId = uid()
    await env.DB.prepare('INSERT INTO support_messages (id,ticket_id,author_id,author_role,kind,body,attachment_count,created_at) VALUES (?,?,?,?,?,?,?,?)')
      .bind(messageId, ticketId, user.id, isOwner(user, env) ? 'owner' : 'user', 'message', text, 0, now).run()
    await bindAttachments(ticketId, messageId, body.attachmentIds)
    await env.DB.prepare('INSERT INTO ticket_reads (ticket_id,user_id,last_read_at,updated_at) VALUES (?,?,?,?) ON CONFLICT(ticket_id,user_id) DO UPDATE SET last_read_at=excluded.last_read_at, updated_at=excluded.updated_at').bind(ticketId, user.id, now, now).run().catch(() => {})
    return json({ ok: true, ticketId })
  }

  const ticketMatch = path.match(/^\/api\/support\/tickets\/([^/]+)(?:\/(.*))?$/)
  if (ticketMatch) {
    const ticketId = validateText(ticketMatch[1]!, 120)
    const sub = ticketMatch[2] ?? ''
    const ticket = await loadTicket(ticketId)
    if (!ticket) return fail('Ticket not found', 404)
    if (!(await canAccessTicket(ticket))) return fail('Ticket not found', 404)
    if (sub === '' && method === 'GET') {
      const since = Number(new URL(request.url).searchParams.get('since') ?? 0) || 0
      const kindClause = ticketStaff ? '' : " AND kind<>'internal'"
      const messages = (await env.DB.prepare(`SELECT * FROM support_messages WHERE ticket_id=? AND created_at>=?${kindClause} ORDER BY created_at ASC LIMIT 200`).bind(ticketId, since).all<Record<string, unknown>>()).results
      const attachments = (await env.DB.prepare('SELECT id,message_id,original_name,mime,size,kind,status,created_at FROM support_attachments WHERE ticket_id=? ORDER BY created_at ASC LIMIT 200').bind(ticketId).all<Record<string, unknown>>()).results
      const now = Date.now()
      await env.DB.prepare('INSERT INTO ticket_reads (ticket_id,user_id,last_read_at,updated_at) VALUES (?,?,?,?) ON CONFLICT(ticket_id,user_id) DO UPDATE SET last_read_at=MAX(last_read_at, excluded.last_read_at), updated_at=excluded.updated_at').bind(ticketId, user.id, now, now).run().catch(() => {})
      return json({ ticket, messages, attachments, staff: ticketStaff })
    }
    if (sub === 'messages' && method === 'POST') {
      if (ticket.status === 'closed') return fail('This ticket is closed', 409)
      if (!(await rateLimit(env, 'ticketmsg', request, 60, 60, user.id))) return fail('Too many messages', 429)
      const body = await bodyJson(request)
      const text = validateText(body.body ?? '', 4000, true)
      const internal = body.internal === true
      if (internal && !ticketStaff) return fail('Staff only', 403)
      if (!text && !Array.isArray(body.attachmentIds)) return fail('Message is empty')
      const now = Date.now()
      const messageId = uid()
      const role = ticket.requester_id === user.id ? (isOwner(user, env) ? 'owner' : 'user') : ticketStaff ? 'staff' : 'seller'
      await env.DB.prepare('INSERT INTO support_messages (id,ticket_id,author_id,author_role,kind,body,attachment_count,created_at) VALUES (?,?,?,?,?,?,?,?)')
        .bind(messageId, ticketId, user.id, role, internal ? 'internal' : 'message', text, Array.isArray(body.attachmentIds) ? Math.min(3, body.attachmentIds.length) : 0, now).run()
      await bindAttachments(ticketId, messageId, body.attachmentIds)
      const nextStatus = ticket.status === 'resolved' && ticket.requester_id === user.id ? 'open' : ticket.status
      await env.DB.prepare('UPDATE support_tickets SET status=?, purge_due_at=?, last_message_at=?, updated_at=? WHERE id=?').bind(nextStatus, nextStatus === 'open' ? null : ticket.purge_due_at, now, now, ticketId).run()
      return json({ ok: true, messageId })
    }
    if (sub === 'attachments' && method === 'POST') {
      if (ticket.status === 'closed') return fail('This ticket is closed', 409)
      if (!(await rateLimit(env, 'ticketupload', request, 20, 3600, user.id))) return fail('Too many uploads', 429)
      const formData = await request.formData().catch(() => null)
      const file = formData?.get('file')
      if (!formData || !(file instanceof File) || file.size === 0) return fail('Choose a file to upload', 400)
      if (file.size > 5242880) return fail('File must be under 5 MB', 400)
      const bytes = new Uint8Array(await file.arrayBuffer())
      const sniffed = sniffAttachment(bytes, file.name || 'file')
      if (!sniffed) return fail('This file type is not allowed', 400)
      const total = await env.DB.prepare("SELECT COALESCE(SUM(size),0) AS s FROM support_attachments WHERE ticket_id=? AND status<>'purged'").bind(ticketId).first<{ s: number }>().catch(() => null)
      if (Number(total?.s ?? 0) + bytes.length > 26214400) return fail('Ticket attachment limit reached (25 MB)', 409)
      const attachmentId = uid()
      const storageKey = `tickets/${ticketId}/${attachmentId}.${sniffed.ext}`
      await ticketFiles(env).put(storageKey, bytes)
      const displayName = (file.name || `file.${sniffed.ext}`).replace(/[^\w.\- ()[\]]+/g, '_').slice(0, 120)
      await env.DB.prepare('INSERT INTO support_attachments (id,ticket_id,message_id,uploader_id,storage_key,original_name,mime,size,kind,status,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
        .bind(attachmentId, ticketId, null, user.id, storageKey, displayName, sniffed.mime, bytes.length, sniffed.kind, 'pending', Date.now()).run()
      return json({ ok: true, attachment: { id: attachmentId, name: displayName, mime: sniffed.mime, size: bytes.length, kind: sniffed.kind } })
    }
    if (sub.startsWith('attachments/') && method === 'GET') {
      const attachmentId = validateText(sub.slice('attachments/'.length), 120)
      const row = await env.DB.prepare('SELECT * FROM support_attachments WHERE id=? AND ticket_id=?').bind(attachmentId, ticketId).first<Record<string, unknown>>()
      if (!row || row.status === 'purged' || !row.storage_key) return fail('File no longer available', 404)
      const bytes = await ticketFiles(env).get(String(row.storage_key))
      if (!bytes) return fail('File no longer available', 404)
      const headers = new Headers()
      headers.set('content-type', String(row.mime))
      headers.set('x-content-type-options', 'nosniff')
      headers.set('cache-control', 'private, no-store')
      headers.set('content-disposition', row.kind === 'image' ? 'inline' : `attachment; filename="${String(row.original_name).replace(/"/g, '')}"`)
      return new Response(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer, { headers })
    }
    if (sub === 'resolve' && method === 'POST') {
      let sellerCanResolve = false
      if (!ticketStaff && ticket.store_id) {
        const owned = await env.DB.prepare('SELECT id FROM stores WHERE id=? AND owner_id=?').bind(ticket.store_id, user.id).first<{ id: string }>().catch(() => null)
        sellerCanResolve = Boolean(owned) && ticket.requester_id !== user.id
      }
      if (!ticketStaff && !sellerCanResolve) return fail('Staff only', 403)
      const now = Date.now()
      await env.DB.prepare("UPDATE support_tickets SET status='resolved', resolved_at=?, purge_due_at=?, updated_at=? WHERE id=?").bind(now, now + TICKET_RESOLVE_WINDOW_MS, now, ticketId).run()
      return json({ ok: true })
    }
    if (sub === 'close' && method === 'POST') {
      if (ticket.requester_id !== user.id && !ticketStaff) return fail('Only the ticket owner or staff can close it', 403)
      await closeTicketWithPurge(env, ticketId, user.id)
      return json({ ok: true })
    }
    if (sub === 'reopen' && method === 'POST') {
      if (ticket.status !== 'resolved') return fail('Ticket is not awaiting confirmation', 409)
      await env.DB.prepare("UPDATE support_tickets SET status='open', resolved_at=NULL, purge_due_at=NULL, updated_at=? WHERE id=?").bind(Date.now(), ticketId).run()
      return json({ ok: true })
    }
    if (sub === 'assign' && method === 'POST') {
      if (!ticketStaff) return fail('Staff only', 403)
      const assigneeId = validateText((await bodyJson(request)).assigneeId, 120, true) || null
      await env.DB.prepare('UPDATE support_tickets SET assignee_id=?, updated_at=? WHERE id=?').bind(assigneeId, Date.now(), ticketId).run()
      return json({ ok: true })
    }
    return fail('Not found', 404)
  }

  if (path === '/api/me/login-events' && method === 'GET') {
    try {
      const rows = await env.DB.prepare('SELECT id,method,ip,user_agent,created_at FROM login_events WHERE user_id=? ORDER BY created_at DESC LIMIT 30').bind(user.id).all()
      return json({ events: rows.results })
    } catch { return json({ events: [] }) }
  }

  if (path === '/api/me/api-keys' && method === 'GET') {
    try {
      const rows = await env.DB.prepare('SELECT id,key_prefix,label,plan,created_at,expires_at,revoked_at,scopes,last_used_at,last_used_ip,use_count FROM api_keys WHERE user_id=? ORDER BY created_at DESC LIMIT 100').bind(user.id).all()
      return json({ keys: rows.results })
    } catch { return json({ keys: [] }) }
  }

  if (path === '/api/me/api-keys' && method === 'POST') {
    if (!(await rateLimit(env, 'apikeycreate', request, 10, 3600, user.id))) return fail('Too many requests', 429)
    const body = await bodyJson(request)
    const label = validateText(body.label ?? '', 120, true)
    const hoursRaw = body.hours === undefined || body.hours === null || body.hours === 0 ? null : Number(body.hours)
    if (hoursRaw !== null && (!Number.isFinite(hoursRaw) || hoursRaw <= 0 || hoursRaw > 87600)) return fail('Invalid duration')
    const plain = secret('lc_key')
    const now = Date.now()
    const expiresAt = hoursRaw === null ? null : now + Math.round(hoursRaw * 3600000)
    const selfAllowedScopes = ['workspace', 'keys:read', 'keys:write']
    const scopesRaw = Array.isArray(body.scopes) ? body.scopes.filter((value): value is string => typeof value === 'string' && selfAllowedScopes.includes(value)) : ['workspace']
    const scopes = [...new Set(scopesRaw.length ? scopesRaw : ['workspace'])]
    await env.DB.prepare('INSERT INTO api_keys (id,user_id,key,plan,created_at,label,key_prefix,expires_at,revoked_at,scopes,created_by,last_used_at,use_count) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,0)').bind(uid(), user.id, await sha256hex(plain), user.plan, now, label, plain.slice(0, 12), expiresAt, null, scopes.join(','), user.id, null).run()
    await audit(env, user.id, 'api_key.self_create', 'api_key', plain.slice(0, 12), label)
    return json({ key: plain, expiresAt })
  }

  if (path === '/api/me/api-keys/revoke' && method === 'POST') {
    const body = await bodyJson(request)
    const id = validateText(body.id, 120)
    await env.DB.prepare('UPDATE api_keys SET revoked_at=? WHERE id=? AND user_id=? AND revoked_at IS NULL').bind(Date.now(), id, user.id).run()
    await audit(env, user.id, 'api_key.self_revoke', 'api_key', id)
    return json({ ok: true })
  }

  if (path === '/api/wallet' && method === 'GET') {
    const rows = await env.DB.prepare('SELECT w.id, w.key_value, w.label, w.created_at, k.status AS key_status, k.expires_at, k.executions, k.plan, k.hwid, k.frozen_until, p.name AS project_name FROM wallet_keys w LEFT JOIN keys k ON k.value = w.key_value LEFT JOIN projects p ON p.id = w.project_id WHERE w.user_id=? ORDER BY w.created_at DESC LIMIT 100').bind(user.id).all()
    const now = Date.now()
    const entries = rows.results.map((row: Record<string, unknown>) => {
      const frozenUntil = typeof row.frozen_until === 'number' ? row.frozen_until : null
      const expiresAt = typeof row.expires_at === 'number' ? row.expires_at : null
      const displayStatus = !row.key_status ? 'UNKNOWN' : frozenUntil && frozenUntil > now ? 'FROZEN' : row.key_status !== 'active' ? String(row.key_status).toUpperCase() : expiresAt !== null && expiresAt <= now ? 'EXPIRED' : 'ACTIVE'
      return {
        id: row.id,
        keyValue: row.key_value,
        label: row.label,
        createdAt: row.created_at,
        projectName: row.project_name ?? 'Unknown project',
        status: displayStatus,
        expiresAt,
        frozenUntil,
        executions: typeof row.executions === 'number' ? row.executions : 0,
        tier: row.plan === 'Free' ? 'free' : 'premium',
        bound: !!row.hwid,
      }
    })
    return json({ entries })
  }

  if (path === '/api/wallet/add' && method === 'POST') {
    if (!(await rateLimit(env, 'walletadd', request, 30, 3600, user.id))) return fail('Too many requests', 429)
    const body = await bodyJson(request)
    const keyValue = validateText(body.key, 256)
    const label = validateText(body.label ?? '', 80, true)
    const keyRow = await env.DB.prepare('SELECT * FROM keys WHERE value=?').bind(keyValue).first<KeyRow>()
    if (!keyRow) return fail('Key not found', 404)
    const id = uid()
    await env.DB.prepare('INSERT INTO wallet_keys (id,user_id,project_id,key_value,label,created_at) VALUES (?,?,?,?,?,?) ON CONFLICT(user_id,key_value) DO NOTHING')
      .bind(id, user.id, keyRow.project_id, keyValue, label, Date.now()).run()
    const stored = await env.DB.prepare('SELECT id,created_at FROM wallet_keys WHERE user_id=? AND key_value=?').bind(user.id, keyValue).first<{ id: string; created_at: number }>()
    await audit(env, user.id, 'wallet.add', 'key', keyRow.id, keyRow.project_id)
    return json({ ok: true, id: stored?.id ?? id })
  }

  if (path === '/api/wallet/remove' && method === 'POST') {
    const body = await bodyJson(request)
    const id = validateText(body.id, 120)
    const result = await env.DB.prepare('DELETE FROM wallet_keys WHERE id=? AND user_id=?').bind(id, user.id).run() as { meta?: { changes?: number } }
    if (!result.meta?.changes) return fail('Wallet entry not found', 404)
    await audit(env, user.id, 'wallet.remove', 'key', id)
    return json({ ok: true })
  }

  if (path === '/api/purchase-request' && method === 'POST') {
    if (!(await rateLimit(env, 'purchase', request, 5, 3600, user.id))) return fail('Too many requests', 429)
    const body = await bodyJson(request)
    const plan = validatePlan(body.plan)
    if (plan === 'Free') return fail('Choose a paid plan')
    const months = Number(body.months)
    if (!PURCHASE_MONTHS.includes(months)) return fail('Invalid period')
    const paymentRef = validateText(body.paymentRef, 120)
    const discordId = validateText(body.discordId ?? '', 120, true)
    const pending = await env.DB.prepare("SELECT id FROM purchase_requests WHERE user_id=? AND status='pending'").bind(user.id).first()
    if (pending) return fail('You already have a pending purchase request', 409)
    const id = uid()
    await env.DB.prepare('INSERT INTO purchase_requests (id,user_id,plan,months,payment_ref,discord_id,status,created_at,decided_at) VALUES (?,?,?,?,?,?,?, ?,NULL)').bind(id, user.id, plan, months, paymentRef, discordId, 'pending', Date.now()).run()
    return json({ ok: true, id })
  }

  const purchaseSlipMatch = path.match(/^\/api\/purchase-request\/([^/]+)\/slip$/)
  if (purchaseSlipMatch && method === 'POST') {
    if (!(await rateLimit(env, 'purchaseslip', request, 5, 3600, user.id))) return fail('Too many requests', 429)
    const purchaseId = purchaseSlipMatch[1]!
    const purchase = await env.DB.prepare('SELECT * FROM purchase_requests WHERE id=?').bind(purchaseId).first<{ id: string; user_id: string; status: string; slip_status?: string; slip_trans_ref_hash?: string }>()
    if (!purchase || purchase.user_id !== user.id) return fail('Purchase request not found', 404)
    if (purchase.status !== 'pending') return fail('Purchase request already decided', 409)
    if (!env.SLIPOK_API_KEY) return fail('Slip verification is not configured', 503)
    const formData = await request.formData().catch(() => null)
    const file = formData?.get('slip')
    if (!formData || !(file instanceof File) || file.size === 0 || file.size > 5242880) return fail('Upload a payment slip image under 5 MB', 400)
    const fileBytes = new Uint8Array(await file.arrayBuffer())
    if (!isRasterImageBytes(fileBytes)) return fail('Upload a PNG, JPEG, or WebP slip image', 400)
    const slipData = await verifySlipOk(env.SLIPOK_API_KEY, fileBytes, file.name || 'slip.png', file.type || 'image/png')
    const info: SlipInfo = slipData ? await parseSlipInfo(slipData) : { transRef: '', transRefHash: '', amountMinor: 0, receiverDigits: '', slipAt: 0 }
    const expectedAccounts = (env.PLATFORM_BANK_INFO ?? '').match(/\d{9,}/g) ?? []
    const expectedAccount = expectedAccounts.sort((a, b) => b.length - a.length)[0] ?? ''
    let reason = !slipData ? 'Slip verification service unavailable' : slipInfoProblem(info, expectedAccount)
    if (!reason && purchase.slip_trans_ref_hash && purchase.slip_trans_ref_hash !== info.transRefHash) await releaseSlip(env, purchase.slip_trans_ref_hash, purchase.id)
    if (!reason) reason = await claimSlip(env, info, 'reserve', 'plan_purchase', purchase.id)
    await recordSlipAttempt(env, info.transRefHash, user.id, 'plan_purchase', purchase.id, !reason, reason)
    if (reason) {
      await env.DB.prepare("UPDATE purchase_requests SET slip_status='failed' WHERE id=? AND status='pending'").bind(purchase.id).run().catch(() => {})
      return json({ ok: false, review: true, reason })
    }
    const now = Date.now()
    await env.DB.prepare("UPDATE purchase_requests SET slip_status='verified', slip_trans_ref_hash=?, slip_amount_minor=?, slip_at=?, slip_verified_at=? WHERE id=? AND status='pending'")
      .bind(info.transRefHash, info.amountMinor, info.slipAt, now, purchase.id).run()
    await audit(env, user.id, 'purchase.slip_verified', 'purchase_request', purchase.id, String(info.amountMinor))
    return json({ ok: true, verified: true, amountMinor: info.amountMinor, slipAt: info.slipAt })
  }

  if (path === '/api/purchase-requests' && method === 'GET') {
    const rows = await env.DB.prepare('SELECT * FROM purchase_requests WHERE user_id=? ORDER BY created_at DESC LIMIT 50').bind(user.id).all()
    return json({ requests: rows.results })
  }

  if (path === '/api/key/reset-hwid' && method === 'POST') {
    if (!apiKeyAllows(user, 'keys:write')) return fail('API key scope does not allow resetting HWIDs', 403)
    if (!(await rateLimit(env, 'hwidreset', request, 10, 3600, user.id))) return fail('Too many requests', 429)
    const body = await bodyJson(request)
    const keyValue = validateText(body.key, 256)
    const keyRow = await env.DB.prepare('SELECT * FROM keys WHERE value=?').bind(keyValue).first<KeyRow>()
    if (!keyRow) return fail('Key not found', 404)
    const project = await env.DB.prepare('SELECT * FROM projects WHERE id=?').bind(keyRow.project_id).first<Project>()
    if (!project) return fail('Project not found', 404)
    const siteOwner = isOwner(user, env)
    if (project.owner_id !== user.id && !siteOwner) return fail('Project owner access required', 403)
    if (!keyRow.hwid) return json({ ok: true, alreadyUnbound: true })
    const now = Date.now()
    if (!siteOwner && keyRow.last_reset_at !== null && now - keyRow.last_reset_at < project.hwid_cooldown * 3600000) return fail('HWID reset cooldown is active', 429)
    await env.DB.prepare('UPDATE keys SET hwid=NULL, last_reset_at=? WHERE id=?').bind(now, keyRow.id).run()
    return json({ ok: true })
  }

  if (path === '/api/key/kick' && method === 'POST') {
    if (!apiKeyAllows(user, 'keys:write')) return fail('API key scope does not allow kicking sessions', 403)
    if (!(await rateLimit(env, 'keykick', request, 60, 3600, user.id))) return fail('Too many requests', 429)
    const body = await bodyJson(request)
    const keyValue = validateText(body.key, 256)
    const keyRow = await env.DB.prepare('SELECT * FROM keys WHERE value=?').bind(keyValue).first<KeyRow>()
    if (!keyRow) return fail('Key not found', 404)
    const project = await env.DB.prepare('SELECT * FROM projects WHERE id=?').bind(keyRow.project_id).first<Project>()
    if (!project) return fail('Project not found', 404)
    if (project.owner_id !== user.id && !isOwner(user, env)) return fail('Project owner access required', 403)
    const onlyHwid = typeof body.hwid === 'string' && body.hwid ? validateText(body.hwid, 60, true).replace(/[\r\n|:=&]/g, '') : ''
    const now = Date.now()
    const updated = onlyHwid
      ? await env.DB.prepare('UPDATE key_sessions SET ended_at=? WHERE key_id=? AND hwid=? AND ended_at IS NULL').bind(now, keyRow.id, onlyHwid).run().catch(() => null) as { meta?: { changes?: number } } | null
      : await env.DB.prepare('UPDATE key_sessions SET ended_at=? WHERE key_id=? AND ended_at IS NULL').bind(now, keyRow.id).run().catch(() => null) as { meta?: { changes?: number } } | null
    await audit(env, user.id, 'key.sessions_kicked', 'key', keyRow.id, onlyHwid ? `hwid:${onlyHwid}` : 'all')
    return json({ ok: true, ended: Number(updated?.meta?.changes ?? 0) })
  }

  if (path === '/api/key/sessions' && method === 'GET') {
    if (!apiKeyAllows(user, 'keys:read')) return fail('API key scope does not allow reading key data', 403)
    const keyValue = validateText(new URL(request.url).searchParams.get('key') ?? '', 256)
    const keyRow = await env.DB.prepare('SELECT * FROM keys WHERE value=?').bind(keyValue).first<KeyRow>()
    if (!keyRow) return fail('Key not found', 404)
    const project = await env.DB.prepare('SELECT * FROM projects WHERE id=?').bind(keyRow.project_id).first<Project>()
    if (!project) return fail('Project not found', 404)
    if (project.owner_id !== user.id && !isOwner(user, env)) return fail('Project owner access required', 403)
    const rows = await env.DB.prepare('SELECT id,script_id,hwid,ip,place_id,username,executor,started_at,last_seen_at,ended_at FROM key_sessions WHERE key_id=? ORDER BY last_seen_at DESC LIMIT 50').bind(keyRow.id).all()
    return json({ sessions: rows.results })
  }

  if (path === '/api/project/migrate' && method === 'POST') {
    if (!apiKeyAllows(user, 'keys:write')) return fail('API key scope does not allow migrations', 403)
    if (!(await rateLimit(env, 'migrate', request, 10, 3600, user.id))) return fail('Too many requests', 429)
    const body = await bodyJson(request)
    const projectId = validateText(body.projectId, 120)
    const project = await env.DB.prepare('SELECT * FROM projects WHERE id=?').bind(projectId).first<Project>()
    if (!project) return fail('Project not found', 404)
    if (project.owner_id !== user.id && !isOwner(user, env)) return fail('Project owner access required', 403)
    const rawKeys = Array.isArray(body.keys) ? body.keys : null
    if (!rawKeys || rawKeys.length > 1000) return fail('Migration keys must be an array of at most 1000 entries', 400)
    const rawScripts = body.scripts === undefined ? [] : body.scripts
    if (!Array.isArray(rawScripts) || rawScripts.length > 50) return fail('Migration scripts must be an array of at most 50 entries', 400)
    const reissue = body.reissue === true
    const now = Date.now()
    let inserted = 0
    let skipped = 0
    const mappings: Array<{ oldValue: string; newValue: string }> = []
    const seen = new Set<string>()
    for (const item of rawKeys) {
      if (!item || typeof item !== 'object') { skipped++; continue }
      const record = item as Record<string, unknown>
      const oldValue = typeof record.value === 'string' ? record.value.trim().slice(0, 256) : ''
      if (!oldValue) { skipped++; continue }
      const existing = await env.DB.prepare('SELECT id FROM keys WHERE value=?').bind(oldValue).first<{ id: string }>()
      if (existing || seen.has(oldValue)) { skipped++; continue }
      seen.add(oldValue)
      const newValue = reissue ? secretForProject(project) : oldValue
      const statusRaw = typeof record.status === 'string' ? record.status : 'active'
      const status = statusRaw === 'paused' || statusRaw === 'banned' ? statusRaw : 'active'
      const expiresAt = typeof record.expiresAt === 'number' && Number.isFinite(record.expiresAt) ? Math.round(record.expiresAt) : null
      const note = typeof record.note === 'string' ? record.note.slice(0, 200) : ''
      const hwid = typeof record.hwid === 'string' && record.hwid && record.hwid !== 'unknown' ? record.hwid.slice(0, 60) : null
      await env.DB.prepare('INSERT INTO keys (id,project_id,value,status,created_at,expires_at,note,hwid,last_reset_at,executions,plan,is_test) VALUES (?,?,?,?,?,?,?,?,?,?,?,0)')
        .bind(uid(), project.id, newValue, status, now, expiresAt, note, hwid, null, 0, 'Starter').run()
      inserted++
      if (reissue) mappings.push({ oldValue, newValue })
    }
    let scriptsCreated = 0
    for (const item of rawScripts) {
      if (!item || typeof item !== 'object') continue
      const record = item as Record<string, unknown>
      const name = typeof record.name === 'string' ? record.name.trim().slice(0, 80) : ''
      const source = typeof record.source === 'string' ? record.source.slice(0, 1048576) : ''
      if (!name || !source) continue
      await env.DB.prepare("INSERT INTO scripts (id,project_id,name,source,enabled,versions,rollout_percent,active_version_id,created_at,updated_at) VALUES (?,?,?,?,1,'[]',100,'',?,?)")
        .bind(uid(), project.id, name, source, now, now).run()
      scriptsCreated++
    }
    await audit(env, user.id, 'project.migrate', 'project', project.id, `${inserted} keys inserted, ${skipped} skipped, ${scriptsCreated} scripts, reissue=${reissue}`)
    return json({ ok: true, inserted, skipped, scriptsCreated, mappings })
  }

  if (path === '/api/key/timeline' && method === 'GET') {
    if (!apiKeyAllows(user, 'keys:read')) return fail('API key scope does not allow reading key data', 403)
    const keyValue = validateText(new URL(request.url).searchParams.get('key') ?? '', 256)
    const keyRow = await env.DB.prepare('SELECT * FROM keys WHERE value=?').bind(keyValue).first<KeyRow>()
    if (!keyRow) return fail('Key not found', 404)
    const project = await env.DB.prepare('SELECT * FROM projects WHERE id=?').bind(keyRow.project_id).first<Project>()
    if (!project) return fail('Project not found', 404)
    if (project.owner_id !== user.id && !isOwner(user, env)) return fail('Project owner access required', 403)
    const rows = await env.DB.prepare('SELECT status,reason,hwid,ip,place_id,created_at FROM key_check_events WHERE key_id=? ORDER BY created_at DESC LIMIT 100').bind(keyRow.id).all()
    return json({ events: rows.results })
  }

  if ((path === '/api/script/rollout' || path === '/api/script/rollback') && method === 'POST') {
    if (!apiKeyAllows(user, 'keys:write')) return fail('API key scope does not allow changing rollouts', 403)
    if (!(await rateLimit(env, 'scriptrollout', request, 60, 3600, user.id))) return fail('Too many requests', 429)
    const body = await bodyJson(request)
    const scriptId = validateText(body.scriptId, 120)
    const script = await env.DB.prepare('SELECT * FROM scripts WHERE id=?').bind(scriptId).first<ScriptRow>()
    if (!script) return fail('Script not found', 404)
    const project = await env.DB.prepare('SELECT * FROM projects WHERE id=?').bind(script.project_id).first<Project>()
    if (!project) return fail('Project not found', 404)
    if (project.owner_id !== user.id && !isOwner(user, env)) return fail('Project owner access required', 403)
    const versions = parseScriptVersions(script.versions)
    if (path.endsWith('/rollback')) {
      const currentIndex = versions.findIndex(version => version.id === (script.active_version_id ?? ''))
      const previous = currentIndex > 0 ? versions[currentIndex - 1] : undefined
      const targetVersionId = previous?.id ?? ''
      await env.DB.prepare("UPDATE scripts SET active_version_id=?, rollout_percent=100 WHERE id=?").bind(targetVersionId, script.id).run()
      await audit(env, user.id, 'script.rollback', 'script', script.id, targetVersionId || 'head')
      return json({ ok: true, activeVersionId: targetVersionId, rolloutPercent: 100 })
    }
    const percent = Number(body.percent)
    if (!Number.isInteger(percent) || percent < 0 || percent > 100) return fail('Rollout percent must be between 0 and 100', 400)
    const versionId = typeof body.versionId === 'string' ? body.versionId.trim().slice(0, 120) : ''
    if (versionId && !versions.some(version => version.id === versionId)) return fail('Version not found', 404)
    await env.DB.prepare('UPDATE scripts SET active_version_id=?, rollout_percent=? WHERE id=?').bind(versionId, percent, script.id).run()
    await audit(env, user.id, 'script.rollout', 'script', script.id, `${versionId || 'head'} @ ${percent}%`)
    return json({ ok: true, activeVersionId: versionId, rolloutPercent: percent })
  }

  if (path === '/api/key/test-generate' && method === 'POST') {
    if (!apiKeyAllows(user, 'keys:write')) return fail('API key scope does not allow generating keys', 403)
    if (!(await rateLimit(env, 'testkeys', request, 30, 3600, user.id))) return fail('Too many requests', 429)
    const body = await bodyJson(request)
    const projectId = validateText(body.projectId, 120)
    const project = await env.DB.prepare('SELECT * FROM projects WHERE id=?').bind(projectId).first<Project>()
    if (!project) return fail('Project not found', 404)
    if (project.owner_id !== user.id && !isOwner(user, env)) return fail('Project owner access required', 403)
    const amountRaw = body.amount === undefined ? 1 : Number(body.amount)
    if (!Number.isInteger(amountRaw) || amountRaw < 1 || amountRaw > 10) return fail('Amount must be between 1 and 10', 400)
    const hoursRaw = body.hours === undefined || body.hours === null || body.hours === 0 ? null : Number(body.hours)
    if (hoursRaw !== null && (!Number.isFinite(hoursRaw) || hoursRaw <= 0 || hoursRaw > 87600)) return fail('Invalid duration', 400)
    const now = Date.now()
    const expiresAt = hoursRaw === null ? null : now + Math.round(hoursRaw * 3600000)
    const values: string[] = []
    for (let index = 0; index < amountRaw; index++) {
      const value = secretForProject(project)
      values.push(value)
      await env.DB.prepare('INSERT INTO keys (id,project_id,value,status,created_at,expires_at,note,hwid,last_reset_at,executions,plan,is_test) VALUES (?,?,?,?,?,?,?,?,?,?,?,1)')
        .bind(uid(), project.id, value, 'active', now, expiresAt, 'test', null, null, 0, 'Free').run()
    }
    await audit(env, user.id, 'key.test_generate', 'project', project.id, `${amountRaw} test keys`)
    return json({ keys: values, expiresAt })
  }

  if (path === '/api/agency' && method === 'POST') {
    if (!apiKeyAllows(user, 'keys:write')) return fail('API key scope does not allow agency management', 403)
    const body = await bodyJson(request)
    const name = validateText(body.name ?? '', 80)
    const id = uid()
    await env.DB.prepare('INSERT INTO agencies (id,owner_id,name,created_at) VALUES (?,?,?,?)').bind(id, user.id, name, Date.now()).run()
    await audit(env, user.id, 'agency.create', 'agency', id, name)
    return json({ ok: true, id })
  }

  if (path === '/api/agency' && method === 'GET') {
    if (!apiKeyAllows(user, 'keys:read')) return fail('API key scope does not allow reading agencies', 403)
    const agencyId = validateText(new URL(request.url).searchParams.get('id') ?? '', 120, true)
    const agency = agencyId
      ? await env.DB.prepare('SELECT * FROM agencies WHERE id=?').bind(agencyId).first<{ id: string; owner_id: string; name: string; created_at: number }>()
      : await env.DB.prepare('SELECT * FROM agencies WHERE owner_id=? ORDER BY created_at DESC LIMIT 1').bind(user.id).first<{ id: string; owner_id: string; name: string; created_at: number }>()
    if (!agency || (agency.owner_id !== user.id && !isOwner(user, env))) return fail('Agency not found', 404)
    const clientRows = await env.DB.prepare('SELECT c.id, c.user_id, c.project_id, c.label, c.created_at, u.name AS user_name, u.plan AS user_plan FROM agency_clients c LEFT JOIN users u ON u.id = c.user_id WHERE c.agency_id=? ORDER BY c.created_at ASC LIMIT 200').bind(agency.id).all()
    const clients = []
    for (const row of clientRows.results as Array<Record<string, unknown>>) {
      const clientProjectId = typeof row.project_id === 'string' ? row.project_id : ''
      const counts = clientProjectId
        ? await env.DB.prepare("SELECT COUNT(*) AS projects, (SELECT COUNT(*) FROM keys k WHERE k.project_id=? AND k.status='active') AS active_keys FROM projects WHERE id=?").bind(clientProjectId, clientProjectId).first<{ projects: number; active_keys: number }>().catch(() => null)
        : await env.DB.prepare("SELECT COUNT(*) AS projects, (SELECT COUNT(*) FROM keys k JOIN projects p ON p.id = k.project_id WHERE p.owner_id=? AND k.status='active') AS active_keys FROM projects WHERE owner_id=?").bind(String(row.user_id), String(row.user_id)).first<{ projects: number; active_keys: number }>().catch(() => null)
      clients.push({ ...row, projectCount: Number(counts?.projects ?? 0), activeKeys: Number(counts?.active_keys ?? 0) })
    }
    const invoices = (await env.DB.prepare('SELECT id,plan,months,status,payment_ref,created_at,decided_at,client_user_ids FROM purchase_requests WHERE agency_id=? ORDER BY created_at DESC LIMIT 50').bind(agency.id).all()).results
    return json({ agency, clients, invoices })
  }

  if (path === '/api/agency/clients' && method === 'POST') {
    if (!apiKeyAllows(user, 'keys:write')) return fail('API key scope does not allow agency management', 403)
    const body = await bodyJson(request)
    const agencyId = validateText(body.agencyId, 120)
    const clientUserId = validateText(body.userId, 120)
    const label = validateText(body.label ?? '', 80, true)
    const agency = await env.DB.prepare('SELECT * FROM agencies WHERE id=?').bind(agencyId).first<{ id: string; owner_id: string }>()
    if (!agency || (agency.owner_id !== user.id && !isOwner(user, env))) return fail('Agency not found', 404)
    const clientUser = await env.DB.prepare('SELECT id FROM users WHERE id=? OR discord_id=?').bind(clientUserId, clientUserId).first<{ id: string }>()
    if (!clientUser) return fail('Client user not found', 404)
    const id = uid()
    await env.DB.prepare('INSERT INTO agency_clients (id,agency_id,user_id,project_id,label,created_at) VALUES (?,?,?,?,?,?) ON CONFLICT(agency_id,user_id,project_id) DO NOTHING')
      .bind(id, agency.id, clientUser.id, '', label, Date.now()).run()
    const stored = await env.DB.prepare('SELECT id FROM agency_clients WHERE agency_id=? AND user_id=? AND project_id=?').bind(agency.id, clientUser.id, '').first<{ id: string }>()
    await audit(env, user.id, 'agency.client_add', 'agency', agency.id, clientUser.id)
    return json({ ok: true, id: stored?.id ?? id })
  }

  if (path === '/api/agency/clients/remove' && method === 'POST') {
    if (!apiKeyAllows(user, 'keys:write')) return fail('API key scope does not allow agency management', 403)
    const body = await bodyJson(request)
    const agencyId = validateText(body.agencyId, 120)
    const clientId = validateText(body.id, 120)
    const agency = await env.DB.prepare('SELECT * FROM agencies WHERE id=?').bind(agencyId).first<{ id: string; owner_id: string }>()
    if (!agency || (agency.owner_id !== user.id && !isOwner(user, env))) return fail('Agency not found', 404)
    const result = await env.DB.prepare('DELETE FROM agency_clients WHERE id=? AND agency_id=?').bind(clientId, agency.id).run() as { meta?: { changes?: number } }
    if (!result.meta?.changes) return fail('Client not found', 404)
    await audit(env, user.id, 'agency.client_remove', 'agency', agency.id, clientId)
    return json({ ok: true })
  }

  if (path === '/api/agency/invoices' && method === 'POST') {
    if (!apiKeyAllows(user, 'keys:write')) return fail('API key scope does not allow agency invoicing', 403)
    if (!(await rateLimit(env, 'agencyinvoice', request, 10, 3600, user.id))) return fail('Too many requests', 429)
    const body = await bodyJson(request)
    const agencyId = validateText(body.agencyId, 120)
    const plan = validatePlan(body.plan)
    if (plan === 'Free') return fail('Choose a paid plan', 400)
    const months = Number(body.months)
    if (!PURCHASE_MONTHS.includes(months)) return fail('Invalid period', 400)
    const agency = await env.DB.prepare('SELECT * FROM agencies WHERE id=?').bind(agencyId).first<{ id: string; owner_id: string }>()
    if (!agency || (agency.owner_id !== user.id && !isOwner(user, env))) return fail('Agency not found', 404)
    const clientIdsRaw = Array.isArray(body.clientUserIds) ? body.clientUserIds : []
    const clientIds = [...new Set(clientIdsRaw.filter((value): value is string => typeof value === 'string' && !!value.trim()).map(value => value.trim().slice(0, 120)))]
    if (!clientIds.length || clientIds.length > 50) return fail('Select between 1 and 50 agency clients', 400)
    const memberRows = await env.DB.prepare('SELECT user_id FROM agency_clients WHERE agency_id=?').bind(agency.id).all<{ user_id: string }>()
    const memberIds = new Set(memberRows.results.map(row => row.user_id))
    if (clientIds.some(clientId => !memberIds.has(clientId))) return fail('All invoice clients must belong to the agency', 400)
    const pending = await env.DB.prepare("SELECT id FROM purchase_requests WHERE agency_id=? AND status='pending'").bind(agency.id).first()
    if (pending) return fail('You already have a pending agency invoice', 409)
    const id = uid()
    const paymentRef = `AGENCY-${id.slice(0, 8).toUpperCase()}`
    await env.DB.prepare('INSERT INTO purchase_requests (id,user_id,plan,months,payment_ref,discord_id,status,created_at,decided_at,agency_id,client_user_ids) VALUES (?,?,?,?,?,?,?, ?,NULL,?,?)')
      .bind(id, user.id, plan, months, paymentRef, '', 'pending', Date.now(), agency.id, JSON.stringify(clientIds)).run()
    await audit(env, user.id, 'agency.invoice_create', 'purchase_request', id, `${plan} ${months}mo for ${clientIds.length} clients ref=${paymentRef}`)
    return json({ ok: true, id, paymentRef })
  }

  if (path === '/api/journeys' && method === 'GET') {
    if (!apiKeyAllows(user, 'keys:read')) return fail('API key scope does not allow reading journeys', 403)
    const projectId = validateText(new URL(request.url).searchParams.get('projectId') ?? '', 120, true)
    const project = projectId ? await env.DB.prepare('SELECT * FROM projects WHERE id=?').bind(projectId).first<Project>() : null
    if (projectId && (!project || (project.owner_id !== user.id && !isOwner(user, env)))) return fail('Project not found', 404)
    const rows = projectId
      ? await env.DB.prepare('SELECT * FROM lifecycle_journeys WHERE project_id=? ORDER BY created_at ASC LIMIT 100').bind(projectId).all()
      : await env.DB.prepare('SELECT j.* FROM lifecycle_journeys j JOIN projects p ON p.id = j.project_id WHERE p.owner_id=? ORDER BY j.created_at ASC LIMIT 200').bind(user.id).all()
    return json({ journeys: rows.results })
  }

  if (path === '/api/journeys' && method === 'POST') {
    if (!apiKeyAllows(user, 'keys:write')) return fail('API key scope does not allow managing journeys', 403)
    if (!(await rateLimit(env, 'journeys', request, 60, 3600, user.id))) return fail('Too many requests', 429)
    const body = await bodyJson(request)
    const projectId = validateText(body.projectId, 120)
    const name = validateText(body.name ?? '', 80)
    const triggerType = typeof body.trigger === 'string' ? body.trigger : ''
    if (!['first_login', 'expiry_soon', 'inactive_7d'].includes(triggerType)) return fail('Invalid journey trigger', 400)
    const message = validateText(body.message ?? '', 500)
    const project = await env.DB.prepare('SELECT * FROM projects WHERE id=?').bind(projectId).first<Project>()
    if (!project || (project.owner_id !== user.id && !isOwner(user, env))) return fail('Project not found', 404)
    const id = uid()
    const now = Date.now()
    await env.DB.prepare('INSERT INTO lifecycle_journeys (id,project_id,name,trigger_type,message,enabled,created_at,updated_at) VALUES (?,?,?,?,?,1,?,?)')
      .bind(id, project.id, name, triggerType, message, now, now).run()
    await audit(env, user.id, 'journey.create', 'journey', id, `${triggerType} for ${project.id}`)
    return json({ ok: true, id })
  }

  if ((path === '/api/journeys/toggle' || path === '/api/journeys/delete') && method === 'POST') {
    if (!apiKeyAllows(user, 'keys:write')) return fail('API key scope does not allow managing journeys', 403)
    const body = await bodyJson(request)
    const id = validateText(body.id, 120)
    const journey = await env.DB.prepare('SELECT * FROM lifecycle_journeys WHERE id=?').bind(id).first<{ id: string; project_id: string; enabled: number }>()
    if (!journey) return fail('Journey not found', 404)
    const project = await env.DB.prepare('SELECT * FROM projects WHERE id=?').bind(journey.project_id).first<Project>()
    if (!project || (project.owner_id !== user.id && !isOwner(user, env))) return fail('Project owner access required', 403)
    if (path.endsWith('/delete')) {
      await env.DB.prepare('DELETE FROM journey_sends WHERE journey_id=?').bind(id).run()
      await env.DB.prepare('DELETE FROM lifecycle_journeys WHERE id=?').bind(id).run()
      await audit(env, user.id, 'journey.delete', 'journey', id)
    } else {
      if (typeof body.enabled !== 'boolean') return fail('Invalid enabled flag', 400)
      await env.DB.prepare('UPDATE lifecycle_journeys SET enabled=?, updated_at=? WHERE id=?').bind(body.enabled ? 1 : 0, Date.now(), id).run()
      await audit(env, user.id, 'journey.toggle', 'journey', id, String(body.enabled))
    }
    return json({ ok: true })
  }

  if (path === '/api/bug-reports' && method === 'GET') {
    const ownerFilter = isOwner(user, env)
    const status = new URL(request.url).searchParams.get('status')
    const statusClause = status === 'open' || status === 'resolved' ? ' AND br.status=?' : ''
    const rows = ownerFilter
      ? await env.DB.prepare(`SELECT br.*, p.name AS project_name, s.name AS script_name FROM bug_reports br LEFT JOIN projects p ON p.id = br.project_id LEFT JOIN scripts s ON s.id = br.script_id WHERE 1=1${statusClause} ORDER BY br.last_seen_at DESC LIMIT 200`).bind(...(statusClause ? [status] : [])).all()
      : await env.DB.prepare(`SELECT br.*, p.name AS project_name, s.name AS script_name FROM bug_reports br LEFT JOIN projects p ON p.id = br.project_id LEFT JOIN scripts s ON s.id = br.script_id WHERE br.owner_id=?${statusClause} ORDER BY br.last_seen_at DESC LIMIT 200`).bind(...(statusClause ? [user.id, status] : [user.id])).all()
    return json({ reports: rows.results })
  }

  if (path === '/api/analytics' && method === 'GET') {
    const requestedDays = Math.floor(Number(new URL(request.url).searchParams.get('days')))
    const days = Number.isFinite(requestedDays) && requestedDays >= 1 && requestedDays <= 90 ? requestedDays : 30
    const since = Date.now() - days * 86400000
    type EventRow = { project_id: string; project_name: string | null; script_id: string; script_name: string | null; status: string; reason?: string; created_at: number }
    const scoped = isOwner(user, env)
      ? await env.DB.prepare('SELECT e.project_id, e.script_id, e.status, e.reason, e.created_at, p.name AS project_name, s.name AS script_name FROM key_check_events e LEFT JOIN projects p ON p.id = e.project_id LEFT JOIN scripts s ON s.id = e.script_id WHERE e.created_at>=? AND NOT EXISTS (SELECT 1 FROM keys k WHERE k.id = e.key_id AND COALESCE(k.is_test,0)=1) ORDER BY e.created_at ASC LIMIT 20000').bind(since).all<EventRow>()
      : await env.DB.prepare('SELECT e.project_id, e.script_id, e.status, e.reason, e.created_at, p.name AS project_name, s.name AS script_name FROM key_check_events e LEFT JOIN projects p ON p.id = e.project_id LEFT JOIN scripts s ON s.id = e.script_id WHERE e.created_at>=? AND e.project_id IN (SELECT id FROM projects WHERE owner_id=?) AND NOT EXISTS (SELECT 1 FROM keys k WHERE k.id = e.key_id AND COALESCE(k.is_test,0)=1) ORDER BY e.created_at ASC LIMIT 20000').bind(since, user.id).all<EventRow>()
    const byDayMap = new Map<string, { date: string; checks: number; active: number }>()
    for (let offset = days - 1; offset >= 0; offset--) {
      const day = new Date(Date.now() - offset * 86400000).toISOString().slice(0, 10)
      byDayMap.set(day, { date: day, checks: 0, active: 0 })
    }
    const byScriptMap = new Map<string, { scriptId: string; name: string; checks: number; active: number }>()
    const byProjectMap = new Map<string, { projectId: string; name: string; checks: number; active: number }>()
    let active = 0
    let rateLimited = 0
    const byReason: Record<string, number> = {}
    for (const row of scoped.results) {
      const day = new Date(row.created_at).toISOString().slice(0, 10)
      const bucket = byDayMap.get(day)
      if (bucket) { bucket.checks += 1; if (row.status === 'ACTIVE') bucket.active += 1 }
      if (row.status === 'ACTIVE') active += 1
      if (row.status === 'RATE_LIMITED') rateLimited += 1
      const reasonKey = row.reason || row.status
      byReason[reasonKey] = (byReason[reasonKey] ?? 0) + 1
      const scriptKey = row.script_id || '(no script)'
      const scriptEntry = byScriptMap.get(scriptKey) ?? { scriptId: row.script_id, name: row.script_name || row.script_id || 'No script specified', checks: 0, active: 0 }
      scriptEntry.checks += 1
      if (row.status === 'ACTIVE') scriptEntry.active += 1
      byScriptMap.set(scriptKey, scriptEntry)
      const projectKey = row.project_id || '(unknown project)'
      const projectEntry = byProjectMap.get(projectKey) ?? { projectId: row.project_id, name: row.project_name || row.project_id || 'Unknown project', checks: 0, active: 0 }
      projectEntry.checks += 1
      if (row.status === 'ACTIVE') projectEntry.active += 1
      byProjectMap.set(projectKey, projectEntry)
    }
    const checks = scoped.results.length
    const sessionRows = isOwner(user, env)
      ? await env.DB.prepare('SELECT status FROM reward_sessions WHERE created_at>=? LIMIT 20000').bind(since).all<{ status: string }>()
      : await env.DB.prepare('SELECT status FROM reward_sessions WHERE created_at>=? AND project_id IN (SELECT id FROM projects WHERE owner_id=?) LIMIT 20000').bind(since, user.id).all<{ status: string }>()
    const stepRows = isOwner(user, env)
      ? await env.DB.prepare("SELECT rss.status AS status FROM reward_session_steps rss JOIN reward_sessions rs ON rs.id = rss.session_id WHERE rs.created_at>=? LIMIT 20000").bind(since).all<{ status: string }>()
      : await env.DB.prepare("SELECT rss.status AS status FROM reward_session_steps rss JOIN reward_sessions rs ON rs.id = rss.session_id WHERE rs.created_at>=? AND rs.project_id IN (SELECT id FROM projects WHERE owner_id=?) LIMIT 20000").bind(since, user.id).all<{ status: string }>()
    let activeSessions = 0
    try {
      const freshAfter = Date.now() - 300000
      const sessionCount = isOwner(user, env)
        ? await env.DB.prepare('SELECT COUNT(*) AS c FROM key_sessions WHERE ended_at IS NULL AND last_seen_at>=?').bind(freshAfter).first<{ c: number }>()
        : await env.DB.prepare('SELECT COUNT(*) AS c FROM key_sessions WHERE ended_at IS NULL AND last_seen_at>=? AND project_id IN (SELECT id FROM projects WHERE owner_id=?)').bind(freshAfter, user.id).first<{ c: number }>()
      activeSessions = Number(sessionCount?.c ?? 0)
    } catch { activeSessions = 0 }
    return json({
      days,
      totals: { checks, active, denied: checks - active - rateLimited, rateLimited, activeSessions, byReason },
      funnel: {
        sessions: sessionRows.results.length,
        completed: sessionRows.results.filter(row => row.status === 'completed').length,
        stepsTotal: stepRows.results.length,
        stepsCompleted: stepRows.results.filter(row => row.status === 'completed').length,
      },
      byDay: [...byDayMap.values()],
      byScript: [...byScriptMap.values()].sort((a, b) => b.checks - a.checks).slice(0, 10),
      byProject: [...byProjectMap.values()].sort((a, b) => b.checks - a.checks),
    })
  }

  if ((path === '/api/bug-reports/status' || path === '/api/bug-reports/delete') && method === 'POST') {
    const body = await bodyJson(request)
    const id = validateText(body.id, 120)
    const report = await env.DB.prepare('SELECT id, owner_id FROM bug_reports WHERE id=?').bind(id).first<{ id: string; owner_id: string }>()
    if (!report) return fail('Bug report not found', 404)
    if (report.owner_id !== user.id && !isOwner(user, env)) return fail('Owner access required', 403)
    if (path.endsWith('/delete')) {
      await env.DB.prepare('DELETE FROM bug_reports WHERE id=?').bind(id).run()
      return json({ ok: true })
    }
    const status = body.status === 'resolved' ? 'resolved' : body.status === 'open' ? 'open' : ''
    if (!status) return fail('Invalid status')
    await env.DB.prepare('UPDATE bug_reports SET status=? WHERE id=?').bind(status, id).run()
    return json({ ok: true })
  }

  if (path === '/api/account/discord/unlink' && method === 'POST') {
    const body = await bodyJson(request)
    if (body.confirm !== true) return fail('Confirmation required')
    const before = (user.discord_id ?? '').slice(0, 120)
    await env.DB.prepare('UPDATE users SET discord_id=NULL WHERE id=?').bind(user.id).run()
    await audit(env, user.id, 'discord.unlink_self', 'user', user.id, before)
    return json({ ok: true })
  }

  if (path === '/api/account/password' && method === 'POST') {
    if (!(await rateLimit(env, 'password', request, 8, 900))) return fail('Too many attempts', 429)
    const body = await bodyJson(request)
    const current = validateText(body.current, 200)
    const next = validateText(body.next, 200)
    if (next.length < 8) return fail('Password must be at least 8 characters')
    const row = await env.DB.prepare('SELECT password_hash FROM users WHERE id=?').bind(user.id).first<{ password_hash: string | null }>()
    if (!row?.password_hash) return fail('This account has no password. Contact the workspace owner to set one.', 400)
    const [salt, hash] = row.password_hash.split(':')
    if (!salt || !hash || !equalTime(await hashPassword(current, salt), hash)) return fail('Current password is incorrect', 401)
    const newSalt = secret('salt')
    await env.DB.prepare('UPDATE users SET password_hash=? WHERE id=?').bind(`${newSalt}:${await hashPassword(next, newSalt)}`, user.id).run()
    const currentToken = cookieValue(request, 'lc_session')
    const currentHash = currentToken ? await sha256hex(currentToken) : ''
    await env.DB.prepare('DELETE FROM web_sessions WHERE user_id=? AND token_hash<>?').bind(user.id, currentHash).run().catch(() => {})
    return json({ ok: true })
  }

  if (path === '/api/account/2fa' && method === 'GET') {
    const row = await env.DB.prepare('SELECT totp_enabled FROM users WHERE id=?').bind(user.id).first<{ totp_enabled: number }>()
    return json({ enabled: row?.totp_enabled === 1 })
  }

  if (path === '/api/account/2fa/setup' && method === 'POST') {
    if (!(await rateLimit(env, 'twofactor', request, 10, 3600, user.id))) return fail('Too many requests', 429)
    const secret = base32Encode(crypto.getRandomValues(new Uint8Array(20)))
    await env.DB.prepare('UPDATE users SET totp_secret=?, totp_enabled=0 WHERE id=?').bind(await encryptValue(secret, env), user.id).run()
    return json({ secret, otpauth: otpauthUrl(secret, user.email || user.name) })
  }

  if (path === '/api/account/2fa/enable' && method === 'POST') {
    if (!(await rateLimit(env, 'twofactor', request, 10, 3600, user.id))) return fail('Too many requests', 429)
    const code = validateText((await bodyJson(request)).code, 10)
    const row = await env.DB.prepare('SELECT totp_secret FROM users WHERE id=?').bind(user.id).first<{ totp_secret: string }>()
    const secret = row?.totp_secret ? await decryptValue(row.totp_secret, env) : ''
    if (!secret || !(await verifyTotp(secret, code))) return fail('Invalid two-factor code', 401)
    await env.DB.prepare('UPDATE users SET totp_enabled=1 WHERE id=?').bind(user.id).run()
    await audit(env, user.id, '2fa.enable', 'user', user.id)
    return json({ ok: true })
  }

  if (path === '/api/account/2fa/disable' && method === 'POST') {
    if (!(await rateLimit(env, 'twofactor', request, 10, 3600, user.id))) return fail('Too many requests', 429)
    const code = validateText((await bodyJson(request)).code, 10)
    const row = await env.DB.prepare('SELECT totp_secret, totp_enabled FROM users WHERE id=?').bind(user.id).first<{ totp_secret: string; totp_enabled: number }>()
    const secret = row?.totp_secret ? await decryptValue(row.totp_secret, env) : ''
    if (!row?.totp_enabled || !secret || !(await verifyTotp(secret, code))) return fail('Invalid two-factor code', 401)
    await env.DB.prepare("UPDATE users SET totp_secret='', totp_enabled=0 WHERE id=?").bind(user.id).run()
    await audit(env, user.id, '2fa.disable', 'user', user.id)
    return json({ ok: true })
  }

  if (path === '/api/account/passkeys' && method === 'GET') {
    const rows = await env.DB.prepare('SELECT id, name, transports, created_at, last_used_at FROM passkeys WHERE user_id=? ORDER BY created_at DESC').bind(user.id).all()
    return json({ passkeys: rows.results })
  }

  if (path === '/api/account/passkeys/register/options' && method === 'POST') {
    if (!(await rateLimit(env, 'passkey', request, 20, 300, user.id))) return fail('Too many requests', 429)
    const { rpId, origin } = passkeyContext(request)
    const challenge = b64urlEncode(crypto.getRandomValues(new Uint8Array(32)))
    const token = await signPasskeyChallenge(env, { kind: 'register', challenge, exp: Date.now() + 300000, rpId, origin, userId: user.id })
    const existing = await env.DB.prepare('SELECT credential_id, transports FROM passkeys WHERE user_id=?').bind(user.id).all<{ credential_id: string; transports: string }>()
    return json({
      challenge,
      rp: { id: rpId, name: 'LuaCentrix' },
      user: { id: b64urlEncode(new TextEncoder().encode(user.id)), name: user.email || user.name, displayName: user.name },
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
      timeout: 300000,
      attestation: 'none',
      authenticatorSelection: { residentKey: 'preferred', userVerification: 'preferred' },
      excludeCredentials: existing.results.map(row => ({ type: 'public-key', id: row.credential_id, ...(row.transports ? { transports: row.transports.split(',') } : {}) })),
      token,
    })
  }

  if (path === '/api/account/passkeys/register' && method === 'POST') {
    if (!(await rateLimit(env, 'passkey', request, 20, 300, user.id))) return fail('Too many requests', 429)
    const body = await bodyJson(request)
    const challenge = await readPasskeyChallenge(env, typeof body.token === 'string' ? body.token : '')
    if (!challenge || challenge.kind !== 'register' || challenge.userId !== user.id) return fail('Passkey challenge expired', 401)
    const response = body.response && typeof body.response === 'object' ? body.response as Record<string, unknown> : {}
    const rawId = typeof response.rawId === 'string' ? response.rawId : typeof response.id === 'string' ? response.id : ''
    const clientDataJSON = typeof response.clientDataJSON === 'string' ? response.clientDataJSON : ''
    const attestationObject = typeof response.attestationObject === 'string' ? response.attestationObject : ''
    if (!rawId || !clientDataJSON || !attestationObject) return fail('Invalid passkey response', 400)
    let clientData: { type?: string; challenge?: string; origin?: string }
    try { clientData = JSON.parse(Buffer.from(clientDataJSON, 'base64url').toString('utf8')) as typeof clientData } catch { return fail('Invalid passkey response', 400) }
    if (clientData.type !== 'webauthn.create' || clientData.challenge !== challenge.challenge || clientData.origin !== challenge.origin) return fail('Invalid passkey response', 400)
    const decoded = cborDecode(b64urlDecode(attestationObject))
    if (!(decoded instanceof Map)) return fail('Invalid passkey response', 400)
    const authDataValue = decoded.get('authData')
    if (!(authDataValue instanceof Uint8Array)) return fail('Invalid passkey response', 400)
    const parsed = parseAuthenticatorData(authDataValue)
    if ((parsed.flags & 0x01) === 0 || (parsed.flags & 0x40) === 0 || !parsed.credentialId || !parsed.coseKey) return fail('Invalid passkey response', 400)
    if (b64urlEncode(parsed.credentialId) !== rawId) return fail('Invalid passkey response', 400)
    if (bytesToHex(parsed.rpIdHash) !== await sha256hex(challenge.rpId)) return fail('Invalid passkey response', 400)
    const cose = parseCoseKey(parsed.coseKey)
    await importCoseKey(cose)
    const duplicate = await env.DB.prepare('SELECT id FROM passkeys WHERE credential_id=?').bind(rawId).first()
    if (duplicate) return fail('This passkey is already registered', 409)
    const name = typeof body.name === 'string' && body.name.trim() ? validateText(body.name, 60).trim() : 'Passkey'
    const transports = Array.isArray(response.transports) ? response.transports.filter(item => typeof item === 'string').slice(0, 6).join(',') : ''
    await env.DB.prepare('INSERT INTO passkeys (id,user_id,credential_id,cose_key,alg,counter,transports,name,created_at,last_used_at) VALUES (?,?,?,?,?,?,?,?,?,NULL)').bind(uid(), user.id, rawId, b64urlEncode(parsed.coseKey), cose.alg, parsed.counter, transports, name, Date.now()).run()
    await audit(env, user.id, 'passkey.add', 'user', user.id, name)
    return json({ ok: true })
  }

  if (path === '/api/account/passkeys/delete' && method === 'POST') {
    const id = validateText((await bodyJson(request)).id, 120)
    const deleted = await env.DB.prepare('DELETE FROM passkeys WHERE id=? AND user_id=?').bind(id, user.id).run() as { meta?: { changes?: number } }
    if ((deleted.meta?.changes ?? 0) === 0) return fail('Passkey not found', 404)
    await audit(env, user.id, 'passkey.remove', 'user', user.id, id)
    return json({ ok: true })
  }

  if (path === '/api/billing/subscription' && method === 'GET') {
    const subscription = await env.DB.prepare('SELECT plan, status, current_period_end, cancel_at_period_end, updated_at FROM billing_subscriptions WHERE user_id=? ORDER BY updated_at DESC LIMIT 1').bind(user.id).first()
    const invoices = await env.DB.prepare('SELECT id, plan, amount_minor, currency, status, period_start, period_end, hosted_invoice_url, created_at FROM billing_invoices WHERE user_id=? ORDER BY created_at DESC LIMIT 20').bind(user.id).all()
    const raw = await env.KV.get('billing_prices').catch(() => null)
    let available: string[] = []
    try { const map = raw ? JSON.parse(raw) as Record<string, string> : {}; available = Object.keys(map).filter(plan => plan in PLAN_LIMITS) } catch {}
    return json({ configured: !!env.BILLING_STRIPE_SECRET, available, subscription: subscription ?? null, invoices: invoices.results })
  }

  if (path === '/api/billing/checkout' && method === 'POST') {
    if (!(await rateLimit(env, 'billing', request, 10, 300, user.id))) return fail('Too many requests', 429)
    const secretKey = env.BILLING_STRIPE_SECRET ?? ''
    if (!secretKey) return fail('Card billing is not configured yet. Use the manual plan purchase instead.', 503)
    const plan = validatePlan((await bodyJson(request)).plan)
    let priceId = ''
    try { const raw = await env.KV.get('billing_prices'); const map = raw ? JSON.parse(raw) as Record<string, string> : {}; priceId = map[plan] ?? '' } catch {}
    if (!priceId) return fail('No billing price is configured for this plan', 503)
    const origin = ((env.ALLOWED_ORIGIN ?? new URL(request.url).origin).split(',').map(value => value.trim()).filter(Boolean)[0]) ?? new URL(request.url).origin
    const form = new URLSearchParams()
    form.set('mode', 'subscription')
    form.set('line_items[0][price]', priceId)
    form.set('line_items[0][quantity]', '1')
    form.set('success_url', `${origin}/app/account?tab=plans&billing=success`)
    form.set('cancel_url', `${origin}/app/account?tab=plans&billing=cancel`)
    form.set('client_reference_id', user.id)
    form.set('metadata[userId]', user.id)
    if (user.email) form.set('customer_email', user.email)
    const response = await fetch('https://api.stripe.com/v1/checkout/sessions', { method: 'POST', headers: { authorization: `Bearer ${secretKey}`, 'content-type': 'application/x-www-form-urlencoded' }, body: form.toString() })
    const data = await response.json().catch(() => null) as { url?: string; error?: { message?: string } } | null
    if (!response.ok || !data?.url) return fail(data?.error?.message ?? 'Could not start checkout', 400)
    return json({ url: data.url })
  }

  if (path === '/api/account/profile' && method === 'POST') {
    const body = await bodyJson(request)
    const name = validateText(body.name, 80)
    const email = body.email === undefined || body.email === null || body.email === '' ? null : validateText(body.email, 200).toLowerCase()
    if (email) {
      const existing = await env.DB.prepare('SELECT id FROM users WHERE email=? AND id<>?').bind(email, user.id).first()
      if (existing) return fail('Email already in use', 409)
    }
    await env.DB.prepare('UPDATE users SET name=?, email=? WHERE id=?').bind(name, email, user.id).run()
    return json({ ok: true })
  }

  if (path === '/api/workspace' && method === 'GET') {
    if (!apiKeyAllows(user, 'keys:read')) return fail('API key scope does not allow reading the workspace', 403)
    const projects = (await env.DB.prepare('SELECT p.* FROM projects p LEFT JOIN project_members pm ON pm.project_id = p.id AND pm.user_id = ? WHERE p.owner_id = ? OR pm.user_id = ?').bind(user.id, user.id, user.id).all<Project>()).results
    let keyuiMeta = new Map<string, number>()
    try { keyuiMeta = new Map((await env.DB.prepare('SELECT project_id, updated_at FROM project_keyuis').bind().all<{ project_id: string; updated_at: number }>()).results.map(row => [row.project_id, row.updated_at] as const)) } catch {}
    const projectsWithKeyUi = projects.map(project => ({ ...project, has_custom_key_ui: keyuiMeta.has(project.id) ? 1 : 0, custom_key_ui_updated_at: keyuiMeta.get(project.id) ?? null }))
    const projectMembers = (await env.DB.prepare('SELECT pm.* FROM project_members pm JOIN projects p ON p.id = pm.project_id WHERE p.owner_id = ? OR pm.user_id = ?').bind(user.id, user.id).all()).results
    const scripts: ScriptRow[] = []
    const keys: KeyRow[] = []
    for (const project of projects) {
      scripts.push(...(await env.DB.prepare('SELECT * FROM scripts WHERE project_id=?').bind(project.id).all<ScriptRow>()).results)
      keys.push(...(await env.DB.prepare('SELECT * FROM keys WHERE project_id=?').bind(project.id).all<KeyRow>()).results)
    }
    const { password_hash: _passwordHash, avatar_hash: _avatarHash, totp_secret: _totpSecret, ...safeUser } = user as User & { password_hash?: string; avatar_hash?: string | null; totp_secret?: string }
    const safeUserWithAvatar = { ...safeUser, avatar: safeUser.discord_id ? discordAvatar(safeUser.discord_id, _avatarHash) : '' }
    const users = isOwner(user, env) ? (await env.DB.prepare('SELECT id,name,email,discord_id,role,plan,api_key,avatar_hash,status,plan_expires_at FROM users').all<User>()).results.map(item => ({ ...withAvatar(item), api_key: item.id === user.id ? item.api_key : '' })) : [safeUserWithAvatar]
    const messages = isOwner(user, env) ? (await env.DB.prepare('SELECT * FROM messages WHERE owner_id=? ORDER BY created_at DESC LIMIT 200').bind(user.id).all()).results : []
    return json({ user: safeUserWithAvatar, users, projects: projectsWithKeyUi, scripts, keys, messages, projectMembers })
  }

  const workspaceProjectAccess = async (projectId: string, adminOnly: boolean): Promise<Project | null> => {
    const project = await env.DB.prepare('SELECT * FROM projects WHERE id=?').bind(projectId).first<Project>()
    if (!project) return null
    if (project.owner_id === user.id || isOwner(user, env)) return project
    const membership = await env.DB.prepare('SELECT role FROM project_members WHERE user_id=? AND project_id=?').bind(user.id, projectId).first<{ role: string }>()
    if (!membership) return null
    if (adminOnly && membership.role !== 'admin' && membership.role !== 'owner') return null
    return project
  }
  const workspaceNumber = (value: unknown, fallback: number): number => typeof value === 'number' && Number.isFinite(value) ? value : fallback
  const workspaceText = (value: unknown, max: number): string => typeof value === 'string' ? value.slice(0, max) : ''
  const workspaceJson = (value: unknown, fallback: string): string => Array.isArray(value) || (value && typeof value === 'object') ? JSON.stringify(value) : typeof value === 'string' ? value : fallback

  if (path === '/api/workspace/project' && method === 'POST') {
    if (!apiKeyAllows(user, 'keys:write')) return fail('API key scope does not allow writing the workspace', 403)
    const body = await bodyJson(request)
    const id = validateText(body.id ?? '', 120)
    const name = validateText(body.name ?? '', 80)
    const fields = {
      name,
      webhookUrl: workspaceText(body.webhookUrl, 2048),
      hwidCooldown: Math.min(87600, Math.max(0, workspaceNumber(body.hwidCooldown, 24))),
      checkpoints: workspaceJson(body.checkpoints, '[]'),
      rewardHours: Math.min(87600, Math.max(0.01, workspaceNumber(body.rewardHours, 24))),
      placeIds: workspaceText(body.placeIds, 500),
      lootlabsTier: Math.min(4, Math.max(1, Math.round(workspaceNumber(body.lootlabsTier, 1)))),
      lootlabsTasks: Math.min(5, Math.max(1, Math.round(workspaceNumber(body.lootlabsTasks, 3)))),
      keySystemEnabled: body.keySystemEnabled === false ? 0 : 1,
      keyPrefix: /^[A-Za-z0-9_-]{2,20}$/.test(workspaceText(body.keyPrefix, 20).trim()) ? workspaceText(body.keyPrefix, 20).trim() : 'lc',
      maxSessions: Math.min(10, Math.max(1, Math.round(workspaceNumber(body.maxSessions, 1)))),
      entitlements: workspaceJson(body.entitlements, '[]'),
      remoteConfig: workspaceJson(body.remoteConfig, '{}'),
      remoteConfigVersion: Math.max(1, Math.round(workspaceNumber(body.remoteConfigVersion, 1))),
    }
    const existing = await env.DB.prepare('SELECT * FROM projects WHERE id=?').bind(id).first<Project>()
    if (existing) {
      if (!(await workspaceProjectAccess(id, true))) return fail('Project not found', 404)
      await env.DB.prepare('UPDATE projects SET name=?, webhook_url=?, hwid_cooldown=?, checkpoints=?, reward_hours=?, place_ids=?, lootlabs_tier=?, lootlabs_tasks=?, key_system_enabled=?, key_prefix=?, max_sessions=?, entitlements=?, remote_config=?, remote_config_version=? WHERE id=?')
        .bind(fields.name, fields.webhookUrl, fields.hwidCooldown, fields.checkpoints, fields.rewardHours, fields.placeIds, fields.lootlabsTier, fields.lootlabsTasks, fields.keySystemEnabled, fields.keyPrefix, fields.maxSessions, fields.entitlements, fields.remoteConfig, fields.remoteConfigVersion, id).run()
    } else {
      if (!isOwner(user, env)) {
        const limits = PLAN_LIMITS[user.plan] ?? PLAN_LIMITS.Free
        const count = await env.DB.prepare('SELECT COUNT(*) AS c FROM projects WHERE owner_id=?').bind(user.id).first<{ c: number }>()
        if ((count?.c ?? 0) >= limits.projects) return fail('Project quota reached for your plan', 403)
      }
      await env.DB.prepare('INSERT INTO projects (id,owner_id,name,webhook_url,hwid_cooldown,checkpoints,reward_hours,place_ids,lootlabs_tier,lootlabs_tasks,key_system_enabled,key_prefix,max_sessions,entitlements,remote_config,remote_config_version,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
        .bind(id, user.id, fields.name, fields.webhookUrl, fields.hwidCooldown, fields.checkpoints, fields.rewardHours, fields.placeIds, fields.lootlabsTier, fields.lootlabsTasks, fields.keySystemEnabled, fields.keyPrefix, fields.maxSessions, fields.entitlements, fields.remoteConfig, fields.remoteConfigVersion, Date.now()).run()
    }
    return json({ ok: true, id })
  }

  if (path === '/api/workspace/script' && method === 'POST') {
    if (!apiKeyAllows(user, 'keys:write')) return fail('API key scope does not allow writing the workspace', 403)
    const body = await bodyJson(request)
    const id = validateText(body.id ?? '', 120)
    const projectId = validateText(body.projectId ?? '', 120)
    const project = await workspaceProjectAccess(projectId, false)
    if (!project) return fail('Project not found', 404)
    const existing = await env.DB.prepare('SELECT * FROM scripts WHERE id=?').bind(id).first<ScriptRow>()
    if (existing && existing.project_id !== projectId) return fail('Script not found', 404)
    if (!existing && project.owner_id === user.id && !isOwner(user, env)) {
      const ownerRow = await env.DB.prepare('SELECT plan FROM users WHERE id=?').bind(project.owner_id).first<{ plan: string }>()
      const limits = PLAN_LIMITS[ownerRow?.plan ?? user.plan] ?? PLAN_LIMITS.Free
      const count = await env.DB.prepare('SELECT COUNT(*) AS c FROM scripts WHERE project_id=?').bind(projectId).first<{ c: number }>()
      if ((count?.c ?? 0) >= limits.scripts) return fail('Script quota reached for this project', 403)
    }
    const name = validateText(body.name ?? '', 80)
    const source = validateText(body.source ?? '', 1048576, true)
    const enabled = body.enabled === false ? 0 : 1
    const rollout = Math.min(100, Math.max(0, Math.round(workspaceNumber(body.rolloutPercent, 100))))
    const activeVersionId = workspaceText(body.activeVersionId, 120)
    const versionsRaw = Array.isArray(body.versions) ? body.versions.slice(0, 100) : []
    const versions = versionsRaw.map((entry, index) => {
      const v = entry && typeof entry === 'object' ? entry as Record<string, unknown> : {}
      return { id: workspaceText(v.id, 120) || `${id}-v${index + 1}`, source: workspaceText(v.source, 1048576), createdAt: workspaceNumber(v.createdAt, Date.now()), ...(typeof v.channel === 'string' ? { channel: v.channel } : {}) }
    })
    if (!versions.length) versions.push({ id: `${id}-v1`, source, createdAt: Date.now() })
    const now = Date.now()
    if (existing) {
      await env.DB.prepare('UPDATE scripts SET name=?, source=?, enabled=?, versions=?, rollout_percent=?, active_version_id=?, updated_at=? WHERE id=?')
        .bind(name, source, enabled, JSON.stringify(versions), rollout, activeVersionId, now, id).run()
    } else {
      await env.DB.prepare('INSERT INTO scripts (id,project_id,name,source,enabled,versions,rollout_percent,active_version_id,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
        .bind(id, projectId, name, source, enabled, JSON.stringify(versions), rollout, activeVersionId, now, now).run()
    }
    return json({ ok: true, id })
  }

  if (path === '/api/workspace/keys' && method === 'POST') {
    if (!apiKeyAllows(user, 'keys:write')) return fail('API key scope does not allow writing the workspace', 403)
    const body = await bodyJson(request)
    const projectId = validateText(body.projectId ?? '', 120)
    const project = await workspaceProjectAccess(projectId, true)
    if (!project) return fail('Project not found', 404)
    if (!Array.isArray(body.keys) || body.keys.length < 1 || body.keys.length > 1000) return fail('Import must contain 1–1000 keys')
    const statements = []
    const seen = new Set<string>()
    for (const raw of body.keys) {
      if (!raw || typeof raw !== 'object') return fail('Invalid key entry')
      const item = raw as Record<string, unknown>
      const keyId = validateText(item.id ?? '', 120)
      const value = validateText(item.value ?? '', 256)
      if (seen.has(value)) return fail('Duplicate key value')
      seen.add(value)
      const existing = await env.DB.prepare('SELECT id, project_id FROM keys WHERE id=?').bind(keyId).first<{ id: string; project_id: string }>()
      if (existing && existing.project_id !== projectId) return fail('Key not found', 404)
      const status = item.status === 'paused' || item.status === 'banned' ? item.status : 'active'
      const tier = item.tier === 'premium' || item.plan === 'premium' || item.plan === 'Starter' || item.plan === 'Intermediate' || item.plan === 'Advance' ? 'premium' : 'free'
      const expiresAt = typeof item.expiresAt === 'number' && Number.isFinite(item.expiresAt) ? item.expiresAt : null
      const lastResetAt = typeof item.lastResetAt === 'number' && Number.isFinite(item.lastResetAt) ? item.lastResetAt : null
      const executions = Math.max(0, Math.round(workspaceNumber(item.executions, 0)))
      statements.push(env.DB.prepare('INSERT INTO keys (id,project_id,value,status,tier,plan,created_at,expires_at,note,hwid,last_reset_at,executions,is_test) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET project_id=excluded.project_id, value=excluded.value, status=excluded.status, tier=excluded.tier, plan=excluded.plan, expires_at=excluded.expires_at, note=excluded.note, hwid=excluded.hwid, last_reset_at=excluded.last_reset_at, executions=excluded.executions, is_test=excluded.is_test')
        .bind(keyId, projectId, value, status, tier, tier === 'premium' ? 'Starter' : 'Free', Date.now(), expiresAt, workspaceText(item.note, 1000), typeof item.hwid === 'string' && item.hwid ? item.hwid.slice(0, 60) : null, lastResetAt, executions, item.isTest === true || item.isTest === 1 ? 1 : 0))
    }
    await env.DB.batch(statements)
    return json({ ok: true, count: statements.length })
  }

  if (path === '/api/workspace/delete' && method === 'POST') {
    if (!apiKeyAllows(user, 'keys:write')) return fail('API key scope does not allow writing the workspace', 403)
    const body = await bodyJson(request)
    const kind = body.kind === 'project' || body.kind === 'script' || body.kind === 'key' ? body.kind : ''
    const id = validateText(body.id ?? '', 120)
    if (!kind || !id) return fail('Invalid input')
    if (kind === 'project') {
      const project = await env.DB.prepare('SELECT * FROM projects WHERE id=?').bind(id).first<Project>()
      if (!project || !(project.owner_id === user.id || isOwner(user, env))) return fail('Project not found', 404)
      await env.DB.batch([
        env.DB.prepare('DELETE FROM keys WHERE project_id=?').bind(id),
        env.DB.prepare('DELETE FROM scripts WHERE project_id=?').bind(id),
        env.DB.prepare('DELETE FROM project_members WHERE project_id=?').bind(id),
        env.DB.prepare('DELETE FROM projects WHERE id=?').bind(id),
      ])
    } else if (kind === 'script') {
      const script = await env.DB.prepare('SELECT * FROM scripts WHERE id=?').bind(id).first<ScriptRow>()
      if (!script || !(await workspaceProjectAccess(script.project_id, false))) return fail('Script not found', 404)
      await env.DB.prepare('DELETE FROM scripts WHERE id=?').bind(id).run()
    } else {
      const keyRow = await env.DB.prepare('SELECT * FROM keys WHERE id=?').bind(id).first<{ id: string; project_id: string }>()
      if (!keyRow || !(await workspaceProjectAccess(keyRow.project_id, true))) return fail('Key not found', 404)
      await env.DB.prepare('DELETE FROM keys WHERE id=?').bind(id).run()
    }
    return json({ ok: true })
  }

  if (path === '/api/project/settings' && method === 'POST') {
    if (!apiKeyAllows(user, 'keys:write')) return fail('API key scope does not allow writing project settings', 403)
    const body = await bodyJson(request)
    const projectId = validateText(body.projectId ?? '', 120)
    const project = await env.DB.prepare('SELECT id, owner_id FROM projects WHERE id=?').bind(projectId).first<{ id: string; owner_id: string }>()
    if (!project) return fail('Project not found', 404)
    if (project.owner_id !== user.id && !isOwner(user, env)) {
      const membership = await env.DB.prepare('SELECT role FROM project_members WHERE project_id=? AND user_id=?').bind(projectId, user.id).first<{ role: string }>()
      if (!membership || membership.role !== 'admin') return fail('Admin access required for this project', 403)
    }
    await saveProjectSettings(env, projectId, body)
    const externalBody = body.externalKeySystem && typeof body.externalKeySystem === 'object' ? body.externalKeySystem as { url?: unknown; enabled?: unknown } : null
    let savedKeySystemEnabled = true
    let savedKeyPrefix = 'lc'
    try {
      const savedProject = await env.DB.prepare('SELECT key_system_enabled, key_prefix FROM projects WHERE id=?').bind(projectId).first<{ key_system_enabled: number; key_prefix?: string | null }>()
      savedKeySystemEnabled = savedProject?.key_system_enabled !== 0
      savedKeyPrefix = projectKeyPrefix(savedProject ?? {})
    } catch {}
    let savedKeyUi: { updated_at: number } | null = null
    try { savedKeyUi = await env.DB.prepare('SELECT updated_at FROM project_keyuis WHERE project_id=?').bind(projectId).first<{ updated_at: number }>() } catch {}
    let savedKeyUiSettings: ReturnType<typeof keyUiSettings> | null = null
    try {
      const savedUiProject = await env.DB.prepare('SELECT key_ui_enabled,key_ui_title,key_ui_desc,key_ui_placeholder,key_ui_get_button,key_ui_redeem_button,key_ui_icon,key_ui_icon_updated_at FROM projects WHERE id=?').bind(projectId).first<Project>()
      if (savedUiProject) savedKeyUiSettings = keyUiSettings({ ...savedUiProject, id: projectId, key_prefix: savedKeyPrefix })
    } catch {}
    return json({ ok: true, lootlabsConfigured: Boolean(body.lootlabsToken), linkvertiseConfigured: Boolean(body.linkvertiseToken), externalKeySystemConfigured: Boolean(externalBody?.url && externalBody.enabled !== false), keySystemEnabled: savedKeySystemEnabled, hasCustomKeyUi: !!savedKeyUi, customKeyUiUpdatedAt: savedKeyUi?.updated_at ?? null, keyPrefix: savedKeyPrefix, keyUiEnabled: savedKeyUiSettings?.enabled ?? body.keyUiEnabled !== false, keyUiTitle: savedKeyUiSettings?.title ?? (typeof body.keyUiTitle === 'string' ? body.keyUiTitle : undefined), keyUiDescription: savedKeyUiSettings?.description ?? (typeof body.keyUiDescription === 'string' ? body.keyUiDescription : undefined), keyUiPlaceholder: savedKeyUiSettings?.placeholder ?? (typeof body.keyUiPlaceholder === 'string' ? body.keyUiPlaceholder : undefined), keyUiGetButtonText: savedKeyUiSettings?.getKeyButtonText ?? (typeof body.keyUiGetButtonText === 'string' ? body.keyUiGetButtonText : undefined), keyUiRedeemButtonText: savedKeyUiSettings?.redeemButtonText ?? (typeof body.keyUiRedeemButtonText === 'string' ? body.keyUiRedeemButtonText : undefined), hasKeyUiIcon: savedKeyUiSettings?.hasIcon ?? (typeof body.keyUiIcon === 'string' ? body.keyUiIcon !== '' : undefined), keyUiIconUpdatedAt: savedKeyUiSettings?.iconUpdatedAt ?? null })
  }

  if (path === '/api/webhooks/test' && method === 'POST') {
    const body = await bodyJson(request)
    const projectId = validateText(body.projectId ?? '', 120)
    const project = await env.DB.prepare('SELECT id, owner_id FROM projects WHERE id=?').bind(projectId).first<{ id: string; owner_id: string }>()
    if (!project) return fail('Project not found', 404)
    if (project.owner_id !== user.id && !isOwner(user, env)) {
      const membership = await env.DB.prepare('SELECT role FROM project_members WHERE project_id=? AND user_id=?').bind(projectId, user.id).first<{ role: string }>()
      if (!membership || membership.role !== 'admin') return fail('Admin access required for this project', 403)
    }
    const status = await emitWebhook(env, projectId, 'test.ping', { message: 'LuaCentrix webhook test' }, true)
    return json({ ok: status === 'delivered', status })
  }

  if (path === '/api/webhooks' && method === 'GET') {
    const projectId = validateText(new URL(request.url).searchParams.get('projectId') ?? '', 120)
    const project = await env.DB.prepare('SELECT id, owner_id FROM projects WHERE id=?').bind(projectId).first<{ id: string; owner_id: string }>()
    if (!project) return fail('Project not found', 404)
    if (project.owner_id !== user.id && !isOwner(user, env)) {
      const membership = await env.DB.prepare('SELECT role FROM project_members WHERE project_id=? AND user_id=?').bind(projectId, user.id).first<{ role: string }>()
      if (!membership || membership.role !== 'admin') return fail('Admin access required for this project', 403)
    }
    const row = await env.DB.prepare("SELECT url,events,enabled,template,updated_at,secret<>'' AS secret_configured FROM project_webhooks WHERE project_id=?").bind(projectId).first<{ url: string; events: string; enabled: number; template: string; updated_at: number; secret_configured: number }>()
    const deliveries = await env.DB.prepare('SELECT id,event,status,created_at FROM webhook_deliveries WHERE user_id=? ORDER BY created_at DESC LIMIT 20').bind(user.id).all()
    return json({ webhook: row ?? null, deliveries: deliveries.results })
  }
  if (path === '/api/webhooks' && method === 'POST') {
    const body = await bodyJson(request)
    const projectId = validateText(body.projectId ?? '', 120)
    const project = await env.DB.prepare('SELECT id, owner_id FROM projects WHERE id=?').bind(projectId).first<{ id: string; owner_id: string }>()
    if (!project) return fail('Project not found', 404)
    if (project.owner_id !== user.id && !isOwner(user, env)) {
      const membership = await env.DB.prepare('SELECT role FROM project_members WHERE project_id=? AND user_id=?').bind(projectId, user.id).first<{ role: string }>()
      if (!membership || membership.role !== 'admin') return fail('Admin access required for this project', 403)
    }
    await saveProjectSettings(env, projectId, { webhook: { url: body.url, events: body.events, secret: body.secret, enabled: body.enabled } })
    return json({ ok: true })
  }

  if (path === '/api/integrations' && method === 'GET') {
    const rows = (await env.DB.prepare('SELECT user_id,provider,enabled,updated_at FROM creator_integrations WHERE user_id=?').bind(user.id).all()).results
    return json({ integrations: rows })
  }

  if (path === '/api/integrations' && method === 'POST') {
    const body = await bodyJson(request)
    const provider = body.provider === 'LootLabs' ? 'LootLabs' : body.provider === 'Linkvertise' ? 'Linkvertise' : ''
    if (!provider) return fail('Unknown provider')
    const token = provider === 'LootLabs' ? validateText(body.token, 500) : validateText(body.token ?? '', 500, true)
    const secret = provider === 'Linkvertise' ? validateText(body.secret, 500) : validateText(body.secret ?? '', 500, true)
    const tokenEncrypted = await encryptValue(token, env)
    const secretEncrypted = await encryptValue(secret, env)
    await env.DB.prepare('INSERT INTO creator_integrations (user_id,provider,token_encrypted,secret_encrypted,enabled,updated_at) VALUES (?,?,?,?,?,?) ON CONFLICT(user_id,provider) DO UPDATE SET token_encrypted=excluded.token_encrypted, secret_encrypted=excluded.secret_encrypted, enabled=1, updated_at=excluded.updated_at')
      .bind(user.id, provider, tokenEncrypted, secretEncrypted, 1, Date.now()).run()
    return json({ ok: true, provider })
  }

  if (path === '/api/integrations/toggle' && method === 'POST') {
    const body = await bodyJson(request)
    const provider = body.provider === 'LootLabs' ? 'LootLabs' : body.provider === 'Linkvertise' ? 'Linkvertise' : ''
    if (!provider || typeof body.enabled !== 'boolean') return fail('Invalid input')
    await env.DB.prepare('UPDATE creator_integrations SET enabled=? WHERE user_id=? AND provider=?').bind(body.enabled ? 1 : 0, user.id, provider).run()
    return json({ ok: true })
  }

  if (path === '/api/reward/start' && method === 'POST') {
    const body = await bodyJson(request)
    const projectId = validateText(body.projectId, 120)
    const provider = body.provider === 'LootLabs' ? 'LootLabs' : body.provider === 'Linkvertise' ? 'Linkvertise' : body.provider === 'Custom' ? 'Custom' : ''
    if (!provider) return fail('Unknown provider')
    await saveProjectSettings(env, projectId, body)
    const session = await createRewardSession(env, user.id, projectId, provider, request)
    if (!session) return fail('Project not found', 400)
    const callbackBase = new URL(request.url).origin
    const callback = provider === 'LootLabs'
      ? `${callbackBase}/api/lootlabs/postback?session=${encodeURIComponent(session.id)}`
      : provider === 'Linkvertise'
        ? `${callbackBase}/api/linkvertise/callback?session=${encodeURIComponent(session.id)}`
        : `${callbackBase}/api/reward/complete`
    const step = await env.DB.prepare('SELECT ad_link FROM reward_session_steps WHERE session_id=? ORDER BY step_index LIMIT 1').bind(session.id).first<{ ad_link: string }>()
    return json({ sessionId: session.id, rewardUrl: `${callbackBase}/reward/${session.id}`, getkeyUrl: `${callbackBase}/get/${session.id}`, lockerUrl: step?.ad_link ?? '', callback })
  }

  if (path.startsWith('/api/owner/')) {
    const requiredPermission = ownerRoutePermission(path)
    if (!requiredPermission || !(await hasOwnerPermission(env, user, requiredPermission))) return fail('Owner access required', 403)
    const isSuperOwner = isOwner(user, env) && keyAllowsOwner(user)
    if (path === '/api/owner/stores' && method === 'GET') {
      const rows = await env.DB.prepare('SELECT s.id, s.owner_id, s.slug, s.name, s.logo, s.currency, s.status, s.created_at, u.name AS owner_name, u.email AS owner_email, (SELECT COUNT(*) FROM store_products p WHERE p.store_id = s.id) AS product_count, (SELECT COUNT(*) FROM store_orders o WHERE o.store_id = s.id) AS order_count FROM stores s LEFT JOIN users u ON u.id = s.owner_id ORDER BY s.created_at DESC LIMIT 500').all<{ id: string }>()
      const products = await env.DB.prepare('SELECT id, store_id, title, active FROM store_products ORDER BY created_at DESC LIMIT 5000').all<{ id: string; store_id: string; title: string; active: number }>()
      return json({ stores: rows.results.map(row => ({ ...row, products: products.results.filter(product => product.store_id === row.id) })) })
    }
    if (path === '/api/owner/stores/status' && method === 'POST') {
      const body = await bodyJson(request)
      const id = validateText(body.id, 120)
      const status = body.status === 'suspended' ? 'suspended' : body.status === 'active' ? 'active' : ''
      if (!status) return fail('Invalid status')
      const store = await env.DB.prepare('SELECT id, slug FROM stores WHERE id=?').bind(id).first<{ id: string; slug: string }>()
      if (!store) return fail('Store not found', 404)
      const reason = validateText(body.reason ?? '', 500, true)
      await env.DB.prepare('UPDATE stores SET status=? WHERE id=?').bind(status, id).run()
      await logModeration(env, user.id, status === 'suspended' ? 'store.suspend' : 'store.reactivate', 'store', id, reason)
      await audit(env, user.id, status === 'suspended' ? 'store.suspend' : 'store.reactivate', 'store', id, reason)
      return json({ ok: true })
    }
    if (path === '/api/owner/products/remove' && method === 'POST') {
      const body = await bodyJson(request)
      const id = validateText(body.id, 120)
      const product = await env.DB.prepare('SELECT id, title FROM store_products WHERE id=?').bind(id).first<{ id: string; title: string }>()
      if (!product) return fail('Product not found', 404)
      const reason = validateText(body.reason ?? '', 500, true)
      await env.DB.prepare('UPDATE store_products SET active=0 WHERE id=?').bind(id).run()
      await logModeration(env, user.id, 'product.remove', 'product', id, reason)
      await audit(env, user.id, 'product.remove', 'product', id, reason)
      return json({ ok: true })
    }
    if (path === '/api/owner/moderation-log' && method === 'GET') {
      const rows = await env.DB.prepare('SELECT ml.*, u.name AS actor_name FROM moderation_log ml LEFT JOIN users u ON u.id = ml.actor_id ORDER BY ml.created_at DESC LIMIT 200').all()
      return json({ log: rows.results })
    }
    if (path === '/api/owner/purchase-requests' && method === 'GET') {
      const rows = await env.DB.prepare("SELECT pr.*, u.name AS user_name, u.email AS user_email, u.discord_id AS user_discord_id, u.plan AS current_plan FROM purchase_requests pr JOIN users u ON u.id = pr.user_id ORDER BY CASE pr.status WHEN 'pending' THEN 0 WHEN 'approved' THEN 1 ELSE 2 END, pr.created_at DESC LIMIT 200").all()
      return json({ requests: rows.results })
    }
    if (path === '/api/owner/purchase-requests/decide' && method === 'POST') {
      const body = await bodyJson(request)
      const id = validateText(body.id, 120)
      const approve = body.decision === 'approve'
      if (!approve && body.decision !== 'reject') return fail('Invalid decision')
      const purchase = await env.DB.prepare('SELECT * FROM purchase_requests WHERE id=?').bind(id).first<{ id: string; user_id: string; plan: string; months: number; status: string; slip_status?: string; slip_trans_ref_hash?: string; agency_id?: string; client_user_ids?: string }>()
      if (!purchase) return fail('Purchase request not found', 404)
      if (purchase.status !== 'pending') return fail('Request already decided', 409)
      const overrideReason = typeof body.overrideReason === 'string' ? body.overrideReason.trim().slice(0, 200) : ''
      if (approve && purchase.slip_status === 'failed' && !overrideReason) return fail('Verify a slip or provide an override reason', 409)
      if (approve && purchase.slip_trans_ref_hash) {
        const claimReason = await consumeSlipReservation(env, purchase.slip_trans_ref_hash, purchase.id)
        if (claimReason) return fail(claimReason, 409)
      }
      const now = Date.now()
      if (approve) {
        const months = body.months === undefined ? purchase.months : Number(body.months)
        if (!PURCHASE_MONTHS.includes(months)) return fail('Invalid period')
        const applyPlan = async (targetUserId: string): Promise<number> => {
          const target = await env.DB.prepare('SELECT plan, plan_expires_at FROM users WHERE id=?').bind(targetUserId).first<{ plan: string; plan_expires_at: number | null }>()
          if (!target) throw new Error('Invalid user')
          const base = target!.plan_expires_at && target!.plan_expires_at > now && target!.plan === purchase.plan ? target!.plan_expires_at : now
          const expiryDate = new Date(base)
          expiryDate.setMonth(expiryDate.getMonth() + months)
          await env.DB.prepare('UPDATE users SET plan=?, plan_expires_at=? WHERE id=?').bind(purchase.plan, expiryDate.getTime(), targetUserId).run()
          return expiryDate.getTime()
        }
        let clientIds: string[] = []
        if (purchase.agency_id) {
          try { const parsed: unknown = JSON.parse(purchase.client_user_ids ?? '[]'); if (Array.isArray(parsed)) clientIds = parsed.filter((value): value is string => typeof value === 'string') } catch {}
          for (const clientId of clientIds) await applyPlan(clientId)
        }
        const planExpiresAt = clientIds.length ? await env.DB.prepare('SELECT plan_expires_at FROM users WHERE id=?').bind(clientIds[0]).first<{ plan_expires_at: number | null }>().then(row => row?.plan_expires_at ?? now).catch(() => now) : await applyPlan(purchase.user_id)
        await env.DB.prepare("UPDATE purchase_requests SET status='approved', decided_at=? WHERE id=?").bind(now, id).run()
        await audit(env, user.id, 'purchase.approve', 'user', purchase.user_id, `${purchase.plan} ${months}mo${purchase.agency_id ? ` agency:${purchase.agency_id} clients:${clientIds.length}` : ''}${overrideReason ? ` override:${overrideReason}` : ''}`)
        return json({ ok: true, plan: purchase.plan, planExpiresAt, clientsApplied: clientIds.length })
      }
      await env.DB.prepare("UPDATE purchase_requests SET status='rejected', decided_at=? WHERE id=?").bind(now, id).run()
      if (purchase.slip_trans_ref_hash) await releaseSlip(env, purchase.slip_trans_ref_hash, purchase.id)
      await audit(env, user.id, 'purchase.reject', 'user', purchase.user_id, purchase.plan)
      return json({ ok: true })
    }
    if (path === '/api/owner/assign-plan' && method === 'POST') {
      if (!(await rateLimit(env, 'ownerplans', request, 60, 3600, user.id))) return fail('Too many requests', 429)
      const body = await bodyJson(request)
      const target = validateText(body.userId ?? body.discordId, 120)
      const plan = validatePlan(body.plan)
      const targetUser = await env.DB.prepare('SELECT id,role,discord_id,plan,plan_expires_at FROM users WHERE id=? OR discord_id=?').bind(target, target).first<{ id: string; role: string; discord_id: string | null; plan: string; plan_expires_at: number | null }>()
      if (!targetUser) return fail('User not found', 404)
      const now = Date.now()
      let expiresAt: number | null = null
      if (typeof body.expiresAt === 'number' && Number.isFinite(body.expiresAt) && body.expiresAt > 0) expiresAt = Math.round(body.expiresAt)
      else if (body.months !== undefined) {
        const months = Number(body.months)
        if (!Number.isInteger(months) || months < 1 || months > 120) return fail('Invalid period')
        const base = targetUser.plan_expires_at && targetUser.plan_expires_at > now && targetUser.plan === plan ? targetUser.plan_expires_at : now
        const expiryDate = new Date(base)
        expiryDate.setMonth(expiryDate.getMonth() + months)
        expiresAt = expiryDate.getTime()
      } else if (typeof body.hours === 'number' && Number.isFinite(body.hours) && body.hours > 0) expiresAt = now + Math.round(body.hours * 3600000)
      await env.DB.prepare('UPDATE users SET plan=?, plan_expires_at=? WHERE id=?').bind(plan, isOwner(targetUser as User, env) ? null : expiresAt, targetUser.id).run()
      await audit(env, user.id, 'plan.assign', 'user', targetUser.id, `${plan}${expiresAt ? ` until ${new Date(expiresAt).toISOString()}` : ' (lifetime)'}`)
      return json({ ok: true, plan, planExpiresAt: expiresAt })
    }
    if (path === '/api/owner/promos' && method === 'GET') {
      const rows = await env.DB.prepare('SELECT id, code, plan, duration_days, max_uses, used_count, active, expires_at, created_by, created_at FROM promo_codes ORDER BY created_at DESC LIMIT 100').all()
      return json({ promos: rows.results })
    }
    if (path === '/api/owner/promos' && method === 'POST') {
      if (!(await rateLimit(env, 'ownerpromos', request, 60, 3600, user.id))) return fail('Too many requests', 429)
      const body = await bodyJson(request)
      const rawCode = validateText(body.code, 40).toUpperCase().replace(/[^A-Z0-9_-]/g, '')
      if (rawCode.length < 3) return fail('Promo code must be at least 3 characters')
      const plan = validatePlan(body.plan)
      const durationDays = body.durationDays === undefined || body.durationDays === null || body.durationDays === '' ? 30 : Number(body.durationDays)
      if (!Number.isInteger(durationDays) || durationDays < 0 || durationDays > 3650) return fail('Invalid duration days')
      const maxUses = body.maxUses === undefined || body.maxUses === null || body.maxUses === '' ? 1 : Number(body.maxUses)
      if (!Number.isInteger(maxUses) || maxUses < 1 || maxUses > 100000) return fail('Invalid max uses')
      const expiresAt = typeof body.expiresAt === 'number' && Number.isFinite(body.expiresAt) && body.expiresAt > Date.now() ? Math.round(body.expiresAt) : null
      const existing = await env.DB.prepare('SELECT id FROM promo_codes WHERE code=?').bind(rawCode).first()
      if (existing) return fail('Promo code already exists', 409)
      const id = crypto.randomUUID()
      const now = Date.now()
      await env.DB.prepare('INSERT INTO promo_codes (id, code, plan, duration_days, max_uses, used_count, active, expires_at, created_by, created_at) VALUES (?, ?, ?, ?, ?, 0, 1, ?, ?, ?)').bind(id, rawCode, plan, durationDays, maxUses, expiresAt, user.id, now).run()
      await audit(env, user.id, 'promo.create', 'promo', id, `${rawCode}:${plan}:${maxUses}`)
      return json({ ok: true, promo: { id, code: rawCode, plan, duration_days: durationDays, max_uses: maxUses, used_count: 0, active: 1, expires_at: expiresAt, created_by: user.id, created_at: now } })
    }
    if (path.startsWith('/api/owner/promos/') && method === 'DELETE') {
      const id = validateText(path.slice('/api/owner/promos/'.length), 120)
      await env.DB.prepare('DELETE FROM promo_redemptions WHERE promo_id=?').bind(id).run()
      await env.DB.prepare('DELETE FROM promo_codes WHERE id=?').bind(id).run()
      await audit(env, user.id, 'promo.delete', 'promo', id, '')
      return json({ ok: true })
    }
    if (path === '/api/account/redeem-promo' && method === 'POST') {
      if (!(await rateLimit(env, 'redeempromo', request, 20, 3600, user.id))) return fail('Too many requests', 429)
      const body = await bodyJson(request)
      const code = validateText(body.code, 40).toUpperCase().replace(/[^A-Z0-9_-]/g, '')
      if (!code) return fail('Enter a promo code')
      const promo = await env.DB.prepare('SELECT id, code, plan, duration_days, max_uses, used_count, active, expires_at FROM promo_codes WHERE code=?').bind(code).first<{ id: string; code: string; plan: string; duration_days: number; max_uses: number; used_count: number; active: number; expires_at: number | null }>()
      if (!promo || !promo.active) return fail('Invalid or inactive promo code', 404)
      const now = Date.now()
      if (promo.expires_at && promo.expires_at <= now) return fail('Promo code has expired', 400)
      if (promo.used_count >= promo.max_uses) return fail('Promo code has reached its redemption limit', 400)
      const already = await env.DB.prepare('SELECT id FROM promo_redemptions WHERE promo_id=? AND user_id=?').bind(promo.id, user.id).first()
      if (already) return fail('You have already redeemed this promo code', 400)
      const expiresAt = promo.duration_days === 0 ? null : now + promo.duration_days * 86400000
      await env.DB.prepare('INSERT INTO promo_redemptions (id, promo_id, user_id, redeemed_at) VALUES (?, ?, ?, ?)').bind(crypto.randomUUID(), promo.id, user.id, now).run()
      await env.DB.prepare('UPDATE promo_codes SET used_count=used_count+1 WHERE id=?').bind(promo.id).run()
      await env.DB.prepare('UPDATE users SET plan=?, plan_expires_at=? WHERE id=?').bind(promo.plan, isOwner(user, env) ? null : expiresAt, user.id).run()
      await audit(env, user.id, 'promo.redeem', 'promo', promo.id, `${promo.code}:${promo.plan}`)
      return json({ ok: true, plan: promo.plan, planExpiresAt: isOwner(user, env) ? null : expiresAt, code: promo.code })
    }
    if (path === '/api/owner/generate-key' && method === 'POST') {
      if (!(await rateLimit(env, 'ownerapikeys', request, 30, 3600, user.id))) return fail('Too many requests', 429)
      const body = await bodyJson(request)
      const plan = validatePlan(body.plan)
      const hoursRaw = body.hours === undefined || body.hours === null || body.hours === 0 ? null : Number(body.hours)
      if (hoursRaw !== null && (!Number.isFinite(hoursRaw) || hoursRaw <= 0 || hoursRaw > 87600)) return fail('Invalid duration')
      const allowedScopes = ['workspace', 'owner', 'keys:read', 'keys:write']
      const scopesRaw = Array.isArray(body.scopes) ? body.scopes.filter((value): value is string => typeof value === 'string' && allowedScopes.includes(value)) : ['workspace']
      const scopes = [...new Set(scopesRaw.length ? scopesRaw : ['workspace'])]
      const targetId = typeof body.userId === 'string' ? body.userId.trim() : ''
      let target: { id: string } | null = null
      if (targetId) target = await env.DB.prepare('SELECT id FROM users WHERE id=? OR discord_id=?').bind(targetId.slice(0, 120), targetId.slice(0, 120)).first<{ id: string }>()
      if (!target && body.createServiceAccount === true) {
        const serviceId = uid()
        const serviceName = validateText(body.name ?? 'API service', 80)
        await env.DB.prepare('INSERT INTO users (id,name,email,password_hash,discord_id,role,plan,api_key,plan_expires_at,status,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)').bind(serviceId, serviceName, null, null, null, 'member', plan, secret('lc_service'), null, 'active', Date.now()).run()
        target = { id: serviceId }
        await audit(env, user.id, 'service_account.create', 'user', serviceId, serviceName)
      }
      if (!target) return fail('User not found', 404)
      const key = secret('lc_owner')
      const now = Date.now()
      const expiresAt = hoursRaw === null ? null : now + Math.round(hoursRaw * 3600000)
      const label = validateText(body.label ?? '', 120, true)
      const keyId = uid()
      await env.DB.prepare('INSERT INTO api_keys (id,user_id,key,plan,created_at,label,key_prefix,expires_at,revoked_at,scopes,created_by,last_used_at,use_count) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,0)').bind(keyId, target.id, await sha256hex(key), plan, now, label, key.slice(0, 12), expiresAt, null, scopes.join(','), user.id, null).run()
      await audit(env, user.id, 'api_key.generate', 'api_key', keyId, `${plan} ${key.slice(0, 12)}${expiresAt ? ` expires ${new Date(expiresAt).toISOString()}` : ''} scopes=${scopes.join(',')}`)
      return json({ key, keyId, plan, expiresAt, userId: target.id })
    }
    if (path === '/api/owner/api-keys' && method === 'GET') {
      try {
        const rows = await env.DB.prepare('SELECT k.id,k.user_id,k.key_prefix,k.label,k.plan,k.created_at,k.expires_at,k.revoked_at,k.scopes,k.created_by,k.last_used_at,k.last_used_ip,k.use_count,u.name AS user_name,u.email AS user_email FROM api_keys k LEFT JOIN users u ON u.id=k.user_id ORDER BY k.created_at DESC LIMIT 200').all()
        return json({ keys: rows.results })
      } catch { return json({ keys: [] }) }
    }
    if (path === '/api/owner/api-keys/revoke' && method === 'POST') {
      if (!(await rateLimit(env, 'ownerrevoke', request, 60, 3600, user.id))) return fail('Too many requests', 429)
      const body = await bodyJson(request)
      const id = validateText(body.id, 120)
      await env.DB.prepare('UPDATE api_keys SET revoked_at=? WHERE id=? AND revoked_at IS NULL').bind(Date.now(), id).run()
      await audit(env, user.id, 'api_key.revoke', 'api_key', id)
      return json({ ok: true })
    }
    if (path === '/api/owner/api-keys/extend' && method === 'POST') {
      const body = await bodyJson(request)
      const id = validateText(body.id, 120)
      const hours = Number(body.hours)
      if (!Number.isFinite(hours) || hours <= 0 || hours > 87600) return fail('Invalid duration')
      const row = await env.DB.prepare('SELECT expires_at,revoked_at FROM api_keys WHERE id=?').bind(id).first<{ expires_at: number | null; revoked_at: number | null }>()
      if (!row) return fail('API key not found', 404)
      if (typeof row.revoked_at === 'number') return fail('This API key has been revoked', 409)
      const now = Date.now()
      const expiresAt = Math.max(typeof row.expires_at === 'number' ? row.expires_at : now, now) + Math.round(hours * 3600000)
      await env.DB.prepare('UPDATE api_keys SET expires_at=? WHERE id=?').bind(expiresAt, id).run()
      await audit(env, user.id, 'api_key.extend', 'api_key', id, `${hours}h`)
      return json({ ok: true, expiresAt })
    }
    if (path === '/api/owner/users/suspend' && method === 'POST') {
      const body = await bodyJson(request)
      const targetId = validateText(body.userId, 120)
      if (targetId === user.id) return fail('You cannot suspend your own account', 400)
      const target = await env.DB.prepare('SELECT id,role,discord_id FROM users WHERE id=?').bind(targetId).first<{ id: string; role: string; discord_id: string | null }>()
      if (!target) return fail('User not found', 404)
      if (isSuperOwner && target.role === 'owner') return fail('Owner accounts cannot be suspended', 400)
      if (!isSuperOwner && target.role === 'owner') return fail('Owner access required', 403)
      const suspended = body.suspended === true
      await env.DB.prepare('UPDATE users SET status=? WHERE id=?').bind(suspended ? 'suspended' : 'active', targetId).run()
      if (suspended) await env.DB.prepare('DELETE FROM web_sessions WHERE user_id=?').bind(targetId).run().catch(() => {})
      await audit(env, user.id, suspended ? 'user.suspend' : 'user.unsuspend', 'user', targetId)
      return json({ ok: true, suspended })
    }
    if (path === '/api/owner/users/rotate-key' && method === 'POST') {
      if (!(await rateLimit(env, 'ownerrotate', request, 30, 3600, user.id))) return fail('Too many requests', 429)
      const body = await bodyJson(request)
      const targetId = validateText(body.userId, 120)
      const target = await env.DB.prepare('SELECT id FROM users WHERE id=?').bind(targetId).first<{ id: string }>()
      if (!target) return fail('User not found', 404)
      const rotated = secret('lc_key')
      await env.DB.prepare('UPDATE users SET api_key=? WHERE id=?').bind(rotated, targetId).run()
      await env.DB.prepare('UPDATE api_keys SET revoked_at=? WHERE user_id=? AND revoked_at IS NULL').bind(Date.now(), targetId).run().catch(() => {})
      await audit(env, user.id, 'user.rotate_key', 'user', targetId)
      return json({ ok: true, apiKey: rotated })
    }
    if (path === '/api/owner/admin-grants' && method === 'GET') {
      try {
        const rows = await env.DB.prepare('SELECT g.user_id,g.permissions,g.granted_by,g.expires_at,g.updated_at,u.name AS user_name,u.email AS user_email FROM admin_grants g LEFT JOIN users u ON u.id=g.user_id ORDER BY g.updated_at DESC LIMIT 100').all()
        return json({ grants: rows.results })
      } catch { return json({ grants: [] }) }
    }
    if (path === '/api/owner/admin-grants' && method === 'POST') {
      if (!isSuperOwner) return fail('Only the site owner can manage admin permissions', 403)
      const body = await bodyJson(request)
      const targetId = validateText(body.userId, 120)
      const target = await env.DB.prepare('SELECT id,role FROM users WHERE id=?').bind(targetId).first<{ id: string; role: string }>()
      if (!target) return fail('User not found', 404)
      if (target.role === 'owner') return fail('Owner accounts already have full access', 400)
      const permissions = Array.isArray(body.permissions) ? body.permissions.filter((value): value is string => typeof value === 'string' && (OWNER_PERMISSIONS as readonly string[]).includes(value)) : []
      const expiresAt = typeof body.expiresAt === 'number' && Number.isFinite(body.expiresAt) && body.expiresAt > 0 ? Math.round(body.expiresAt) : null
      await env.DB.prepare('INSERT INTO admin_grants (user_id,permissions,granted_by,expires_at,updated_at) VALUES (?,?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET permissions=excluded.permissions,granted_by=excluded.granted_by,expires_at=excluded.expires_at,updated_at=excluded.updated_at').bind(targetId, JSON.stringify([...new Set(permissions)]), user.id, expiresAt, Date.now()).run()
      await audit(env, user.id, 'admin_grant.set', 'user', targetId, permissions.join(','))
      return json({ ok: true, permissions })
    }
    if (path === '/api/owner/audit-log' && method === 'GET') {
      try {
        const rows = await env.DB.prepare('SELECT a.*,u.name AS actor_name FROM owner_audit_log a LEFT JOIN users u ON u.id=a.actor_id ORDER BY a.created_at DESC LIMIT 200').all()
        return json({ log: rows.results })
      } catch { return json({ log: [] }) }
    }
    if (path === '/api/owner/extend-key' && method === 'POST') {
      const body = await bodyJson(request)
      const value = validateText(body.key, 256)
      const hours = Number(body.hours)
      if (!Number.isFinite(hours) || hours <= 0 || hours > 87600) return fail('Invalid duration')
      const target = await env.DB.prepare('SELECT id,expires_at FROM keys WHERE value=?').bind(value).first<{ id: string; expires_at: number | null }>()
      if (!target) return fail('Key not found', 404)
      const expiresAt = Math.max(target.expires_at ?? Date.now(), Date.now()) + Math.round(hours * 3600000)
      await env.DB.prepare('UPDATE keys SET expires_at=? WHERE id=?').bind(expiresAt, target.id).run()
      await audit(env, user.id, 'license_key.extend', 'key', target.id, `${hours}h`)
      return json({ ok: true, expiresAt })
    }
    if (path === '/api/owner/messages' && method === 'GET') {
      const rows = await env.DB.prepare('SELECT * FROM messages WHERE owner_id=? ORDER BY created_at DESC LIMIT 200').bind(user.id).all()
      return json({ messages: rows.results })
    }
    if (path === '/api/owner/messages/read' && method === 'POST') {
      const id = validateText((await bodyJson(request)).id, 120)
      await env.DB.prepare('UPDATE messages SET read=1 WHERE id=? AND owner_id=?').bind(id, user.id).run()
      return json({ ok: true })
    }
    if (path === '/api/owner/link-discord' && method === 'POST') {
      const discordId = validateText((await bodyJson(request)).discordId, 120)
      await env.DB.prepare('UPDATE users SET discord_id=? WHERE id=?').bind(discordId, user.id).run()
      return json({ ok: true })
    }
    if (path === '/api/owner/create-user' && method === 'POST') {
      const body = await bodyJson(request)
      const name = validateText(body.name, 80)
      const email = body.email === undefined || body.email === null || body.email === '' ? null : validateText(body.email, 200).toLowerCase()
      const password = validateText(body.password, 200)
      if (password.length < 8) return fail('Password must be at least 8 characters')
      const role = body.role === 'owner' ? 'owner' : 'member'
      if (role === 'owner' && !isSuperOwner) return fail('Only the site owner can create owner accounts', 403)
      const plan = validatePlan(body.plan)
      if (email) {
        const existing = await env.DB.prepare('SELECT id FROM users WHERE email=?').bind(email).first()
        if (existing) return fail('Email already registered', 409)
      }
      const salt = secret('salt')
      const created: User = { id: uid(), name, email, discord_id: null, role, plan, api_key: secret(role === 'owner' ? 'lc_key' : 'lc_member') }
      await env.DB.prepare('INSERT INTO users (id,name,email,password_hash,discord_id,role,plan,api_key,created_at) VALUES (?,?,?,?,?,?,?,?,?)')
        .bind(created.id, name, email, `${salt}:${await hashPassword(password, salt)}`, null, role, plan, created.api_key, Date.now()).run()
      await audit(env, user.id, 'user.create', 'user', created.id, `${role} ${plan}`)
      return json({ user: created })
    }
    if (path === '/api/owner/update-user' && method === 'POST') {
      const body = await bodyJson(request)
      const targetId = validateText(body.userId, 120)
      const target = await env.DB.prepare('SELECT id,role FROM users WHERE id=?').bind(targetId).first<{ id: string; role: string }>()
      if (!target) return fail('User not found', 404)
      const name = body.name === undefined ? undefined : validateText(body.name, 80)
      const email = body.email === undefined ? undefined : (body.email === null || body.email === '' ? null : validateText(body.email, 200).toLowerCase())
      const role = body.role === undefined ? undefined : (body.role === 'owner' ? 'owner' : 'member')
      if (role === 'owner' && !isSuperOwner) return fail('Only the site owner can grant the owner role', 403)
      const plan = body.plan === undefined ? undefined : validatePlan(body.plan)
      const planExpiresAt = body.planExpiresAt === undefined ? undefined : (body.planExpiresAt === null ? null : (typeof body.planExpiresAt === 'number' && Number.isFinite(body.planExpiresAt) && body.planExpiresAt > 0 ? Math.round(body.planExpiresAt) : undefined))
      if (body.planExpiresAt !== undefined && planExpiresAt === undefined) return fail('Invalid plan expiry')
      if (target.id === user.id && role && role !== 'owner') return fail('You cannot remove your own owner role', 400)
      if (email) {
        const existing = await env.DB.prepare('SELECT id FROM users WHERE email=? AND id<>?').bind(email, target.id).first()
        if (existing) return fail('Email already in use', 409)
      }
      const sets: string[] = []
      const values: unknown[] = []
      if (name !== undefined) { sets.push('name=?'); values.push(name) }
      if (email !== undefined) { sets.push('email=?'); values.push(email) }
      if (role !== undefined) { sets.push('role=?'); values.push(role) }
      if (plan !== undefined) { sets.push('plan=?'); values.push(plan) }
      if (planExpiresAt !== undefined) { sets.push('plan_expires_at=?'); values.push(planExpiresAt) }
      if (!sets.length) return fail('Nothing to update')
      values.push(target.id)
      await env.DB.prepare(`UPDATE users SET ${sets.join(',')} WHERE id=?`).bind(...values).run()
      await audit(env, user.id, 'user.update', 'user', target.id, [...(role ? [`role=${role}`] : []), ...(plan ? [`plan=${plan}`] : []), ...(planExpiresAt !== undefined ? [`expires=${planExpiresAt ?? 'never'}`] : [])].join(' '))
      return json({ ok: true })
    }
    if (path === '/api/owner/reset-password' && method === 'POST') {
      if (!(await rateLimit(env, 'ownerpassword', request, 30, 3600, user.id))) return fail('Too many requests', 429)
      const body = await bodyJson(request)
      const targetId = validateText(body.userId, 120)
      const password = validateText(body.password, 200)
      if (password.length < 8) return fail('Password must be at least 8 characters')
      const target = await env.DB.prepare('SELECT id FROM users WHERE id=?').bind(targetId).first<{ id: string }>()
      if (!target) return fail('User not found', 404)
      const salt = secret('salt')
      await env.DB.prepare('UPDATE users SET password_hash=? WHERE id=?').bind(`${salt}:${await hashPassword(password, salt)}`, target.id).run()
      await env.DB.prepare('DELETE FROM web_sessions WHERE user_id=?').bind(target.id).run().catch(() => {})
      await audit(env, user.id, 'user.reset_password', 'user', target.id)
      return json({ ok: true })
    }
    if (path === '/api/owner/users/reset-2fa' && method === 'POST') {
      const targetId = validateText((await bodyJson(request)).userId, 120)
      const target = await env.DB.prepare('SELECT id FROM users WHERE id=?').bind(targetId).first<{ id: string }>()
      if (!target) return fail('User not found', 404)
      await env.DB.prepare("UPDATE users SET totp_secret='', totp_enabled=0 WHERE id=?").bind(target.id).run()
      await env.DB.prepare('DELETE FROM web_sessions WHERE user_id=?').bind(target.id).run().catch(() => {})
      await audit(env, user.id, '2fa.reset', 'user', target.id)
      return json({ ok: true })
    }
    if (path === '/api/owner/updates' && method === 'POST') {
      const body = await bodyJson(request)
      const title = validateText(body.title, 120)
      const textBody = validateText(body.body, 4000)
      const image = typeof body.image === 'string' ? body.image : ''
      if (image && (image.length > 1500000 || !/^data:image\/(png|jpeg|jpg|gif|webp|avif);base64,[A-Za-z0-9+/=]+$/.test(image))) return fail('Invalid attached image')
      let existing: Array<Record<string, unknown>> = []
      try { const raw = await env.KV.get('updates'); const parsed = raw ? JSON.parse(raw) : []; if (Array.isArray(parsed)) existing = parsed as Array<Record<string, unknown>> } catch {}
      const entry = { id: uid(), authorId: user.id, authorName: user.name, title, body: textBody, image, createdAt: Date.now() }
      await env.KV.put('updates', JSON.stringify([entry, ...existing].slice(0, 100)))
      return json({ ok: true, update: entry })
    }
    if (path === '/api/owner/updates/delete' && method === 'POST') {
      const id = validateText((await bodyJson(request)).id, 120)
      let existing: Array<Record<string, unknown>> = []
      try { const raw = await env.KV.get('updates'); const parsed = raw ? JSON.parse(raw) : []; if (Array.isArray(parsed)) existing = parsed as Array<Record<string, unknown>> } catch {}
      const next = existing.filter(entry => entry.id !== id)
      if (next.length === existing.length) return fail('Update not found', 404)
      await env.KV.put('updates', JSON.stringify(next))
      return json({ ok: true })
    }
    if (path === '/api/owner/delete-user' && method === 'POST') {
      if (!(await rateLimit(env, 'ownerdelete', request, 10, 3600, user.id))) return fail('Too many requests', 429)
      const body = await bodyJson(request)
      const targetId = validateText(body.userId, 120)
      if (targetId === user.id) return fail('You cannot delete your own account', 400)
      const target = await env.DB.prepare('SELECT id,role,discord_id FROM users WHERE id=?').bind(targetId).first<{ id: string; role: string; discord_id: string | null }>()
      if (!target) return fail('User not found', 404)
      if (isEnvOwner(env, target.discord_id)) return fail('Site owner accounts cannot be deleted', 400)
      if (!isSuperOwner && target.role === 'owner') return fail('Only the site owner can delete owner accounts', 403)
      const ownedProjects = '(SELECT id FROM projects WHERE owner_id=?)'
      const cleanup = async (sql: string) => { try { await env.DB.prepare(sql).bind(target.id).run() } catch {} }
      await cleanup('DELETE FROM api_keys WHERE user_id=?')
      await cleanup('DELETE FROM admin_grants WHERE user_id=?')
      await cleanup('DELETE FROM login_events WHERE user_id=?')
      await cleanup('DELETE FROM web_sessions WHERE user_id=?')
      await cleanup('DELETE FROM passkeys WHERE user_id=?')
      await cleanup(`DELETE FROM reward_session_steps WHERE session_id IN (SELECT id FROM reward_sessions WHERE project_id IN ${ownedProjects} OR owner_id=?)`)
      await cleanup(`DELETE FROM reward_sessions WHERE project_id IN ${ownedProjects} OR owner_id=?`)
      await cleanup(`DELETE FROM keys WHERE project_id IN ${ownedProjects}`)
      await cleanup(`DELETE FROM scripts WHERE project_id IN ${ownedProjects}`)
      await cleanup(`DELETE FROM project_keyuis WHERE project_id IN ${ownedProjects}`)
      await cleanup(`DELETE FROM key_check_events WHERE project_id IN ${ownedProjects}`)
      await cleanup(`DELETE FROM bug_reports WHERE owner_id=? OR project_id IN ${ownedProjects}`)
      await cleanup('DELETE FROM store_stock WHERE product_id IN (SELECT id FROM store_products WHERE store_id IN (SELECT id FROM stores WHERE owner_id=?))')
      await cleanup('DELETE FROM store_orders WHERE store_id IN (SELECT id FROM stores WHERE owner_id=?)')
      await cleanup('DELETE FROM store_products WHERE store_id IN (SELECT id FROM stores WHERE owner_id=?)')
      await cleanup('DELETE FROM stores WHERE owner_id=?')
      await cleanup('DELETE FROM project_members WHERE user_id=?')
      await cleanup(`DELETE FROM project_members WHERE project_id IN ${ownedProjects}`)
      await cleanup('DELETE FROM messages WHERE owner_id=?')
      await cleanup('DELETE FROM purchase_requests WHERE user_id=?')
      await cleanup('DELETE FROM projects WHERE owner_id=?')
      await env.DB.prepare('DELETE FROM users WHERE id=?').bind(target.id).run()
      await audit(env, user.id, 'user.delete', 'user', target.id)
      return json({ ok: true })
    }
    if (path === '/api/owner/users/reset-workspace' && method === 'POST') {
      const targetId = validateText((await bodyJson(request)).userId, 120)
      const target = await env.DB.prepare('SELECT id FROM users WHERE id=?').bind(targetId).first<{ id: string }>()
      if (!target) return fail('User not found', 404)
      const ownedProjects = '(SELECT id FROM projects WHERE owner_id=?)'
      const cleanup = async (sql: string) => { try { await env.DB.prepare(sql).bind(target.id).run() } catch {} }
      await cleanup(`DELETE FROM reward_session_steps WHERE session_id IN (SELECT id FROM reward_sessions WHERE project_id IN ${ownedProjects})`)
      await cleanup(`DELETE FROM reward_sessions WHERE project_id IN ${ownedProjects}`)
      await cleanup(`DELETE FROM keys WHERE project_id IN ${ownedProjects}`)
      await cleanup(`DELETE FROM scripts WHERE project_id IN ${ownedProjects}`)
      await cleanup(`DELETE FROM project_keyuis WHERE project_id IN ${ownedProjects}`)
      await cleanup(`DELETE FROM key_check_events WHERE project_id IN ${ownedProjects}`)
      await cleanup(`DELETE FROM bug_reports WHERE project_id IN ${ownedProjects}`)
      await cleanup(`DELETE FROM project_members WHERE project_id IN ${ownedProjects}`)
      await cleanup('DELETE FROM projects WHERE owner_id=?')
      await audit(env, user.id, 'user.reset_workspace', 'user', target.id)
      return json({ ok: true })
    }
    if (path === '/api/owner/reset-all-hwids' && method === 'POST') {
      await env.DB.prepare('UPDATE keys SET hwid=NULL, last_reset_at=NULL').run()
      await audit(env, user.id, 'hwid.reset_all', 'workspace', 'all')
      return json({ ok: true })
    }
    if (path === '/api/owner/usage' && method === 'GET') {
      const period = usagePeriod()
      const rows = await env.DB.prepare('SELECT u.id, u.name, u.plan, u.plan_expires_at, u.role, u.discord_id, COALESCE(o.used,0) AS used FROM users u LEFT JOIN obfuscation_usage o ON o.user_id=u.id AND o.period=? ORDER BY used DESC, u.name').bind(period).all<UsageSubject & { used: number }>()
      return json({ period, users: rows.results.map(row => { const limit = usageLimit(row, env); return { ...row, limit: limit < 0 ? null : limit } }) })
    }
    if (path === '/api/owner/users/reset-usage' && method === 'POST') {
      const userId = validateText((await bodyJson(request)).userId, 120)
      const period = usagePeriod()
      await env.DB.prepare('UPDATE obfuscation_usage SET used=0, updated_at=? WHERE user_id=? AND period=?').bind(Date.now(), userId, period).run()
      await audit(env, user.id, 'usage.reset', 'user', userId, period)
      return json({ ok: true })
    }
    if (path === '/api/owner/reset-all-usage' && method === 'POST') {
      const period = usagePeriod()
      await env.DB.prepare('UPDATE obfuscation_usage SET used=0, updated_at=? WHERE period=?').bind(Date.now(), period).run()
      await audit(env, user.id, 'usage.reset_all', 'workspace', 'all', period)
      return json({ ok: true })
    }
    if (path === '/api/owner/sharing-flags' && method === 'GET') {
      const rows = await env.DB.prepare("SELECT k.id, k.project_id, k.value, k.status, k.hwid, k.sharing_score, k.flag_reason, k.flagged_at, k.origin_order_id, p.name AS project_name FROM keys k JOIN projects p ON p.id=k.project_id WHERE k.flagged_at IS NOT NULL ORDER BY k.flagged_at DESC LIMIT 200").all<{ id: string; project_id: string; value: string; status: string; hwid: string | null; sharing_score: number; flag_reason: string; flagged_at: number; origin_order_id: string; project_name: string }>()
      const mask = (raw: string) => raw.length <= 8 ? '••••' : `${raw.slice(0, 4)}…${raw.slice(-4)}`
      return json({ flags: rows.results.map(row => ({ id: row.id, projectId: row.project_id, projectName: row.project_name, masked: mask(row.value), status: row.status, hwidMasked: row.hwid ? mask(row.hwid) : null, sharingScore: row.sharing_score, flagReason: row.flag_reason, flaggedAt: row.flagged_at, originOrderId: row.origin_order_id || '' })) })
    }
    if (path === '/api/owner/sharing-flags/action' && method === 'POST') {
      const body = await bodyJson(request)
      const keyId = validateText(body.keyId, 120)
      const action = body.action === 'ban' ? 'ban' : body.action === 'reset' ? 'reset' : body.action === 'clear' ? 'clear' : ''
      if (!action) return fail('Invalid action')
      const key = await env.DB.prepare('SELECT id, project_id FROM keys WHERE id=?').bind(keyId).first<{ id: string; project_id: string }>()
      if (!key) return fail('Key not found', 404)
      if (action === 'ban') await env.DB.prepare("UPDATE keys SET status='banned' WHERE id=?").bind(key.id).run()
      else if (action === 'reset') await env.DB.prepare("UPDATE keys SET hwid=NULL, last_reset_at=NULL, sharing_score=0, flagged_at=NULL, flag_reason='' WHERE id=?").bind(key.id).run()
      else await env.DB.prepare("UPDATE keys SET sharing_score=0, flagged_at=NULL, flag_reason='' WHERE id=?").bind(key.id).run()
      if (action !== 'clear') await env.DB.prepare('UPDATE key_sessions SET ended_at=? WHERE key_id=? AND ended_at IS NULL').bind(Date.now(), key.id).run().catch(() => {})
      await audit(env, user.id, `sharing.${action}`, 'key', key.id)
      return json({ ok: true })
    }
    if (path === '/api/owner/bans' && method === 'GET') {
      const rows = await env.DB.prepare('SELECT * FROM bans ORDER BY created_at DESC LIMIT 500').all()
      return json({ bans: rows.results })
    }
    if (path === '/api/owner/bans' && method === 'POST') {
      const body = await bodyJson(request)
      const kind = body.kind === 'ip' || body.kind === 'hwid' || body.kind === 'discord' ? body.kind : ''
      const value = validateText(body.value, 200).trim()
      if (!kind || !value) return fail('Invalid ban entry')
      const reason = validateText(body.reason ?? '', 500, true)
      await env.DB.prepare('INSERT INTO bans (id,kind,value,reason,created_by,created_at) VALUES (?,?,?,?,?,?) ON CONFLICT(kind,value) DO UPDATE SET reason=excluded.reason').bind(uid(), kind, value, reason, user.id, Date.now()).run()
      await audit(env, user.id, 'security.ban_add', 'ban', value, `${kind} ${reason}`)
      return json({ ok: true })
    }
    if (path.startsWith('/api/owner/bans/') && method === 'POST') {
      const id = validateText(path.slice('/api/owner/bans/'.length), 120)
      await env.DB.prepare('DELETE FROM bans WHERE id=?').bind(id).run()
      await audit(env, user.id, 'security.ban_remove', 'ban', id)
      return json({ ok: true })
    }
    if (path === '/api/owner/flags' && method === 'GET') {
      const rows = await env.DB.prepare('SELECT * FROM feature_flags ORDER BY key ASC').all()
      return json({ flags: rows.results })
    }
    if (path === '/api/owner/flags' && method === 'POST') {
      const body = await bodyJson(request)
      const key = validateText(body.key, 80)
      if (!/^[a-z0-9_-]+$/i.test(key)) return fail('Invalid flag key')
      const enabled = body.enabled === true ? 1 : 0
      await env.DB.prepare('INSERT INTO feature_flags (key,enabled,updated_by,updated_at) VALUES (?,?,?,?) ON CONFLICT(key) DO UPDATE SET enabled=excluded.enabled, updated_by=excluded.updated_by, updated_at=excluded.updated_at').bind(key, enabled, user.id, Date.now()).run()
      await audit(env, user.id, 'flags.set', 'flag', key, enabled ? 'on' : 'off')
      return json({ ok: true })
    }
    if (path === '/api/owner/maintenance' && method === 'POST') {
      if (!isSuperOwner) return fail('Only the site owner can toggle maintenance mode', 403)
      const body = await bodyJson(request)
      const message = validateText(body.message ?? '', 300, true)
      const enabled = body.enabled === true
      await env.DB.prepare('INSERT INTO feature_flags (key,enabled,updated_by,updated_at) VALUES (?,?,?,?) ON CONFLICT(key) DO UPDATE SET enabled=excluded.enabled, updated_by=excluded.updated_by, updated_at=excluded.updated_at').bind('maintenance', enabled ? 1 : 0, user.id, Date.now()).run()
      await env.KV.put('maintenance_message', message).catch(() => {})
      await audit(env, user.id, 'maintenance.set', 'system', 'maintenance', enabled ? message : 'off')
      return json({ ok: true })
    }
    if (path === '/api/owner/plan-prices' && method === 'GET') {
      const raw = await env.KV.get('plan_prices').catch(() => null)
      let prices: Record<string, unknown> = {}
      try { const parsed = raw ? JSON.parse(raw) : {}; if (parsed && typeof parsed === 'object') prices = parsed } catch {}
      return json({ prices, limits: PLAN_LIMITS })
    }
    if (path === '/api/owner/plan-prices' && method === 'POST') {
      const body = await bodyJson(request)
      const plan = validateText(body.plan, 40)
      if (!(plan in PLAN_LIMITS)) return fail('Unknown plan')
      const price = Number(body.monthly)
      if (!Number.isFinite(price) || price < 0 || price > 100000) return fail('Invalid price')
      const raw = await env.KV.get('plan_prices').catch(() => null)
      let prices: Record<string, number> = {}
      try { const parsed = raw ? JSON.parse(raw) : {}; if (parsed && typeof parsed === 'object') prices = parsed } catch {}
      const before = prices[plan]
      prices[plan] = Math.round(price * 100) / 100
      await env.KV.put('plan_prices', JSON.stringify(prices))
      await audit(env, user.id, 'plans.price_set', 'plan', plan, `${before ?? 'default'} -> ${prices[plan]}`)
      return json({ ok: true, prices })
    }
    if (path === '/api/owner/users/revoke-sessions' && method === 'POST') {
      const targetId = validateText((await bodyJson(request)).userId, 120)
      const deleted = await env.DB.prepare('DELETE FROM web_sessions WHERE user_id=?').bind(targetId).run() as { meta?: { changes?: number } }
      await audit(env, user.id, 'sessions.revoke_all', 'user', targetId, `${deleted?.meta?.changes ?? 0} sessions`)
      return json({ ok: true, revoked: deleted?.meta?.changes ?? 0 })
    }
    if (path === '/api/owner/unlink-discord' && method === 'POST') {
      if (!isSuperOwner) return fail('Only the site owner can force-unlink Discord', 403)
      const body = await bodyJson(request)
      const targetId = validateText(body.userId, 120)
      const reason = validateText(body.reason ?? '', 500, true)
      if (!reason) return fail('A reason is required')
      await env.DB.prepare('UPDATE users SET discord_id=NULL WHERE id=?').bind(targetId).run()
      await audit(env, user.id, 'discord.force_unlink', 'user', targetId, reason)
      return json({ ok: true })
    }
    if (path === '/api/owner/audit-export' && method === 'GET') {
      const rows = await env.DB.prepare('SELECT * FROM owner_audit_log ORDER BY created_at DESC LIMIT 1000').all()
      return json({ log: rows.results })
    }
    return fail('Unknown owner route', 404)
  }

  return fail('Not found', 404)
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (!env.SIGNING_SECRET || env.SIGNING_SECRET.length < 16 || env.SIGNING_SECRET.includes('REPLACE_WITH')) return text('Server misconfigured', 500)
    if (!env.INTEGRATION_ENCRYPTION_KEY || env.INTEGRATION_ENCRYPTION_KEY.length < 16 || env.INTEGRATION_ENCRYPTION_KEY.includes('REPLACE_WITH')) return text('Server misconfigured', 500)
    const path = new URL(request.url).pathname.replace(/\/$/, '') || '/'
    if (request.method === 'OPTIONS') {
      const response = text('', 204)
      securityHeaders(response.headers, request, env)
      response.headers.set('access-control-allow-headers', 'authorization,content-type,x-verify-token,x-lc-request')
      response.headers.set('access-control-allow-methods', 'GET,POST,OPTIONS')
      if (allowedOrigin(request, env)) response.headers.set('access-control-allow-origin', allowedOrigin(request, env))
      return response
    }
    const publicPublicPaths = ['/api/key/check', '/api/key/verify', '/api/key/heartbeat', '/api/key/checkpoints', '/api/key/status', '/api/key/freeze', '/api/key/unfreeze', '/api/key/config', '/api/script/report', '/api/reward/steps', '/api/reward/complete', '/api/reward/hwid', '/api/reward/open', '/api/getkey/choose', '/api/request', '/api/lootlabs/postback', '/api/linkvertise/callback', '/api/billing/webhook']
    const isStorePath = path === '/api/store' || path.startsWith('/api/store/')
    try {
      const response = (path.startsWith('/keyui/') || path === '/keyui-template' || path.startsWith('/keyui-icon/') || path.startsWith('/lib/') || path.startsWith('/key/') || path.startsWith('/hub/') || path.startsWith('/api/hub/') || path.startsWith('/l/') || path.startsWith('/p/') || path.startsWith('/reward/') || path.startsWith('/get/') || path.startsWith('/getkey') || path.startsWith('/go/') || isStorePath || publicPublicPaths.includes(path))
        ? await handlePublic(request, env, path)
        : await handleApi(request, env, path)
      return await secure(response, request, env)
    } catch (error) {
      const message = error instanceof Error ? error.message : ''
      if (message.startsWith('Invalid ')) return secure(fail(message, 400), request, env)
      console.error('unhandled:', error)
      return secure(json({ error: 'Internal server error' }, 500), request, env)
    }
  },
}
