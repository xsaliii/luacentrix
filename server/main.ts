import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { mkdirSync, readFileSync, existsSync, unlinkSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, resolve, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import Database from 'better-sqlite3'
import worker, { runMaintenanceSweeps } from '../worker/src/index'

export class FsTicketFiles {
  private readonly root: string
  constructor(root: string) {
    this.root = resolve(root)
    mkdirSync(this.root, { recursive: true })
  }
  private pathFor(key: string): string {
    const safe = key.split('/').map(part => part.replace(/[^A-Za-z0-9._-]/g, '')).filter(Boolean).join('/')
    return join(this.root, safe)
  }
  async put(key: string, bytes: Uint8Array): Promise<void> {
    const target = this.pathFor(key)
    mkdirSync(dirname(target), { recursive: true })
    const temp = `${target}.tmp-${process.pid}-${Date.now()}`
    writeFileSync(temp, bytes)
    renameSync(temp, target)
  }
  async get(key: string): Promise<Uint8Array | null> {
    const target = this.pathFor(key)
    if (!existsSync(target)) return null
    return new Uint8Array(readFileSync(target))
  }
  async delete(key: string): Promise<void> {
    const target = this.pathFor(key)
    if (existsSync(target)) unlinkSync(target)
  }
}

type WorkerEnv = Parameters<typeof worker.fetch>[1]
type BindValue = string | number | null
type RunResult = { success: true; meta: { changes: number; last_row_id: number } }

interface SqliteStatement {
  get: (...params: BindValue[]) => unknown
  all: (...params: BindValue[]) => unknown[]
  run: (...params: BindValue[]) => { changes: number; lastInsertRowid: number | bigint }
}

export class PayloadTooLargeError extends Error {
  constructor() {
    super('Payload Too Large')
    this.name = 'PayloadTooLargeError'
  }
}

function normalizeBindValue(value: unknown): BindValue {
  if (value === undefined || value === null) return null
  if (typeof value === 'boolean') return value ? 1 : 0
  if (typeof value === 'string' || typeof value === 'number') return value
  throw new Error('Unsupported bind value')
}

export class SqlitePrepared {
  constructor(
    private readonly statement: SqliteStatement,
    private readonly params: BindValue[] = [],
  ) {}

  bind(...values: unknown[]): SqlitePrepared {
    return new SqlitePrepared(this.statement, values.map(normalizeBindValue))
  }

  async first<T>(): Promise<T | null> {
    return (this.statement.get(...this.params) ?? null) as T | null
  }

  async all<T>(): Promise<{ results: T[] }> {
    return { results: this.statement.all(...this.params) as T[] }
  }

  executeRun(): RunResult {
    const info = this.statement.run(...this.params)
    return {
      success: true,
      meta: {
        changes: Number(info.changes),
        last_row_id: Number(info.lastInsertRowid),
      },
    }
  }

  async run(): Promise<RunResult> {
    return this.executeRun()
  }
}

export class SqliteD1 {
  private readonly cache = new Map<string, SqliteStatement>()

  constructor(private readonly database: Database.Database) {}

  prepare(sql: string): SqlitePrepared {
    let statement = this.cache.get(sql)
    if (!statement) {
      statement = this.database.prepare(sql) as unknown as SqliteStatement
      this.cache.set(sql, statement)
    }
    return new SqlitePrepared(statement)
  }

  async batch(statements: SqlitePrepared[]): Promise<RunResult[]> {
    const runAll = this.database.transaction((items: SqlitePrepared[]) => items.map(item => item.executeRun()))
    return runAll(statements)
  }
}

export class SqliteKv {
  constructor(private readonly database: Database.Database) {}

  async get(key: string): Promise<string | null> {
    const row = this.database.prepare('SELECT value, expires_at FROM kv WHERE key = ?').get(key) as { value: string; expires_at: number | null } | undefined
    if (!row) return null
    if (row.expires_at !== null && row.expires_at <= Date.now()) {
      this.database.prepare('DELETE FROM kv WHERE key = ?').run(key)
      return null
    }
    return row.value
  }

  async put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void> {
    const expiresAt = options?.expirationTtl ? Date.now() + options.expirationTtl * 1000 : null
    this.database.prepare('INSERT INTO kv (key, value, expires_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, expires_at = excluded.expires_at').run(key, value, expiresAt)
  }
}

interface RateCounter {
  count: number
  resetAt: number
}

interface RateCheckInput {
  key?: unknown
  limit?: unknown
  windowSeconds?: unknown
}

export class InMemoryRateLimiterInstance {
  private readonly store = new Map<string, RateCounter>()

  async fetch(input: string | URL | Request, init?: RequestInit): Promise<Response> {
    let body: unknown = null
    if (typeof input === 'string' || input instanceof URL) {
      if (init?.body !== undefined && init.body !== null) {
        body = await new Request(input.toString(), init).json().catch(() => null)
      }
    } else {
      body = await input.clone().json().catch(() => null)
    }
    const parsed = body && typeof body === 'object' ? body as { key?: unknown; limit?: unknown; windowSeconds?: unknown; checks?: unknown } : null
    const rawChecks: RateCheckInput[] = Array.isArray(parsed?.checks) && parsed.checks.length > 0
      ? (parsed.checks as RateCheckInput[]).slice(0, 10)
      : [{ key: parsed?.key, limit: parsed?.limit, windowSeconds: parsed?.windowSeconds }]
    const checks = rawChecks.map(check => ({
      key: typeof check?.key === 'string' && check.key ? check.key.slice(0, 200) : 'unknown',
      limit: typeof check?.limit === 'number' && check.limit > 0 ? Math.floor(check.limit) : 1,
      windowSeconds: typeof check?.windowSeconds === 'number' && check.windowSeconds > 0 ? Math.floor(check.windowSeconds) : 60,
    }))
    const now = Date.now()
    const results: boolean[] = []
    for (const check of checks) {
      const stored = this.store.get(check.key)
      if (!stored || stored.resetAt <= now) {
        this.store.set(check.key, { count: 1, resetAt: now + check.windowSeconds * 1000 })
        results.push(true)
        continue
      }
      if (stored.count >= check.limit) {
        results.push(false)
        break
      }
      this.store.set(check.key, { count: stored.count + 1, resetAt: stored.resetAt })
      results.push(true)
    }
    if (Array.isArray(parsed?.checks) && parsed.checks.length > 0) return Response.json({ results })
    return Response.json({ allowed: results[0] ?? false })
  }

  sweep(): void {
    const now = Date.now()
    for (const [key, value] of this.store) {
      if (value.resetAt <= now) this.store.delete(key)
    }
  }
}

export class InMemoryRateLimiterNamespace {
  private readonly instances = new Map<string, InMemoryRateLimiterInstance>()
  private readonly timer: ReturnType<typeof setInterval>

  constructor() {
    this.timer = setInterval(() => {
      for (const instance of this.instances.values()) instance.sweep()
    }, 60000)
    this.timer.unref()
  }

  idFromName(name: string): string {
    return name
  }

  get(id: string): InMemoryRateLimiterInstance {
    let instance = this.instances.get(id)
    if (!instance) {
      instance = new InMemoryRateLimiterInstance()
      this.instances.set(id, instance)
    }
    return instance
  }

  close(): void {
    clearInterval(this.timer)
  }
}

export interface BackendRuntime {
  env: WorkerEnv
  database: Database.Database
  rateLimiter: InMemoryRateLimiterNamespace
  port: number
  close: () => void
}

export function createBackendRuntime(sourceEnv: NodeJS.ProcessEnv = process.env): BackendRuntime {
  const databasePath = sourceEnv.DATABASE_PATH
  if (!databasePath) throw new Error('DATABASE_PATH is required')
  const portText = sourceEnv.PORT ?? '3000'
  const port = Number(portText)
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT is invalid')
  for (const name of ['SIGNING_SECRET', 'INTEGRATION_ENCRYPTION_KEY'] as const) {
    const value = sourceEnv[name]
    if (!value || value.length < 16 || value.includes('REPLACE_WITH')) throw new Error(`${name} is missing or invalid`)
  }
  const resolvedPath = resolve(databasePath)
  if (databasePath !== ':memory:') mkdirSync(dirname(resolvedPath), { recursive: true })
  const database = new Database(databasePath)
  database.pragma('journal_mode = WAL')
  database.pragma('synchronous = NORMAL')
  database.pragma('busy_timeout = 5000')
  database.pragma('cache_size = -16000')
  database.pragma('temp_store = MEMORY')
  database.pragma('wal_autocheckpoint = 1000')
  database.exec('CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT NOT NULL, expires_at INTEGER)')
  database.prepare('DELETE FROM kv WHERE expires_at IS NOT NULL AND expires_at <= ?').run(Date.now())
  const columnMigrations: Record<string, Record<string, string>> = {
    users: { avatar_hash: 'TEXT', plan_expires_at: 'INTEGER', status: "TEXT NOT NULL DEFAULT 'active'", totp_secret: "TEXT NOT NULL DEFAULT ''", totp_enabled: 'INTEGER NOT NULL DEFAULT 0', billing_customer_id: "TEXT NOT NULL DEFAULT ''" },
    projects: { key_system_enabled: 'INTEGER NOT NULL DEFAULT 1', key_prefix: "TEXT NOT NULL DEFAULT 'lc'", max_sessions: 'INTEGER NOT NULL DEFAULT 1', entitlements: "TEXT NOT NULL DEFAULT '[]'", remote_config: "TEXT NOT NULL DEFAULT '{}'", remote_config_version: 'INTEGER NOT NULL DEFAULT 1', key_ui_enabled: 'INTEGER NOT NULL DEFAULT 1', key_ui_title: "TEXT NOT NULL DEFAULT ''", key_ui_desc: "TEXT NOT NULL DEFAULT ''", key_ui_placeholder: "TEXT NOT NULL DEFAULT ''", key_ui_get_button: "TEXT NOT NULL DEFAULT ''", key_ui_redeem_button: "TEXT NOT NULL DEFAULT ''", key_ui_icon: "TEXT NOT NULL DEFAULT ''", key_ui_icon_updated_at: 'INTEGER' },
    scripts: { rollout_percent: 'INTEGER NOT NULL DEFAULT 100', active_version_id: "TEXT NOT NULL DEFAULT ''" },
    keys: { tier: "TEXT NOT NULL DEFAULT 'free'", frozen_until: 'INTEGER', frozen_at: 'INTEGER', is_test: 'INTEGER NOT NULL DEFAULT 0', origin_order_id: "TEXT NOT NULL DEFAULT ''", sharing_score: 'INTEGER NOT NULL DEFAULT 0', flagged_at: 'INTEGER', flag_reason: "TEXT NOT NULL DEFAULT ''" },
    api_keys: { key_prefix: "TEXT NOT NULL DEFAULT ''", expires_at: 'INTEGER', revoked_at: 'INTEGER', scopes: "TEXT NOT NULL DEFAULT 'workspace'", created_by: "TEXT NOT NULL DEFAULT ''", last_used_at: 'INTEGER', last_used_ip: "TEXT NOT NULL DEFAULT ''", use_count: 'INTEGER NOT NULL DEFAULT 0' },
    key_check_events: { reason: "TEXT NOT NULL DEFAULT ''", hwid: "TEXT NOT NULL DEFAULT ''", ip: "TEXT NOT NULL DEFAULT ''" },
    reward_session_steps: { opened_at: 'INTEGER' },
    reward_sessions: { completed_at: 'INTEGER', key_value: "TEXT NOT NULL DEFAULT ''", hwid: "TEXT NOT NULL DEFAULT ''" },
    purchase_requests: { slip_status: "TEXT NOT NULL DEFAULT 'none'", slip_trans_ref_hash: "TEXT NOT NULL DEFAULT ''", slip_amount_minor: 'INTEGER NOT NULL DEFAULT 0', slip_at: 'INTEGER NOT NULL DEFAULT 0', slip_verified_at: 'INTEGER', agency_id: "TEXT NOT NULL DEFAULT ''", client_user_ids: "TEXT NOT NULL DEFAULT '[]'" },
    store_stock: { code_hash: "TEXT NOT NULL DEFAULT ''", disabled: "INTEGER NOT NULL DEFAULT 0" },
    store_products: { low_stock_threshold: 'INTEGER NOT NULL DEFAULT 5', drop_start_at: 'INTEGER', drop_end_at: 'INTEGER' },
    store_orders: { discount_minor: "INTEGER NOT NULL DEFAULT 0", refund_reason: "TEXT NOT NULL DEFAULT ''" },
  }
  for (const [table, columns] of Object.entries(columnMigrations)) {
    const exists = database.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?").get(table)
    if (!exists) continue
    const present = new Set((database.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map(row => row.name))
    for (const [column, definition] of Object.entries(columns)) {
      if (!present.has(column)) database.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`)
    }
  }
  database.exec(`
    CREATE TABLE IF NOT EXISTS web_sessions (id TEXT PRIMARY KEY, token_hash TEXT NOT NULL UNIQUE, user_id TEXT NOT NULL, ip TEXT NOT NULL DEFAULT '', user_agent TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, last_seen_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS free_claims (id TEXT PRIMARY KEY, product_id TEXT NOT NULL, claim_key TEXT NOT NULL, order_id TEXT NOT NULL, created_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS support_tickets (id TEXT PRIMARY KEY, requester_id TEXT NOT NULL, store_id TEXT, order_id TEXT, category TEXT NOT NULL DEFAULT 'other', subject TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open', priority TEXT NOT NULL DEFAULT 'normal', assignee_id TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, last_message_at INTEGER NOT NULL, resolved_at INTEGER, purge_due_at INTEGER, closed_at INTEGER);
    CREATE TABLE IF NOT EXISTS support_messages (id TEXT PRIMARY KEY, ticket_id TEXT NOT NULL, author_id TEXT NOT NULL, author_role TEXT NOT NULL DEFAULT 'user', kind TEXT NOT NULL DEFAULT 'message', body TEXT NOT NULL DEFAULT '', attachment_count INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS support_attachments (id TEXT PRIMARY KEY, ticket_id TEXT, message_id TEXT, uploader_id TEXT NOT NULL, storage_key TEXT NOT NULL DEFAULT '', original_name TEXT NOT NULL DEFAULT '', mime TEXT NOT NULL DEFAULT '', size INTEGER NOT NULL DEFAULT 0, kind TEXT NOT NULL DEFAULT 'file', status TEXT NOT NULL DEFAULT 'pending', created_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS ticket_reads (ticket_id TEXT NOT NULL, user_id TEXT NOT NULL, last_read_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, PRIMARY KEY (ticket_id, user_id));
    CREATE TABLE IF NOT EXISTS bans (id TEXT PRIMARY KEY, kind TEXT NOT NULL, value TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '', created_by TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL, UNIQUE (kind, value));
    CREATE TABLE IF NOT EXISTS feature_flags (key TEXT PRIMARY KEY, enabled INTEGER NOT NULL DEFAULT 0, updated_by TEXT NOT NULL DEFAULT '', updated_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS obfuscation_usage (user_id TEXT NOT NULL, period TEXT NOT NULL, used INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL, PRIMARY KEY (user_id, period));
    CREATE TABLE IF NOT EXISTS passkeys (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, credential_id TEXT NOT NULL UNIQUE, cose_key TEXT NOT NULL, alg INTEGER NOT NULL DEFAULT -7, counter INTEGER NOT NULL DEFAULT 0, transports TEXT NOT NULL DEFAULT '', name TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL, last_used_at INTEGER);
    CREATE TABLE IF NOT EXISTS coupons (id TEXT PRIMARY KEY, store_id TEXT NOT NULL, code TEXT NOT NULL, percent_off INTEGER NOT NULL DEFAULT 0, fixed_off_minor INTEGER NOT NULL DEFAULT 0, min_spend_minor INTEGER NOT NULL DEFAULT 0, max_uses INTEGER NOT NULL DEFAULT 0, used_count INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1, expires_at INTEGER, created_at INTEGER NOT NULL, UNIQUE (store_id, code));
    CREATE TABLE IF NOT EXISTS coupon_redemptions (id TEXT PRIMARY KEY, coupon_id TEXT NOT NULL, order_id TEXT NOT NULL UNIQUE, discount_minor INTEGER NOT NULL, created_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS promo_codes (id TEXT PRIMARY KEY, code TEXT NOT NULL UNIQUE, plan TEXT NOT NULL, duration_days INTEGER NOT NULL DEFAULT 30, max_uses INTEGER NOT NULL DEFAULT 1, used_count INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1, expires_at INTEGER, created_by TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS promo_redemptions (id TEXT PRIMARY KEY, promo_id TEXT NOT NULL, user_id TEXT NOT NULL, redeemed_at INTEGER NOT NULL, UNIQUE (promo_id, user_id));
    CREATE INDEX IF NOT EXISTS idx_support_tickets_requester ON support_tickets(requester_id, last_message_at DESC);
    CREATE INDEX IF NOT EXISTS idx_support_messages_ticket ON support_messages(ticket_id, created_at);
  `)
  const db = new SqliteD1(database)
  const kv = new SqliteKv(database)
  const rateLimiter = new InMemoryRateLimiterNamespace()
  const ticketUploadDir = sourceEnv.TICKET_UPLOAD_DIR || join(dirname(resolvedPath), 'ticket-files')
  const ticketFiles = new FsTicketFiles(ticketUploadDir)
  const env = {
    DB: db,
    KV: kv,
    RATE_LIMITER: rateLimiter,
    SIGNING_SECRET: sourceEnv.SIGNING_SECRET,
    INTEGRATION_ENCRYPTION_KEY: sourceEnv.INTEGRATION_ENCRYPTION_KEY,
    OWNER_DISCORD_ID: sourceEnv.OWNER_DISCORD_ID,
    ALLOWED_ORIGIN: sourceEnv.ALLOWED_ORIGIN,
    REQUIRE_VERIFY: sourceEnv.REQUIRE_VERIFY,
    DISCORD_CLIENT_ID: sourceEnv.DISCORD_CLIENT_ID,
    DISCORD_CLIENT_SECRET: sourceEnv.DISCORD_CLIENT_SECRET,
    DISCORD_REDIRECT_URI: sourceEnv.DISCORD_REDIRECT_URI,
    SLIPOK_API_KEY: sourceEnv.SLIPOK_API_KEY,
    PLATFORM_BANK_INFO: sourceEnv.PLATFORM_BANK_INFO,
    TICKET_FILES: ticketFiles,
  } as unknown as WorkerEnv
  let closed = false
  return {
    env,
    database,
    rateLimiter,
    port,
    close: () => {
      if (closed) return
      closed = true
      rateLimiter.close()
      database.close()
    },
  }
}

async function readRequestBody(request: IncomingMessage): Promise<Uint8Array> {
  const chunks: Buffer[] = []
  let total = 0
  for await (const chunk of request as AsyncIterable<Buffer>) {
    total += chunk.length
    if (total > 16 * 1024 * 1024) throw new PayloadTooLargeError()
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

function firstHeaderValue(value: string | string[] | undefined): string {
  if (Array.isArray(value)) return value[0] ?? ''
  return value ?? ''
}

function clientIp(request: IncomingMessage): string {
  const connecting = firstHeaderValue(request.headers['cf-connecting-ip']).trim()
  if (connecting) return connecting.split(',')[0].trim()
  const forwarded = firstHeaderValue(request.headers['x-forwarded-for']).trim()
  if (forwarded) return forwarded.split(',')[0].trim()
  const remote = request.socket.remoteAddress ?? 'unknown'
  return remote.startsWith('::ffff:') ? remote.slice(7) : remote
}

function buildRequest(request: IncomingMessage, body: Uint8Array | undefined, signal: AbortSignal): Request {
  const host = firstHeaderValue(request.headers.host) || '127.0.0.1'
  const forwardedProto = firstHeaderValue(request.headers['x-forwarded-proto']).split(',')[0].trim().toLowerCase()
  const scheme = forwardedProto === 'http' || forwardedProto === 'https'
    ? forwardedProto
    : host.startsWith('127.0.0.1') || host.startsWith('localhost') ? 'http' : 'https'
  const headers = new Headers()
  for (const [name, value] of Object.entries(request.headers)) {
    const lower = name.toLowerCase()
    if (lower === 'host' || lower === 'content-length' || lower === 'connection' || lower === 'cf-connecting-ip') continue
    if (value === undefined) continue
    headers.set(name, Array.isArray(value) ? value.join(', ') : value)
  }
  headers.set('cf-connecting-ip', clientIp(request))
  const init: RequestInit = {
    method: request.method ?? 'GET',
    headers,
    signal,
  }
  if (body !== undefined) init.body = body
  return new Request(`${scheme}://${host}${request.url ?? '/'}`, init)
}

async function writeResponse(response: Response, res: ServerResponse): Promise<void> {
  res.statusCode = response.status
  if (response.statusText) res.statusMessage = response.statusText
  response.headers.forEach((value, key) => {
    if (key.toLowerCase() !== 'content-length') res.setHeader(key, value)
  })
  if (!response.body) {
    res.end()
    return
  }
  const reader = response.body.getReader()
  let cancelled = false
  res.once('close', () => {
    cancelled = true
    void reader.cancel().catch(() => undefined)
  })
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done || cancelled) break
      if (value && value.length > 0 && !res.write(value)) {
        await new Promise<void>(resolvePromise => {
          const onDone = () => {
            res.off('drain', onDone)
            res.off('close', onDone)
            resolvePromise()
          }
          res.once('drain', onDone)
          res.once('close', onDone)
        })
        if (cancelled) break
      }
    }
  } finally {
    reader.releaseLock()
  }
  if (!res.writableEnded) res.end()
}

export function createBackendServer(runtime: BackendRuntime): Server {
  return createServer(async (req, res) => {
    const controller = new AbortController()
    res.on('close', () => controller.abort())
    try {
      const method = (req.method ?? 'GET').toUpperCase()
      const body = method === 'GET' || method === 'HEAD' ? undefined : await readRequestBody(req)
      const request = buildRequest(req, body, controller.signal)
      const response = await worker.fetch(request, runtime.env)
      await writeResponse(response, res)
    } catch (error) {
      if (error instanceof PayloadTooLargeError) {
        if (!res.headersSent) res.writeHead(413, { 'content-type': 'text/plain; charset=utf-8' })
        if (!res.writableEnded) res.end('Payload Too Large')
        return
      }
      console.error(error)
      if (!res.headersSent) res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' })
      if (!res.writableEnded) res.end('Internal Server Error')
    }
  })
}

export async function main(): Promise<void> {
  const runtime = createBackendRuntime()
  const server = createBackendServer(runtime)
  await new Promise<void>((resolvePromise, reject) => {
    server.once('error', reject)
    server.listen(runtime.port, '127.0.0.1', () => resolvePromise())
  })
  console.log(`luacentrix listening on 127.0.0.1:${runtime.port}`)
  const sweepNow = () => { runMaintenanceSweeps(runtime.env).catch(error => console.error('maintenance sweep failed', error)) }
  sweepNow()
  const sweepTimer = setInterval(sweepNow, 60000)
  sweepTimer.unref()
  let shuttingDown = false
  const shutdown = () => {
    if (shuttingDown) return
    shuttingDown = true
    clearInterval(sweepTimer)
    server.close(() => {
      runtime.close()
      process.exit(0)
    })
    setTimeout(() => {
      runtime.close()
      process.exit(0)
    }, 10000).unref()
  }
  process.on('SIGTERM', shutdown)
  process.on('SIGINT', shutdown)
}

const entry = process.argv[1] ? pathToFileURL(resolve(process.argv[1])).href : ''
if (entry && import.meta.url === entry) {
  main().catch(error => {
    console.error(error)
    process.exit(1)
  })
}
