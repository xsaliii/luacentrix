import type { Chunk } from '../../ast/types.js'
import { lex } from '../../lexer/Lexer.js'
import { printChunkOneLine } from '../../obfuscator/Printer.js'
import { buildBonus } from './bonus.js'
import { hoistConstants } from './constants.js'
import { buildGate, gateProgram } from './gate.js'
import { buildGuard } from './guard.js'
import { domainSeed, Rng } from './rng.js'

export type Vm3Tier = 'fast' | 'balanced' | 'hardened' | 'ultra'

export interface Vm3Options {
  seed: number
  tier?: Vm3Tier
}

function decoys(seed: number, count: number): string {
  const rng = new Rng(domainSeed(seed, 'decoys'))
  const templates = [
    (name: string, a: number, b: number) => `local function ${name}(a,b)if a>b then return a elseif a==b then return ${a} else return b end end`,
    (name: string, a: number, b: number) => `local function ${name}(x)if x>0 then return x*${b} else return -x end end`,
    (name: string, a: number, b: number) => `local function ${name}(x)local y=(x*${a}+${b})%${rng.pick([251, 257, 263])};return y end`,
    (name: string, a: number, b: number) => `local function ${name}(a,b)return (a>${b})and(a-${b})or(b-a)end`,
  ]
  const lines: string[] = []
  for (let i = 0; i < count; i++) {
    const name = `_v${(seed >>> 0).toString(36)}${i.toString(36)}`
    lines.push(rng.pick(templates)(name, rng.range(3, 9973), rng.range(3, 9973)))
  }
  return lines.join('\n')
}

function splitLines(source: string, maxLength: number): string {
  const result = lex(source)
  if (result.errors.length) return source
  const safe = new Set([';', ',', 'end', 'then', 'do', 'else', '{', '}'])
  const parts: string[] = []
  let cursor = 0
  let line = 0
  for (const token of result.tokens) {
    const start = token.loc.start.offset
    const end = token.loc.end.offset
    const raw = source.slice(start, end)
    const gap = source.slice(cursor, start)
    parts.push(gap, raw)
    line += gap.length + raw.length
    cursor = end
    if (line >= maxLength && safe.has(raw)) {
      parts.push('\n')
      line = 0
    }
  }
  parts.push(source.slice(cursor))
  return parts.join('')
}

export function generateVm3(ast: Chunk, options: Vm3Options): string {
  const seed = options.seed >>> 0
  const tier = options.tier ?? 'balanced'
  const rng = new Rng(domainSeed(seed, 'layout'))
  const constants = hoistConstants(ast, seed)
  const body = printChunkOneLine(constants.ast)
  const guard = buildGuard(seed)
  const gateSeed = domainSeed(seed, 'gate')
  const gateName = `_g${gateSeed.toString(36)}`
  const gate = buildGate(gateSeed, gateName)
  const bonus = buildBonus(seed, gateName, gateProgram(gateSeed).token, guard.trap)
  const baseCount = tier === 'fast' ? 1 : tier === 'balanced' ? 2 : tier === 'hardened' ? 3 : 5
  const decoyCount = baseCount + rng.int(3)
  const blocks = rng.shuffle([
    decoys(seed, decoyCount),
    `${gate}\n${bonus.code}`,
  ])
  return splitLines([
    guard.prelude,
    constants.decoder,
    ...blocks,
    body,
  ].join('\n'), rng.range(160, 240))
}
