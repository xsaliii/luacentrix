import type { Chunk } from '../ast/types.js'
import { printChunkOneLine } from '../obfuscator/Printer.js'
import { obfuscate } from '../obfuscator/Obfuscator.js'
import { encodeStrings } from '../obfuscator/StringEncoder.js'
import { scrambleControlFlow } from '../obfuscator/ControlFlowScrambler.js'
import { encryptAndEncode } from './lzma.js'
import { generateBootstrap } from './bootstrap-template.js'
import { antiSandboxLoadChecks, antiSandboxBuiltinChecks, type AntiSandboxContext } from './anti-sandbox.js'
import { encodeNumbersInSource } from '../obfuscator/NumberEncoder.js'
import { flattenControlFlow } from '../obfuscator/ControlFlowFlatten.js'
import { lex } from '../lexer/Lexer.js'
import { parseWithErrors } from '../parser/Parser.js'
import { deriveParams, type BuildParams } from './params.js'
import { packStatements } from '../obfuscator/StatementPacking.js'
import { injectDeadCode } from '../obfuscator/DeadCode.js'

export interface NativeLayerOptions {
  seed: number
  passes?: number
  verifier?: string
  cff?: boolean
  params?: BuildParams
  timings?: Record<string, number>
  transformOrder?: string[]
  skipBootstrap?: boolean
  deadCodeRate?: number
  skipNumberEncoding?: boolean
}

function decoys(p: BuildParams): string {
  const count = Math.max(2, p.decoyCount)
  const names = Array.from({ length: count }, (_, index) => `${p.cffStateVarPrefix}${index.toString(36)}`)
  const bodies = names.map((name, index) => {
    const a = p.opaquePool[index % p.opaquePool.length]!
    const b = p.opaquePool[(index + 1) % p.opaquePool.length]!
    return index % 2 === 0
      ? `local function ${name}(a,b) if a>b then return a elseif a==b then return ${a} else return b end end`
      : `local function ${name}(x) if x>0 then return x*${b} else return -x end end`
  })
  const order = [...names]
  const next = seeded(p.dispatcherSeed ^ p.cffOpaqueSeed)
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1))
    const value = order[i]!
    order[i] = order[j]!
    order[j] = value
  }
  const src = `${bodies.join(' ')} return ${order[0]},${order[1]}`
  const tokens = lex(src)
  if (tokens.errors.length) return ''
  const parsed = parseWithErrors(tokens.tokens)
  if (parsed.errors.length) return ''
  const flattened = flattenControlFlow(parsed.ast, { seed: p.cffOpaqueSeed, functionsOnly: true, statePrefix: p.cffStateVarPrefix })
  return `(function() ${printChunkOneLine(flattened)} end)()`
}

function luaBytes(text: string): string {
  const bytes = Array.from(new TextEncoder().encode(text), b => String.fromCharCode(b)).join('')
  let out = '"'
  for (let i = 0; i < bytes.length; i++) {
    const c = bytes.charCodeAt(i)
    if (c === 34) out += '\\"'
    else if (c === 92) out += '\\\\'
    else if (c === 10) out += '\\n'
    else if (c === 13) out += '\\r'
    else if (c < 32 || c > 126) out += `\\${c.toString().padStart(3, '0')}`
    else out += String.fromCharCode(c)
  }
  return out + '"'
}

function luaLongString(text: string): string {
  let level = 0
  while (text.includes(']' + '='.repeat(level) + ']') || text.endsWith(']' + '='.repeat(level))) level++
  return '[' + '='.repeat(level) + '[\n' + text + ']' + '='.repeat(level) + ']'
}

function seeded(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6D2B79F5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 0x100000000
  }
}

function sentinel(bytes: number[]): string { return `string.char(${bytes.join(',')})` }

