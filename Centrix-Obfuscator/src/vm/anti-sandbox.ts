export type SandboxPolicy = 'off' | 'standard' | 'strict'

export interface AntiSandboxContext {
  policy: SandboxPolicy
  seed: number
  hookNames?: string[]
  signatures?: string[]
  canaryA?: string
  canaryB?: string
  canaryC?: string
  canaryValueA?: number
  canaryValueB?: number
  canaryValueC?: string
  builtinCheckSet?: string[]
  loadStringCheck?: boolean
  hookMaskBytes?: number[]
  pcall: string
  type: string
  bxor: string
  band: string
  sub: string
  byte: string
  floor: string
  concat: string
  genv: string
  trap: string
}

function srng(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6D2B79F5) >>> 0
    let t = Math.imul(s ^ (s >>> 15), 1 | s)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 0x100000000
  }
}

function rn(seed: number, prefix: string): string {
  const alphabet = 'abcdefghijklmnopqrstuvwxyz'
  const n = seed >>> 0
  let out = prefix
  let v = n
  for (let i = 0; i < 5; i++) {
    out += alphabet[v % 26]
    v = Math.floor(v / 26) + 7
  }
  return out
}

function encodeName(name: string, key: number): number[] {
  const out: number[] = []
  for (let i = 0; i < name.length; i++) out.push((name.charCodeAt(i) ^ ((key + i * 37) & 0xFF)) & 0xFF)
  return out
}

function decoder(ctx: AntiSandboxContext, name: string, varName: string): string {
  const key = (ctx.seed + name.length * 31) & 0xFF
  const bytes = encodeName(name, key)
  const parts = bytes.map((b, i) => `string.char(${ctx.bxor}(${b},${((key + i * 37) & 0xFF)}))`).join(',')
  return `local ${varName}=${parts ? (bytes.length === 1 ? parts : `table.concat({${parts}})`) : '""'}`
}

const STANDARD_HOOKS = ['hookfunction', 'hookfunc', 'hookmetamethod', 'newcclosure', 'islclosure', 'isexecutorclosure', 'checkclosure', 'isourclosure', 'replacecosure', 'replaceclosure', 'setreadonly', 'setrawmetatable', 'getnamecallmethod', 'getrawmetatable']
const STRICT_MARKERS = ['syn', 'identifyexecutor', 'Drawing', 'crypt', 'base64', 'http', 'request', 'fluxus', 'is_sirhurt_closure', 'waxgetcustomasset', 'getsynasset', 'getthreadidentity', 'setthreadidentity', 'getgenv', 'getrenv', 'getsenv', 'KRNL_SAFE_CALL', 'isluau', 'delta', 'electron']
const TRACE_SIGNATURES = ['unluac', 'deobfuscator', 'disassembler', 'tracer', 'hookfunction', 'deobf', 'luac', 'luadec', 'bytecode', 'dumpstring']

export function antiSandboxLoadChecks(ctx: AntiSandboxContext): string[] {
  const lines: string[] = []
  if (ctx.policy === 'off') return lines
  const r = srng(ctx.seed ^ 0xA53)
  const pick = (a: string[]) => a[Math.floor(r() * a.length)]!

  const byteVar = rn(ctx.seed, 'b')
  const floorVar = rn(ctx.seed + 1, 'f')
  const subVar = rn(ctx.seed + 2, 's')
  const typeVar = rn(ctx.seed + 3, 't')
  lines.push(`local ${byteVar}=string.byte;local ${floorVar}=math.floor;local ${subVar}=string.sub;local ${typeVar}=${ctx.type}`)
  const ca = ctx.canaryA ?? 'AZ'
  const cb = ctx.canaryB ?? 1.75
  const cc = ctx.canaryC ?? 'aAZb'
  const va = ctx.canaryValueA ?? 65
  const vb = ctx.canaryValueB ?? 1
  const vc = ctx.canaryValueC ?? 'AZ'
  lines.push(`if ${byteVar}(${JSON.stringify(ca)},1)~=${va} or ${floorVar}(${cb})~=${vb} or ${subVar}(${JSON.stringify(cc)},2,3)~=${JSON.stringify(vc)} then ${ctx.trap}() end`)

  const pcallVar = ctx.pcall
  lines.push(`do local _ok,_r=${pcallVar}(function() local gf=getfenv; if ${typeVar}(gf)~="function" then return 1 end; local okE,env=${pcallVar}(gf,0); if not okE or ${typeVar}(env)~="table" or rawget(env,"__index")~=nil then return 1 end; local okM,mt=${pcallVar}(function() return getmetatable(env) end); if okM and ${typeVar}(mt)=="table" and (${typeVar}(mt.__index)=="function" or ${typeVar}(mt.__newindex)=="function") then return 1 end; local gm=getmetatable; if ${typeVar}(gm)=="function" then local okS,ms=${pcallVar}(gm,""); if not okS or ${typeVar}(ms)~="table" or ms.__index~=string then return 1 end end; return 0 end); if not _ok or _r==1 then ${ctx.trap}() end end`)
  const mandatory = ['hookfunction', 'replaceclosure']
  const baseHooks = ctx.hookNames ?? STANDARD_HOOKS
  const hooks = [...new Set([...mandatory, ...baseHooks])]
  const hookVars: string[] = []
  for (let i = 0; i < hooks.length; i++) {
    const name = hooks[i]!
    const v = rn(ctx.seed + 10 + i, 'h')
    lines.push(decoder(ctx, name, v))
    hookVars.push(v)
  }
  if (hookVars.length > 0) {
    const cond = hookVars.map(v => `${typeVar}(${ctx.genv}[${v}])=="function"`).join(' or ')
    lines.push(`do local _ok,_f=${pcallVar}(function() return ${cond} end);if _ok and _f then ${ctx.trap}() end end`)
  }

  if (ctx.policy === 'strict') {
    for (let i = 0; i < STRICT_MARKERS.length; i++) {
      const name = STRICT_MARKERS[i]!
      const v = rn(ctx.seed + 100 + i, 'm')
      lines.push(decoder(ctx, name, v))
      lines.push(`do local _ok,_f=${pcallVar}(function() return ${ctx.genv}[${v}] end);if _ok and _f~=nil then ${ctx.trap}() end end`)
    }
    const wsVar = rn(ctx.seed + 900, 'w')
    lines.push(decoder(ctx, 'workspace', wsVar))
    lines.push(`do local _ok,_g=${pcallVar}(function() return ${ctx.genv}["game"] end);if not _ok or _g==nil then ${ctx.trap}() end end`)
    lines.push(`do local _ok,_w=${pcallVar}(function() return ${ctx.genv}[${wsVar}] end);if not _ok or _w==nil then ${ctx.trap}() end end`)
  }
  return lines
}

