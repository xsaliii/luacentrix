import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { LuauState } from 'luau-web'

const artifact = process.argv[2]
const native = process.argv[3]
if (!artifact || !native) {
  console.error('usage: compat <artifact.lua> <native.lua>')
  process.exit(2)
}
const artifactSource = readFileSync(artifact, 'utf8')
const nativeSource = readFileSync(native, 'utf8')

const luauOnly = /\/\/|\+=|-=|\*=|%=/.test(artifactSource)

type Env = 'full' | 'luau-stripped' | 'lua51' | 'executor' | 'empty-g'

const EXECUTOR_GLOBALS = ['hookfunction', 'hookmetamethod', 'hookfunc', 'newcclosure', 'getnamecallmethod', 'setnamecallmethod', 'getrawmetatable', 'setreadonly', 'checkcaller', 'islclosure', 'isexecutorclosure']

function prelude(env: Env, payloadSource: string): string {
  if (env === 'full' || env === 'executor' || env === 'empty-g') return ''
  const uses = (name: string): boolean => payloadSource.includes(name)
  const lines: string[] = []
  if (!uses('bit32.')) lines.push('bit32=nil')
  if (!uses('getgenv')) lines.push('getgenv=nil')
  if (!uses('getfenv')) lines.push('getfenv=nil')
  if (!uses('loadstring')) lines.push('loadstring=nil')
  const skip: string[] = []
  if (!uses('table.create')) skip.push('create')
  if (!uses('table.pack')) skip.push('pack')
  if (env === 'lua51' && !uses('table.unpack')) skip.push('unpack')
  if (skip.length === 0) return lines.join(';') + '\n'
  if (skip.includes('unpack')) lines.push('_u=table.unpack')
  const cond = skip.map(k => `k~="${k}"`).join(' and ')
  lines.push(`do local _t={} for k,v in pairs(table) do if ${cond} then _t[k]=v end end table=_t end`)
  if (skip.includes('unpack')) {
    lines.push('unpack=_u')
    lines.push('bit=bit or {bxor=function(a,b)local r=0;local p=1;for _i=0,31 do local x=a%2;local y=b%2;if x~=y then r=r+p end;a=(a-x)/2;b=(b-y)/2;p=p*2 end;return r end}')
  }
  return lines.join(';') + '\n'
}

async function capture(source: string, env: Env): Promise<{ stdout: string; error: string }> {
  const lines: string[] = []
  const state = await LuauState.createAsync()
  state.env.set('print', (...args: unknown[]) => {
    lines.push(args.map(a => (typeof a === 'string' ? a : String(a))).join('\t'))
  }, true)
  if (env === 'executor') for (const name of EXECUTOR_GLOBALS) state.env.set(name, () => {}, true)
  if (env === 'empty-g') state.env.set('_G', {}, true)
  let error = ''
  try {
    const fn = state.loadstring(prelude(env, source) + source, 'compat', true)
    await fn()
  } catch (cause) {
    error = cause instanceof Error ? cause.message : String(cause)
  }
  state.destroy()
  return { stdout: lines.join('\n'), error }
}

const expected = await capture(nativeSource, 'full')
if (expected.error) {
  console.error(`native failed: ${expected.error}`)
  process.exit(1)
}

let failed = false
for (const env of ['full', 'luau-stripped', 'lua51', 'executor', 'empty-g'] as Env[]) {
  if (env === 'lua51' && luauOnly) {
    console.log(`${env.padEnd(14)} SKIP (Luau-only syntax)`)
    continue
  }
  const result = await capture(artifactSource, env)
  const equal = result.stdout === expected.stdout && result.error === ''
  console.log(`${env.padEnd(14)} ${equal ? 'PASS' : 'FAIL'}${result.error ? ` error=${result.error}` : ''}`)
  if (!equal) failed = true
}
let luaBin: string | null = null
for (const name of ['lua5.1', 'lua', 'luajit']) {
  const probe = spawnSync(name, ['-v'], { encoding: 'utf8' })
  if (!probe.error) { luaBin = name; break }
}
if (luaBin && !luauOnly) {
  const dir = mkdtempSync(join(tmpdir(), 'lc-compat-'))
  const file = join(dir, 'artifact.lua')
  writeFileSync(file, prelude('lua51', artifactSource) + artifactSource)
  const res = spawnSync(luaBin, [file], { encoding: 'utf8' })
  const equal = res.status === 0 && (res.stdout ?? '').trim() === expected.stdout.trim()
  console.log(`${'lua51-runtime'.padEnd(14)} ${equal ? 'PASS' : 'FAIL'}`)
  if (!equal) failed = true
} else {
  console.log(`${'lua51-runtime'.padEnd(14)} SKIP (${luauOnly ? 'Luau-only syntax' : 'no lua interpreter'})`)
}
process.exit(failed ? 1 : 0)
