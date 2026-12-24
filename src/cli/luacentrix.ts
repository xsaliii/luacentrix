import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { verifyBuildManifest, type BuildManifest } from '../lib/build-integrity.js'

export type CliConfig = { apiKey?: string; baseUrl?: string }
export type CliContext = {
  fetch: typeof fetch
  env: Record<string, string | undefined>
  loadConfig: () => Promise<CliConfig>
  saveConfig: (config: CliConfig) => Promise<void>
  out: (line: string) => void
  err: (line: string) => void
}

const DEFAULT_BASE = 'https://getcentrix.online'
export const HELP = `LuaCentrix CLI

  login <api-key> [--base=<url>]     Save a workspace key for later commands
  logout                            Remove the saved key
  whoami                            Show the signed-in account
  usage                             Obfuscation usage for this period
  key-check <key> <scriptId> [--hwid=…] [--place-id=…]
                                    Check a license key against a script
  lookup <licenseKey>               Find a key, its project and store order
  test-key <projectId> [--amount=1] [--hours=24]
                                    Create test keys for a project
  verify <artifact> <manifest> [source]
                                    Verify a build manifest

  --api-key=<key>                   Override the saved key
  --base=<url>                      Override the API base URL

Environment: LUACENTRIX_API_KEY, LUACENTRIX_API_BASE`

export function parseArgs(argv: string[]): { command: string; positional: string[]; flags: Record<string, string> } {
  const positional: string[] = []
  const flags: Record<string, string> = {}
  for (const arg of argv) {
    if (arg.startsWith('--')) {
      const body = arg.slice(2)
      const equals = body.indexOf('=')
      if (equals < 0) flags[body] = 'true'
      else flags[body.slice(0, equals)] = body.slice(equals + 1)
    } else positional.push(arg)
  }
  return { command: positional.shift() ?? 'help', positional, flags }
}

export function resolveConnection(config: CliConfig, env: Record<string, string | undefined>, flags: Record<string, string>): { baseUrl: string; apiKey: string } {
  const baseUrl = (flags.base ?? env.LUACENTRIX_API_BASE ?? config.baseUrl ?? DEFAULT_BASE).replace(/\/+$/, '')
  const apiKey = flags['api-key'] ?? env.LUACENTRIX_API_KEY ?? config.apiKey ?? ''
  return { baseUrl, apiKey }
}

function configPath(): string {
  return join(homedir(), '.luacentrix', 'config.json')
}

async function requestJson(ctx: CliContext, url: string, apiKey: string, init: RequestInit = {}): Promise<{ status: number; data: unknown }> {
  const headers: Record<string, string> = { ...(init.headers as Record<string, string> | undefined) }
  if (apiKey) headers.authorization = `Bearer ${apiKey}`
  if (init.body) headers['content-type'] = 'application/json'
  if (init.method && init.method !== 'GET') headers['x-lc-request'] = '1'
  const response = await ctx.fetch(url, { ...init, headers })
  const raw = await response.text()
  let data: unknown = raw
  try { data = JSON.parse(raw) } catch {}
  return { status: response.status, data }
}

function describe(data: unknown): string {
  return typeof data === 'string' ? data : JSON.stringify(data, null, 2)
}

