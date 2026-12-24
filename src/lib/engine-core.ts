import { LuauState } from 'luau-web'
import { lex } from '../../Centrix-Obfuscator/src/lexer/Lexer'
import { parseWithErrors } from '../../Centrix-Obfuscator/src/parser/Parser'
import { obfuscate } from '../../Centrix-Obfuscator/src/obfuscator/Obfuscator'
import { desugarStringInterpolation } from '../../Centrix-Obfuscator/src/obfuscator/Interpolation'
import { printChunkOneLine } from '../../Centrix-Obfuscator/src/obfuscator/Printer'
import { encodeStrings } from '../../Centrix-Obfuscator/src/obfuscator/StringEncoder'
import { scrambleControlFlow } from '../../Centrix-Obfuscator/src/obfuscator/ControlFlowScrambler'
import { compile } from '../../Centrix-Obfuscator/src/vm/Compiler'
import { generateVM } from '../../Centrix-Obfuscator/src/vm/vm-gen'
import { buildNativeLayer } from '../../Centrix-Obfuscator/src/vm/native-layer'
import { buildVerifier } from '../../Centrix-Obfuscator/src/vm/verifier'
import { deriveParams } from '../../Centrix-Obfuscator/src/vm/params'
import { regCompile } from '../../Centrix-Obfuscator/src/vm/RegCompiler'
import { generateNativeVM, generateVM2, nestedVM2 } from '../../Centrix-Obfuscator/src/vm/vm2/generator'
import { domainSeed } from '../../Centrix-Obfuscator/src/vm/vm3/rng'
import type { Chunk } from '../../Centrix-Obfuscator/src/ast/types'

import { LEVELS, type ProtectionProfile } from './engine-presets'

const CANONICAL_TRANSFORM_ORDER = ['strings', 'scramble', 'cff', 'deadcode', 'rename']

const VERIFIER_SOURCE = `
local function v(r, l, d, b, c)
  local bad = false
  if type(d) ~= "table" or type(b) ~= "table" or type(c) ~= "table" then bad = true end
  for k in pairs(d or {}) do if b[k] == nil or c[k] == nil then bad = true end end
  for k in pairs(b or {}) do if d[k] == nil then bad = true end end
  for k in pairs(c or {}) do if d[k] == nil then bad = true end end
  if type(l) ~= "table" then bad = true end
  if bad then local q = next(r); if q then r[q] = nil end end
end
return v
`

