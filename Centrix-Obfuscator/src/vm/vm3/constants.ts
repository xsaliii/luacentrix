import type { Chunk, Expression } from '../../ast/types.js'
import type { SourceLocation } from '../../tokens.js'
import { decodeNumericLiteral } from '../numeric-literal.js'
import { domainSeed, mbaNumber, Rng } from './rng.js'

export interface EncodedArray {
  name: string
  key: number
  shift: number
  bytes: number[]
}

export interface ConstantResult {
  ast: Chunk
  arrays: EncodedArray[]
  decoderName: string
  decoder: string
}

function isNode(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function locOf(node: Record<string, unknown>, fallback: SourceLocation): SourceLocation {
  return (node.loc as SourceLocation | undefined) ?? fallback
}

function collectNames(value: unknown, names: Set<string>): void {
  if (Array.isArray(value)) {
    for (const item of value) collectNames(item, names)
    return
  }
  if (!isNode(value)) return
  if (typeof value.name === 'string') names.add(value.name)
  if (typeof value.property === 'string') names.add(value.property)
  if (typeof value.method === 'string') names.add(value.method)
  for (const [key, child] of Object.entries(value)) {
    if (key === 'loc' || key === 'type') continue
    collectNames(child, names)
  }
}

export function hoistConstants(ast: Chunk, seed: number): ConstantResult {
  const rng = new Rng(domainSeed(seed, 'constants'))
  const arrays: EncodedArray[] = []
  const fallback = ast.loc
  const usedNames = new Set<string>()
  collectNames(ast, usedNames)

  function fresh(prefix: string): string {
    let serial = 0
    let name = ''
    do {
      name = `_${prefix}${(serial++).toString(36)}`
    } while (usedNames.has(name))
    usedNames.add(name)
    return name
  }

  const decoderName = fresh('d')

  function makeStringExpr(value: string, loc: SourceLocation): Expression {
    const bytes: number[] = []
    for (let i = 0; i < value.length; i++) bytes.push(value.charCodeAt(i) & 0xff)
    const key = rng.range(1, 255)
    const shift = rng.range(1, 255)
    const encoded = bytes.map((byte, i) => (byte + key + i + 1 + shift) % 256)
    const name = fresh('s')
    arrays.push({ name, key, shift, bytes: encoded })
    return {
      type: 'CallExpression',
      loc,
      callee: { type: 'Identifier', loc, name: decoderName },
      args: [
        {
          type: 'TableConstructor',
          loc,
          fields: encoded.map(byte => ({
            kind: 'value' as const,
            value: { type: 'NumberLiteral', loc, value: String(byte) },
          })),
        },
        { type: 'NumberLiteral', loc, value: String(key) },
        { type: 'NumberLiteral', loc, value: String(shift) },
      ],
    }
  }

  function transform(value: unknown): unknown {
    if (Array.isArray(value)) return value.map(item => transform(item))
    if (!isNode(value)) return value
    const type = value.type as string | undefined
    const loc = locOf(value, fallback)
    if (type === 'StringLiteral') return makeStringExpr(String(value.value ?? ''), loc)
    const out: Record<string, unknown> = { ...value }
    if (type === 'NumberLiteral') {
      let numeric: number | undefined
      try {
        numeric = decodeNumericLiteral(String(value.value ?? ''))
      } catch {
        numeric = undefined
      }
      if (numeric !== undefined && Number.isFinite(numeric)) out.raw = mbaNumber(numeric, rng)
      return out
    }
    for (const [key, child] of Object.entries(value)) {
      if (key === 'loc' || key === 'type') continue
      out[key] = transform(child)
    }
    return out
  }

  const nextAst = { ...ast, body: transform(ast.body) } as Chunk
  const decoder = rng.pick([
    `local function ${decoderName}(t,k,s)local o={}for i=1,#t do o[i]=string.char((t[i]-k-i-s+512)%256)end return table.concat(o)end`,
    `local function ${decoderName}(t,k,s)local o={}for i=1,#t do o[i]=string.char((t[i]-(k+i+s))%256)end return table.concat(o)end`,
    `local function ${decoderName}(t,k,s)local o={}for i=1,#t do local v=t[i]-s;o[i]=string.char((v-i-k)%256)end return table.concat(o)end`,
  ])
  return { ast: nextAst, arrays, decoderName, decoder }
}