export async function runCli(argv: string[], overrides: Partial<CliContext> = {}): Promise<number> {
  const ctx: CliContext = {
    fetch: globalThis.fetch,
    env: process.env,
    loadConfig: async () => {
      try { return JSON.parse(await readFile(configPath(), 'utf8')) as CliConfig } catch { return {} }
    },
    saveConfig: async config => {
      await mkdir(dirname(configPath()), { recursive: true })
      await writeFile(configPath(), JSON.stringify(config, null, 2), { mode: 0o600 })
    },
    out: line => process.stdout.write(`${line}\n`),
    err: line => process.stderr.write(`${line}\n`),
    ...overrides,
  }
  const { command, positional, flags } = parseArgs(argv)
  const config = await ctx.loadConfig()
  const { baseUrl, apiKey } = resolveConnection(config, ctx.env, flags)
  const requireKey = (): boolean => {
    if (apiKey) return true
    ctx.err('No API key. Pass --api-key, set LUACENTRIX_API_KEY, or run: login <key>')
    return false
  }
  try {
    if (command === 'help' || command === '--help') { ctx.out(HELP); return 0 }
    if (command === 'login') {
      const key = positional[0]
      if (!key) { ctx.err('Usage: login <api-key> [--base=<url>]'); return 2 }
      await ctx.saveConfig({ ...config, apiKey: key, ...(flags.base ? { baseUrl: flags.base } : {}) })
      ctx.out('API key saved.')
      return 0
    }
    if (command === 'logout') {
      await ctx.saveConfig({ baseUrl: config.baseUrl })
      ctx.out('API key removed.')
      return 0
    }
    if (command === 'whoami') {
      if (!requireKey()) return 2
      const result = await requestJson(ctx, `${baseUrl}/api/me`, apiKey)
      if (result.status !== 200) { ctx.err(describe(result.data)); return 1 }
      const user = (result.data as { user: { name: string; plan: string; role: string } }).user
      ctx.out(`${user.name} · ${user.plan} · ${user.role}`)
      return 0
    }
    if (command === 'usage') {
      if (!requireKey()) return 2
      const result = await requestJson(ctx, `${baseUrl}/api/usage`, apiKey)
      if (result.status !== 200) { ctx.err(describe(result.data)); return 1 }
      const usage = result.data as { period: string; used: number; limit: number | null; remaining: number | null; unlimited: boolean }
      ctx.out(usage.unlimited ? `${usage.period}: unlimited` : `${usage.period}: ${usage.used}/${usage.limit} used (${usage.remaining} left)`)
      return 0
    }
    if (command === 'key-check') {
      const [key, scriptId] = positional
      if (!key || !scriptId) { ctx.err('Usage: key-check <key> <scriptId> [--hwid=…] [--place-id=…]'); return 2 }
      const params = new URLSearchParams({ key, scriptid: scriptId })
      if (flags.hwid) params.set('hwid', flags.hwid)
      if (flags['place-id']) params.set('placeid', flags['place-id'])
      const result = await requestJson(ctx, `${baseUrl}/api/key/check?${params.toString()}`, '')
      if (result.status !== 200) { ctx.err(describe(result.data)); return 1 }
      const check = result.data as { status: string; reason?: string; auth_expire?: number }
      ctx.out(`${check.status}${check.reason ? ` · ${check.reason}` : ''}${check.auth_expire ? ` · expires ${new Date(check.auth_expire).toISOString()}` : ''}`)
      return 0
    }
    if (command === 'lookup') {
      if (!requireKey()) return 2
      const license = positional[0]
      if (!license) { ctx.err('Usage: lookup <licenseKey>'); return 2 }
      const result = await requestJson(ctx, `${baseUrl}/api/key/lookup`, apiKey, { method: 'POST', body: JSON.stringify({ key: license }) })
      if (result.status !== 200) { ctx.err(describe(result.data)); return 1 }
      const found = (result.data as { key: { masked: string; projectName: string; status: string; hwidBound: boolean; hwidMasked: string | null; firstUsedAt: number | null; lastUsedAt: number | null; originOrderId: string; expiresAt: number | null } }).key
      ctx.out(`key      ${found.masked}`)
      ctx.out(`project  ${found.projectName}`)
      ctx.out(`status   ${found.status}`)
      ctx.out(`redeemed ${found.firstUsedAt || found.hwidBound ? 'yes' : 'no'}`)
      ctx.out(`device   ${found.hwidMasked ?? 'unbound'}`)
      ctx.out(`first    ${found.firstUsedAt ? new Date(found.firstUsedAt).toISOString() : 'never'}`)
      ctx.out(`last     ${found.lastUsedAt ? new Date(found.lastUsedAt).toISOString() : 'never'}`)
      ctx.out(`order    ${found.originOrderId || 'none'}`)
      ctx.out(`expires  ${found.expiresAt ? new Date(found.expiresAt).toISOString() : 'never'}`)
      return 0
    }
    if (command === 'test-key') {
      if (!requireKey()) return 2
      const projectId = positional[0]
      if (!projectId) { ctx.err('Usage: test-key <projectId> [--amount=1] [--hours=24]'); return 2 }
      const amount = Number(flags.amount ?? 1)
      const hours = flags.hours ? Number(flags.hours) : null
      const result = await requestJson(ctx, `${baseUrl}/api/key/test-generate`, apiKey, { method: 'POST', body: JSON.stringify({ projectId, amount, hours }) })
      if (result.status !== 200) { ctx.err(describe(result.data)); return 1 }
      const created = result.data as { keys: string[]; expiresAt: number | null }
      for (const key of created.keys) ctx.out(key)
      if (created.expiresAt) ctx.err(`expires ${new Date(created.expiresAt).toISOString()}`)
      return 0
    }
    if (command === 'verify') {
      const [artifactPath, manifestPath, sourcePath] = positional
      if (!artifactPath || !manifestPath) { ctx.err('Usage: verify <artifact> <manifest.json> [source]'); return 2 }
      const artifact = await readFile(artifactPath)
      const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as BuildManifest
      const source = sourcePath ? await readFile(sourcePath) : undefined
      const result = await verifyBuildManifest(manifest, artifact, source)
      if (!result.ok) { for (const error of result.errors) ctx.err(error); return 1 }
      ctx.out(`verified ${artifactPath}`)
      ctx.out(`artifact sha256 ${manifest.outputArtifactHash}`)
      if (sourcePath) ctx.out(`source sha256 ${manifest.inputSourceHash}`)
      return 0
    }
    ctx.err(`Unknown command: ${command}`)
    ctx.out(HELP)
    return 2
  } catch (cause) {
    ctx.err(cause instanceof Error ? cause.message : String(cause))
    return 1
  }
}

const entry = process.argv[1] ? pathToFileURL(process.argv[1]).href : ''
if (entry && import.meta.url === entry) {
  runCli(process.argv.slice(2)).then(code => process.exit(code)).catch(error => { console.error(error); process.exit(1) })
}