export function literalBytes(raw: string): string {
  const encode = (text: string) => Array.from(new TextEncoder().encode(text), byte => String.fromCharCode(byte)).join('')
  const long = raw.match(/^\[(=*)\[/)
  if (long) {
    const body = raw.slice(long[0].length, -(long[1].length + 2)).replace(/\r\n|\n\r|\r/g, '\n').replace(/^\n/, '')
    return encode(body)
  }
  let result = ''
  const escapes: Record<string, string> = { a: '\x07', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t', v: '\v', '\\': '\\', '"': '"', "'": "'" }
  for (let i = 1; i < raw.length - 1; i++) {
    if (raw[i] !== '\\') {
      const point = String.fromCodePoint(raw.codePointAt(i)!)
      result += encode(point)
      i += point.length - 1
      continue
    }
    const next = raw[++i]
    if (next in escapes) result += escapes[next]
    else if (next === 'z') { while (/\s/.test(raw[i + 1] ?? '') && i < raw.length - 2) i++ }
    else if (next === 'x') { result += String.fromCharCode(parseInt(raw.slice(i + 1, i + 3), 16)); i += 2 }
    else if (next === 'u') {
      const end = raw.indexOf('}', i + 2)
      result += encode(String.fromCodePoint(parseInt(raw.slice(i + 2, end), 16)))
      i = end
    } else if (/\d/.test(next)) {
      const digits = raw.slice(i).match(/^\d{1,3}/)![0]
      result += String.fromCharCode(Number(digits))
      i += digits.length - 1
    } else if (next === '\r' || next === '\n') {
      result += '\n'
      if ((next === '\r' && raw[i + 1] === '\n') || (next === '\n' && raw[i + 1] === '\r')) i++
    } else throw new Error('Unsupported string escape')
  }
  return result
}

function parseSource(source: string): Chunk {
  const { tokens, errors } = lex(source)
  if (errors.length) throw new Error(errors.map(error => error.message).join('\n'))
  for (const token of tokens) {
    if (token.type === 'String') token.value = literalBytes(source.slice(token.loc.start.offset, token.loc.end.offset))
  }
  const parsed = parseWithErrors(tokens)
  if (parsed.errors.length) throw new Error(parsed.errors.map(error => error.message).join('\n'))
  return desugarStringInterpolation(parsed.ast)
}

async function verifyDecodedPayload(output: string, label: string): Promise<void> {
  const state = await LuauState.createAsync()
  try {
    let decoded = ''
    const realLoad = (code: string, name?: string) => state.loadstring(code, name ?? 'dynamic', true)
    state.env.set('loadstring', (code: string, name?: string) => {
      if (typeof code === 'string' && code.length > 200 && code.length > decoded.length) {
        decoded = code
        return () => {}
      }
      return realLoad(code, name)
    }, true)
    await state.loadstring(output, `${label}-loader`, true)()
    if (decoded) state.loadstring(decoded, `${label}-decoded`, true)
  } finally { state.destroy() }
}

export async function verifyArtifact(output: string, source?: string): Promise<void> {
  const capture = (run: (fn: () => Promise<unknown>) => Promise<unknown>): Promise<string[]> => new Promise(async (resolve, reject) => {
    const lines: string[] = []
    const state = await LuauState.createAsync()
    state.env.set('print', (...args: unknown[]) => { lines.push(args.map(a => typeof a === 'string' ? a : String(a)).join('\t')) }, true)
    try { await run(() => state.loadstring(output, 'artifact', true)()) } catch (e) { reject(e); state.destroy(); return }
    state.destroy(); resolve(lines)
  })
  const obf = await capture(fn => fn())
  if (source === undefined) return
  const nativeLines: string[] = []
  const native = await LuauState.createAsync()
  native.env.set('print', (...args: unknown[]) => { nativeLines.push(args.map(a => typeof a === 'string' ? a : String(a)).join('\t')) }, true)
  try { await native.loadstring(source, 'native', true)() } catch { } finally { native.destroy() }
  if (obf.join('\n') !== nativeLines.join('\n')) throw new Error('artifact output mismatch')
}

async function verifierRuns(source: string): Promise<boolean> {
  const state = await LuauState.createAsync()
  try {
    const fn = state.loadstring(source, 'verifier-canary', true)
    await fn()
    return true
  } catch {
    return false
  } finally { state.destroy() }
}

function escapePrintedStrings(output: string): string {
  const printed = lex(output).tokens.filter(token => token.type === 'String').reverse()
  for (const token of printed) {
    const raw = output.slice(token.loc.start.offset, token.loc.end.offset)
    const escaped = raw.replace(/[\u0080-\u00ff]/g, character => `\\${character.charCodeAt(0).toString().padStart(3, '0')}`)
    output = output.slice(0, token.loc.start.offset) + escaped + output.slice(token.loc.end.offset)
  }
  return output
}

type TransformOptions = {
  vmLayers?: number
  shufflePasses?: number
}

export function resolveVmLayers(level: number, sourceBytes: number, requested: number | undefined, params: ReturnType<typeof deriveParams>): number {
  if (level <= 2) return 0
  const base = Math.min(params.maxVmLayers, Math.max(1, level - 2))
  const capped = requested === undefined || !Number.isFinite(requested) ? base : Math.max(1, Math.min(params.maxVmLayers, Math.round(requested)))
  if (sourceBytes > params.sizeTierLarge) return Math.min(capped, 1)
  if (sourceBytes > params.sizeTierMedium) return Math.min(capped, 2)
  return capped
}

export function resolveShufflePasses(level: number, sourceBytes: number, requested: number | undefined, params: ReturnType<typeof deriveParams>): number {
  const base = level <= 2 ? 0 : level === 3 ? params.shuffleCapLarge : params.shuffleCapSmall
  const capped = requested === undefined || !Number.isFinite(requested) ? base : Math.max(0, Math.min(params.shuffleCapSmall, Math.round(requested)))
  if (sourceBytes > params.sizeTierLarge) return Math.min(capped, params.shuffleCapLarge)
  if (sourceBytes > params.sizeTierMedium) return Math.min(capped, params.shuffleCapSmall)
  if (sourceBytes > params.sizeTierMedium / 2) return Math.min(capped, Math.floor(params.shuffleCapSmall / 2))
  return capped
}

type Tier = {
  vmLayers: number
  shufflePasses: number
  vmLevel: 'normal' | 'max'
  forceFeatures: readonly string[]
  disableFeatures: readonly string[]
}

function tierFor(profile: ProtectionProfile, sourceBytes: number, params: ReturnType<typeof deriveParams>): Tier {
  if (profile === 'low') return { vmLayers: 0, shufflePasses: 0, vmLevel: 'normal', forceFeatures: [], disableFeatures: [] }
  if (profile === 'fast') return { vmLayers: 1, shufflePasses: Math.min(params.passes, params.shuffleCapSmall), vmLevel: 'normal', forceFeatures: ['antiTamper', 'antiDebug', 'customCipher'], disableFeatures: ['cff', 'handlerMutation', 'nonLinearJumps'] }
  const max = profile === 'max'
  const layers = sourceBytes > params.sizeTierLarge ? 1 : max ? Math.min(Math.max(params.maxVmLayers, 2), 2) : 1
  const passes = sourceBytes > params.sizeTierLarge ? Math.min(params.passes, params.shuffleCapLarge) : sourceBytes > params.sizeTierMedium ? Math.min(params.passes, params.shuffleCapSmall) : params.passes
  return {
    vmLayers: layers,
    shufflePasses: passes,
    vmLevel: max ? 'max' : 'normal',
    forceFeatures: max
      ? ['antiTamper', 'antiDebug', 'fakeHandlers', 'handlerNoise', 'deadCodeInjection', 'customCipher', 'opaquePredicates', 'cff', 'handlerMutation', 'lazyDecode', 'nopCamouflage', 'contextOpcodes', 'nonLinearJumps']
      : ['antiTamper', 'antiDebug', 'fakeHandlers', 'handlerNoise', 'deadCodeInjection', 'customCipher'],
    disableFeatures: [],
  }
}

export async function transformProtectedStack(source: string, profile: ProtectionProfile, seed?: number, progress: (message: string) => void = () => {}, signal?: AbortSignal): Promise<string> {
  const runSeed = seed ?? crypto.getRandomValues(new Uint32Array(1))[0]
  const params = deriveParams(runSeed)
  const step = async (message: string) => {
    if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError')
    progress(message)
    await new Promise(resolve => setTimeout(resolve, 0))
  }
  if (typeof source !== 'string' || !source.trim()) throw new Error('Upload a non-empty Lua or Luau source file.')
  const sourceBytes = new TextEncoder().encode(source).length
  if (sourceBytes > params.inputMaxBytes) throw new Error('Source files must be 1 MB or smaller.')
  const tier = tierFor(profile, sourceBytes, params)
  await step('Validating Luau syntax')
  const state = await LuauState.createAsync()
  try {
    state.loadstring(source, 'source', true)
    let ast = parseSource(source)
    await step('Applying transforms')
    ast = encodeStrings(ast, { enabled: true, key: runSeed })
    for (let pass = 0; pass < tier.shufflePasses; pass++) {
      if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError')
      const passSeed = (runSeed + pass * 1013904223) >>> 0
      ast = scrambleControlFlow(ast, { enabled: true, seed: passSeed, pass })
      if (pass % params.progressInterval === params.progressInterval - 1 || pass === tier.shufflePasses - 1) await step(`Applying control-flow passes ${pass + 1} of ${tier.shufflePasses}`)
    }
    ast = obfuscate(ast, { renameLocals: true, preserveGlobals: true, seed: runSeed })
    let output = escapePrintedStrings(printChunkOneLine(ast))
    const nest = tier.vmLayers > 1 ? tier.vmLayers - 1 : 0
    if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError')
    await step(nest > 0 ? `Building ${tier.vmLayers}-layer protection` : 'Building protection layer')
    output = generateVM(compile(ast), {
      level: tier.vmLevel,
      executorGlobals: false,
      nesting: nest,
      polymorphicSeed: (runSeed + Math.imul(tier.shufflePasses, 2246822519)) >>> 0,
      forceSingleVM: nest === 0,
      forceFeatures: nest === 0 ? (tier.forceFeatures as never) : undefined,
      disableFeatures: nest === 0 ? (tier.disableFeatures as never) : undefined,
      noWrappers: tier.vmLevel === 'normal',
      _noWatermark: true,
    })
    state.loadstring(output, 'stack-layer', true)
    if (output.length > params.maxOutputBytes) throw new Error('Generated output exceeds the safety limit. Reduce the protection profile or use a smaller file.')
    await step('Verifying generated Luau')
    state.loadstring(output, 'generated', true)
    await verifyDecodedPayload(output, 'stack')
    return output
  } catch (error) {
    if (error instanceof WebAssembly.Exception) throw new Error('The Luau engine rejected this configuration. Try a smaller file or a lower profile.')
    throw error
  } finally { state.destroy() }
}

export async function transformProtectedVirtualized(source: string, profile: ProtectionProfile, seed?: number, progress: (message: string) => void = () => {}, signal?: AbortSignal): Promise<string> {
  const runSeed = seed ?? crypto.getRandomValues(new Uint32Array(1))[0]
  const params = deriveParams(runSeed)
  const step = async (message: string) => {
    if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError')
    progress(message)
    await new Promise(resolve => setTimeout(resolve, 0))
  }
  if (typeof source !== 'string' || !source.trim()) throw new Error('Upload a non-empty Lua or Luau source file.')
  const sourceBytes = new TextEncoder().encode(source).length
  if (sourceBytes > params.inputMaxBytes) throw new Error('Source files must be 1 MB or smaller.')
  const tier = tierFor(profile, sourceBytes, params)
  await step('Validating Luau syntax')
  const state = await LuauState.createAsync()
  try {
    state.loadstring(source, 'source', true)
    let ast = parseSource(source)
    await step('Compiling to virtual bytecode')
    const chunk = regCompile(ast)
    const ladder: Array<{ hybridThreshold?: number; hybridNative?: boolean; superblockMax?: number }> = [
      { hybridNative: false, superblockMax: 0 },
    ]
    const buildOutput = (options: { hybridThreshold?: number; hybridNative?: boolean; superblockMax?: number }): string => {
      if (profile === 'max') {
        const outerSeed = domainSeed(runSeed, 'outer')
        const innerSeed = domainSeed(runSeed, 'inner')
        const outerToken = domainSeed(runSeed, 'outer-token') || 1
        return nestedVM2(chunk, outerSeed, innerSeed, outerToken, options)
      }
      return generateVM2(chunk, { level: 'normal', seed: runSeed, checkScale: profile === 'fast' ? 32 : 24, ...options })
    }
    await step(profile === 'max' ? 'Building nested virtual machine layers' : 'Building virtual machine layer')
    let lastFailure: 'size' | 'rejected' = 'rejected'
    for (const options of ladder) {
      if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError')
      const output = buildOutput(options)
      if (output.length > params.maxOutputBytes) { lastFailure = 'size'; continue }
      await step('Verifying generated Luau')
      try {
        state.loadstring(output, 'generated', true)
        return output
      } catch (error) {
        if (error instanceof WebAssembly.Exception) { lastFailure = 'rejected'; continue }
        throw error
      }
    }
    if (lastFailure === 'size') throw new Error('Generated output exceeds the safety limit. Reduce the protection profile or use a smaller file.')
    throw new Error('The Luau engine rejected this configuration. Try a smaller file or a lower profile.')
  } catch (error) {
    if (error instanceof WebAssembly.Exception) throw new Error('The Luau engine rejected this configuration. Try a smaller file or a lower profile.')
    throw error
  } finally { state.destroy() }
}

export async function transformThreeLayerVm(source: string, seed: number, progress: (message: string) => void = () => {}, signal?: AbortSignal): Promise<string> {
  const runSeed = seed >>> 0
  const step = async (message: string) => {
    if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError')
    progress(message)
    await new Promise(resolve => setTimeout(resolve, 0))
  }
  if (typeof source !== 'string' || !source.trim()) throw new Error('Upload a non-empty Lua or Luau source file.')
  await step('Validating Luau syntax')
  const state = await LuauState.createAsync()
  try {
    state.loadstring(source, 'source', true)
    await step('Compiling payload to virtual bytecode')
    const ast = parseSource(source)
    const chunk = regCompile(ast)
    await step('Building three-layer virtual machine')
    const outerSeed = domainSeed(runSeed, 'outer')
    const innerSeed = domainSeed(runSeed, 'inner')
    const outerToken = domainSeed(runSeed, 'outer-token') || 1
    const ladder: Array<{ hybridThreshold?: number; hybridNative?: boolean; superblockMax?: number }> = [
      { hybridNative: false, superblockMax: 0 },
    ]
    for (const options of ladder) {
      if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError')
      const output = nestedVM2(chunk, outerSeed, innerSeed, outerToken, options)
      await step('Verifying generated Luau')
      try {
        state.loadstring(output, 'generated', true)
        return output
      } catch (error) {
        if (error instanceof WebAssembly.Exception) continue
        throw error
      }
    }
    throw new Error('The Luau engine rejected this configuration. Try a smaller file or a lower profile.')
  } finally { state.destroy() }
}

export async function transformProtected(source: string, profile: ProtectionProfile, seed?: number, progress: (message: string) => void = () => {}, signal?: AbortSignal, timings?: Record<string, number>): Promise<string> {
  if (profile !== 'low') return transformProtectedVirtualized(source, profile, seed, progress, signal)
  const runSeed = seed ?? crypto.getRandomValues(new Uint32Array(1))[0]
  const params = deriveParams(runSeed)
  const step = async (message: string) => {
    if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError')
    progress(message)
    await new Promise(resolve => setTimeout(resolve, 0))
  }
  if (typeof source !== 'string' || !source.trim()) throw new Error('Upload a non-empty Lua or Luau source file.')
  const sourceBytes = new TextEncoder().encode(source).length
  if (sourceBytes > params.inputMaxBytes) throw new Error('Source files must be 1 MB or smaller.')
  const mark = (k: string, s: number) => { if (timings) timings[k] = (timings[k] ?? 0) + (performance.now() - s) }
  let s0 = performance.now()
  await step('Validating Luau syntax')
  const state = await LuauState.createAsync()
  try {
    state.loadstring(source, 'source', true)
    mark('validate_ms', s0)
    s0 = performance.now()
    const ast = parseSource(source)
    mark('parse_ms', s0)
    let output = ''
    if (profile === 'low') {
      s0 = performance.now()
      await step('Applying transforms')
      const encoded = encodeStrings(ast, { enabled: true, key: runSeed })
      const named = obfuscate(encoded, { renameLocals: true, preserveGlobals: true, seed: runSeed })
      output = escapePrintedStrings(printChunkOneLine(named))
      mark('build_ms', s0)
      s0 = performance.now()
      await step('Verifying generated Luau')
      state.loadstring(output, 'generated', true)
    }
    if (output.length > params.maxOutputBytes) throw new Error('Generated output exceeds the safety limit. Try a smaller file or a lower profile.')
    mark('verify_ms', s0)
    return output
  } catch (error) {
    if (error instanceof WebAssembly.Exception) throw new Error('The Luau engine rejected this configuration. Try a smaller file or a lower profile.')
    throw error
  } finally { state.destroy() }
}

export async function transformSource(source: string, level: number, seed?: number, progress: (message: string) => void = () => {}, experimental = false, signal?: AbortSignal, options: TransformOptions = {}): Promise<string> {
  const runSeed = seed ?? crypto.getRandomValues(new Uint32Array(1))[0]
  const params = deriveParams(runSeed)
  const step = async (message: string) => {
    if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError')
    progress(message)
    await new Promise(resolve => setTimeout(resolve, 0))
  }
  if (typeof source !== 'string' || !source.trim()) throw new Error('Upload a non-empty Lua or Luau source file.')
  const sourceBytes = new TextEncoder().encode(source).length
  if (sourceBytes > params.inputMaxBytes) throw new Error('Source files must be 1 MB or smaller.')
  const preset = LEVELS.find(item => item.value === level)
  if (!preset || (!preset.available && !experimental)) throw new Error('This level is not available.')
  const vmLayers = level >= 3 ? resolveVmLayers(level, sourceBytes, options.vmLayers, params) : 0
  const shufflePasses = level >= 3 ? resolveShufflePasses(level, sourceBytes, options.shufflePasses, params) : 0
  await step('Validating Luau syntax')
  const state = await LuauState.createAsync()
  try {
    state.loadstring(source, 'source', true)
    let ast = parseSource(source)
    await step('Applying transforms')
    if (level >= 2) ast = encodeStrings(ast, { enabled: true, key: (runSeed % 255) + 1 })
    if (shufflePasses > 0) {
      const shuffleSeeds = seed === undefined ? crypto.getRandomValues(new Uint32Array(shufflePasses)) : null
      for (let pass = 0; pass < shufflePasses; pass++) {
        if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError')
        const passSeed = shuffleSeeds ? shuffleSeeds[pass]! : (runSeed + pass * 1013904223) >>> 0
        ast = scrambleControlFlow(ast, { enabled: true, seed: passSeed, pass })
        if (pass % params.progressInterval === params.progressInterval - 1 || pass === shufflePasses - 1) await step(`Applying shuffle passes ${pass + 1} of ${shufflePasses}`)
      }
    }
    ast = obfuscate(ast, { renameLocals: true, preserveGlobals: true, seed: runSeed })
    let output = escapePrintedStrings(printChunkOneLine(ast))
    if (vmLayers > 0) {
      for (let layer = 0; layer < vmLayers; layer++) {
        if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError')
        await step(`Compiling VM layer ${layer + 1} of ${vmLayers}`)
        if (layer > 0) ast = parseSource(output)
        output = generateVM(compile(ast), {
          level: 'normal',
          executorGlobals: false,
          nesting: 0,
          polymorphicSeed: (runSeed + Math.imul(layer + 1, 2654435761) + Math.imul(shufflePasses, 2246822519)) >>> 0,
          forceSingleVM: true,
          _noWatermark: true,
        })
        state.loadstring(output, `layer-${layer + 1}`, true)
        if (output.length > params.maxOutputBytes) throw new Error('Generated output exceeds the safety limit. Reduce layers or shuffle passes.')
      }
    }
    await step('Checking generated Luau syntax')
    state.loadstring(output, 'generated', true)
    if (output.length > params.maxOutputBytes) throw new Error('Generated output exceeds the safety limit. Reduce layers or shuffle passes.')
    return output
  } catch (error) {
    if (error instanceof WebAssembly.Exception) throw new Error('The Luau engine rejected this configuration. Try fewer layers, fewer shuffle passes, or a smaller file.')
    throw error
  } finally { state.destroy() }
}