function escapePrintedStrings(output: string): string {
  const printed = lex(output).tokens.filter(token => token.type === 'String').reverse()
  for (const token of printed) {
    const raw = output.slice(token.loc.start.offset, token.loc.end.offset)
    const escaped = raw.replace(/[\u0080-\u00ff]/g, character => `\\${character.charCodeAt(0).toString().padStart(3, '0')}`)
    output = output.slice(0, token.loc.start.offset) + escaped + output.slice(token.loc.end.offset)
  }
  return output
}

function splitLongLines(source: string, maxLength: number): string {
  let max = 0
  let cur = 0
  for (let i = 0; i < source.length; i++) {
    if (source.charCodeAt(i) === 10) { if (cur > max) max = cur; cur = 0 } else cur++
  }
  if (cur > max) max = cur
  if (max <= maxLength) return source
  const { tokens, errors } = lex(source)
  if (errors.length) return source
  const safe = new Set([';', ',', 'end', 'then', 'do', 'else', '{', '}'])
  const parts: string[] = []
  let cursor = 0
  let line = 0
  for (const token of tokens) {
    const start = token.loc.start.offset
    const end = token.loc.end.offset
    const raw = source.slice(start, end)
    const gap = source.slice(cursor, start)
    parts.push(gap)
    parts.push(raw)
    line += gap.length + raw.length
    cursor = end
    if (line >= maxLength && safe.has(raw)) { parts.push('\n'); line = 0 }
  }
  parts.push(source.slice(cursor))
  return parts.join('')
}

export function buildGuardPreludeExport(seed: number): string { return buildGuardPrelude(deriveParams(seed)) }

function buildGuardPrelude(p: BuildParams): string {
  const trap = `_${p.numericDecoderPrefix}t`
  const poison = `_${p.numericDecoderPrefix}p`
  const trapKey = `_${p.numericDecoderPrefix}k`
  const trapStore = `_${p.numericDecoderPrefix}s`
  const sandbox: AntiSandboxContext = {
    policy: 'standard', seed: p.seed, pcall: 'pcall', type: 'type', bxor: 'bit32.bxor', band: 'bit32.band',
    sub: 'string.sub', byte: 'string.byte', floor: 'math.floor', concat: 'table.concat',
    genv: '_G', trap,
    hookNames: p.antiHookOrder.slice(0, 4),
    signatures: p.traceSignatures,
    canaryA: String.fromCharCode(65 + (p.xorBase % 26), 65 + (p.xorStep % 26)),
    canaryB: String(1 + (p.saltShift % 7) + 0.75),
    canaryC: String.fromCharCode(97 + (p.prime % 23), 65 + (p.rotation % 26), 97 + (p.addend % 23), 65 + (p.hashRotate % 26)),
    canaryValueA: 65 + (p.xorBase % 26),
    canaryValueB: Number(1 + (p.saltShift % 7)),
    canaryValueC: String.fromCharCode(65 + (p.rotation % 26), 97 + (p.addend % 23)),
    builtinCheckSet: ['string.byte'],
    loadStringCheck: p.loadStringCheck,
  }
  const t = (i: number) => `_${p.numericDecoderPrefix}g${i.toString(36)}`
  const keyExpr = sentinel(Array.from({ length: 12 }, (_, i) => 33 + ((p.seed + i * 17 + p.addend) % 90)))
  return [
    `local ${poison}=0`,
    `local ${trapKey}=${keyExpr}`,
    `local ${trapStore}=(type(getfenv)=="function" and getfenv(0)) or _G`,
    `local function ${trap}() ${poison}=${poison}+1;pcall(function() rawset(${trapStore},${trapKey},true) end);error(${sentinel(p.poisonSentinel.slice().reverse())},0) end`,
    `if (type(rawget)=="function" and rawget(${trapStore},${trapKey})) then ${trap}() end`,
    `if type(hookfunction)=="function" or type(replaceclosure)=="function" then ${trap}() end`,
    ...antiSandboxLoadChecks(sandbox),
    ...antiSandboxBuiltinChecks(sandbox),
    `do local ${t(1)},${t(6)}=pcall(function() return debug.gethook end);if ${t(1)} and type(${t(6)})=="function" then local ${t(7)}=${t(6)}();if type(${t(7)})=="string" then local ${t(8)}=string.byte(${t(7)},1);if ${p.hookMaskBytes.map(value => `${t(8)}==${value}`).join(' or ')} then ${trap}() end end end end`,
    `if ${poison}~=0 then ${trap}() end`,
  ].join('\n')
}