export function antiSandboxBuiltinChecks(ctx: AntiSandboxContext): string[] {
  const lines: string[] = []
  if (ctx.policy === 'off') return lines
  const base = ctx.builtinCheckSet ?? []
  const names = (ctx.loadStringCheck === false || base.includes('loadstring')) ? base : ['loadstring', ...base]
  for (let i = 0; i < names.length; i++) {
    const name = names[i]!
    if (name === 'loadstring' && ctx.loadStringCheck === false) continue
    const parts = name.split('.')
    const expr = parts.length === 1 ? name : `${parts[0]}[${JSON.stringify(parts.slice(1).join('.'))}]`
    const captured = rn(ctx.seed + 400 + i, 'u')
    lines.push(`local ${captured};do local _ok,_v=${ctx.pcall}(function() return ${expr} end);if _ok and ${ctx.type}(_v)=="function" then ${captured}=_v end end`)
    if (name === 'loadstring') {
      lines.push(`if ${captured}~=nil then local _ok,_f=${ctx.pcall}(${captured},"return 0");if not _ok or ${ctx.type}(_f)~="function" then ${ctx.trap}() end end`)
    }
  }
  return lines
}

export function antiSandboxPeriodicChecks(ctx: AntiSandboxContext): string[] {
  const lines: string[] = []
  if (ctx.policy === 'off') return lines
  const masks = ctx.hookMaskBytes ?? [99, 108, 114, 67, 76, 82]
  lines.push(`do local _ok,_gh=${ctx.pcall}(function() return debug.gethook end);if _ok and ${ctx.type}(_gh)=="function" then local _m=_gh();if ${ctx.type}(_m)=="string" then local _c=string.byte(_m,1);if ${masks.map(value => `_c==${value}`).join(' or ')} then ${ctx.trap}() end end end end`)
  const hooks = ctx.hookNames ?? STANDARD_HOOKS
  for (let i = 0; i < hooks.length; i += 2) {
    const name = hooks[i]!
    const v = rn(ctx.seed + 200 + i, 'p')
    lines.push(decoder(ctx, name, v))
    lines.push(`do local _ok,_f=${ctx.pcall}(function() return ${ctx.genv}[${v}] end);if _ok and ${ctx.type}(_f)=="function" then ${ctx.trap}() end end`)
  }
  return lines
}

export function antiSandboxTraceback(ctx: AntiSandboxContext): string {
  if (ctx.policy === 'off') return ''
  const parts: string[] = []
  const signatures = ctx.signatures ?? TRACE_SIGNATURES
  for (let i = 0; i < signatures.length; i++) {
    const name = signatures[i]!
    const v = rn(ctx.seed + 300 + i, 'g')
    parts.push(decoder(ctx, name, v) + `;if string.find(_tb,${v},1,true) then ${ctx.trap}() end`)
  }
  return `do local _ok,_tb=${ctx.pcall}(function() return debug.traceback() end);if _ok and ${ctx.type}(_tb)=="string" then ${parts.join(';')} end end`
}