export function buildNativeLayer(ast: Chunk, options: NativeLayerOptions): string {
  const t = options.timings
  const mark = (k: string, s: number) => { if (t) t[k] = (t[k] ?? 0) + (performance.now() - s) }
  let s0 = performance.now()
  const p = options.params ?? deriveParams(options.seed)
  const passes = options.passes ?? p.passes
  const order = options.transformOrder ?? p.transformOrder
  let body = ast
  for (const step of order) {
    const ss = performance.now()
    if (step === 'strings') body = packStatements(encodeStrings(body, { enabled: true, key: p.stringSboxSeed }))
    else if (step === 'scramble') for (let i = 0; i < passes; i++) body = scrambleControlFlow(body, { enabled: true, seed: (p.shuffleSeed + Math.imul(i + 1, p.addend)) >>> 0, pass: i })
    else if (step === 'cff' && options.cff) body = flattenControlFlow(body, { seed: p.cffOpaqueSeed, functionsOnly: true, statePrefix: p.cffStateVarPrefix })
    else if (step === 'deadcode') body = injectDeadCode(body, { seed: (p.shuffleSeed ^ p.addend) >>> 0, enabled: true, rate: options.deadCodeRate ?? 0.08 })
    else if (step === 'rename') body = obfuscate(body, { renameLocals: true, preserveGlobals: true, seed: p.seed })
    mark(`nl_${step}_ms`, ss)
  }
  mark('nl_transforms_ms', s0)
  s0 = performance.now()
  const nVf = `_${p.numericDecoderPrefix}w`
  const nD1 = `${p.cffStateVarPrefix}c`
  const nD2 = `${p.cffStateVarPrefix}d`
  const sp = performance.now(); const printed = printChunkOneLine(body); mark('nl_print_ms', sp)
  const sn = performance.now(); const printedBody = options.skipNumberEncoding ? printed : encodeNumbersInSource(printed, p.seed, p); mark('nl_num_ms', sn)
  const compose = (verifier?: string) => `${buildGuardPrelude(p)}${verifier ? `\ndo local ${nVf}=loadstring(${luaLongString(verifier)});if type(${nVf})=="function" then ${nVf}() end end` : ''}${options.cff ? `\nlocal ${nD1},${nD2}=${decoys(p)}` : ''}\n${printedBody}`
  let verifier = options.verifier
  let rawSource = compose(verifier)
  if (verifier && new TextEncoder().encode(rawSource).length > 63000) {
    verifier = undefined
    rawSource = compose(verifier)
  }
  rawSource = escapePrintedStrings(rawSource)
  const ss = performance.now(); const source = splitLongLines(rawSource, p.lineSplitLength); mark('nl_split_ms', ss)
  mark('nl_compose_ms', s0)
  if (options.skipBootstrap) return source
  s0 = performance.now()
  const rng = seeded(p.dispatcherSeed ^ p.addend)
  const blob = encryptAndEncode(source, rng)
  mark('nl_encrypt_ms', s0)
  s0 = performance.now()
  const out = generateBootstrap({
    vmBlob: blob.blob,
    vmOrigLen: blob.origLen,
    xorKey: blob.xorKey,
    invSbox: blob.invSbox,
    checksum: blob.checksum,
    chunkName: p.chunkName,
    rng,
    params: p,
  })
  mark('nl_bootstrap_ms', s0)
  return out
}
