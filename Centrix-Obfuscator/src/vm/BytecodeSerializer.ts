import { RegOp, RK_OFFSET, type Constant, type RegBytecodeChunk } from './bytecode.js'

export const REG_BYTECODE_FORMAT_VERSION = 1
export const REG_BYTECODE_MAGIC = 'LUACENTRIX-REGISTER-BYTECODE'

type WireConstant =
  | { kind: 'nil' }
  | { kind: 'boolean'; value: boolean }
  | { kind: 'number'; value: string }
  | { kind: 'string'; value: string }

type WireChunk = {
  K: WireConstant[]
  code: number[]
  nInstructions: number
  maxRegs: number
  nParams: number
  isVararg: boolean
  protos: WireChunk[]
  upvalues: [number, number][]
}

type WireDocument = {
  magic: typeof REG_BYTECODE_MAGIC
  formatVersion: typeof REG_BYTECODE_FORMAT_VERSION
  checksum: number
  payload: WireChunk
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function fnv1a(text: string): number {
  let hash = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash >>> 0
}

function numberToBits(value: number): string {
  const buffer = new ArrayBuffer(8)
  const view = new DataView(buffer)
  view.setFloat64(0, value, true)
  return Array.from(new Uint8Array(buffer), byte => byte.toString(16).padStart(2, '0')).join('')
}

function numberFromBits(value: string): number {
  if (!/^[0-9a-f]{16}$/.test(value)) throw new Error('invalid serialized number')
  const buffer = new ArrayBuffer(8)
  const bytes = new Uint8Array(buffer)
  for (let i = 0; i < 8; i++) bytes[i] = Number.parseInt(value.slice(i * 2, i * 2 + 2), 16)
  return new DataView(buffer).getFloat64(0, true)
}

function encodeConstant(value: Constant): WireConstant {
  if (value === null) return { kind: 'nil' }
  if (typeof value === 'boolean') return { kind: 'boolean', value }
  if (typeof value === 'number') return { kind: 'number', value: numberToBits(value) }
  if (typeof value === 'string') return { kind: 'string', value }
  throw new Error('unsupported constant type')
}

function decodeConstant(value: WireConstant): Constant {
  if (!isObject(value) || typeof value.kind !== 'string') throw new Error('invalid constant')
  if (value.kind === 'nil') return null
  if (value.kind === 'boolean' && typeof value.value === 'boolean') return value.value
  if (value.kind === 'number' && typeof value.value === 'string') return numberFromBits(value.value)
  if (value.kind === 'string' && typeof value.value === 'string') return value.value
  throw new Error('invalid constant payload')
}

function encodeChunk(chunk: RegBytecodeChunk): WireChunk {
  validateRegChunk(chunk)
  return {
    K: chunk.K.map(encodeConstant),
    code: [...chunk.code],
    nInstructions: chunk.nInstructions,
    maxRegs: chunk.maxRegs,
    nParams: chunk.nParams,
    isVararg: chunk.isVararg,
    protos: (chunk.protos ?? []).map(encodeChunk),
    upvalues: (chunk.upvalues ?? []).map(([kind, index]) => [kind, index]),
  }
}

function decodeChunk(chunk: WireChunk): RegBytecodeChunk {
  const result: RegBytecodeChunk = {
    K: chunk.K.map(decodeConstant),
    code: [...chunk.code],
    nInstructions: chunk.nInstructions,
    maxRegs: chunk.maxRegs,
    nParams: chunk.nParams,
    isVararg: chunk.isVararg,
    protos: chunk.protos.map(decodeChunk),
    upvalues: chunk.upvalues.map(([kind, index]) => [kind, index]),
  }
  validateRegChunk(result)
  return result
}

function requireInteger(value: unknown, name: string, minimum = 0): asserts value is number {
  if (!Number.isInteger(value) || (value as number) < minimum) throw new Error(`${name} must be an integer >= ${minimum}`)
}

function validateRegChunk(chunk: RegBytecodeChunk): void {
  if (!isObject(chunk)) throw new Error('chunk must be an object')
  if (!Array.isArray(chunk.K) || !Array.isArray(chunk.code)) throw new Error('chunk constants and code must be arrays')
  requireInteger(chunk.nInstructions, 'nInstructions')
  requireInteger(chunk.maxRegs, 'maxRegs', 1)
  requireInteger(chunk.nParams, 'nParams')
  if (typeof chunk.isVararg !== 'boolean') throw new Error('isVararg must be boolean')
  if (chunk.nParams > chunk.maxRegs) throw new Error('nParams exceeds maxRegs')
  if (chunk.code.length % 4 !== 0) throw new Error('instruction stream length must be a multiple of four')
  if (chunk.code.length / 4 !== chunk.nInstructions) throw new Error('nInstructions does not match code length')
  for (let i = 0; i < chunk.code.length; i++) {
    if (!Number.isInteger(chunk.code[i])) throw new Error(`code[${i}] must be an integer`)
  }
  for (let i = 0; i < chunk.K.length; i++) {
    const value = chunk.K[i]
    if (value !== null && typeof value !== 'boolean' && typeof value !== 'number' && typeof value !== 'string') throw new Error(`invalid constant at ${i}`)
  }
  const protos = chunk.protos ?? []
  const upvalues = chunk.upvalues ?? []
  if (!Array.isArray(protos) || !Array.isArray(upvalues)) throw new Error('invalid protos or upvalues')
  for (const proto of protos) validateRegChunk(proto)
  for (const [kind, index] of upvalues) {
    if (kind !== 0 && kind !== 1) throw new Error('invalid upvalue kind')
    requireInteger(index, 'upvalue index')
  }

  for (let pc = 0; pc < chunk.nInstructions; pc++) {
    const offset = pc * 4
    const op = chunk.code[offset]!
    const a = chunk.code[offset + 1]!
    const b = chunk.code[offset + 2]!
    const c = chunk.code[offset + 3]!
    if (op >= RegOp.NOP && op < RegOp.LOADKX) {
      if (a >= chunk.maxRegs && op !== RegOp.EQ && op !== RegOp.LT && op !== RegOp.LE && op !== RegOp.JMP && op !== RegOp.RETURN && op !== RegOp.SETUPVAL) throw new Error(`register reference out of range at instruction ${pc}`)
    }
    if (op === RegOp.LOADK_IDX) {
      if (b >= chunk.K.length || typeof chunk.K[b] !== 'string') throw new Error(`LOADK_IDX base must be a string constant at instruction ${pc}`)
      if (c >= RK_OFFSET && c - RK_OFFSET >= chunk.K.length) throw new Error(`RK constant reference out of range at instruction ${pc}`)
    } else if (op === RegOp.LOADK) {
      if (b >= chunk.K.length) throw new Error(`constant reference out of range at instruction ${pc}`)
    } else if (op === RegOp.GETGLOBAL || op === RegOp.SETGLOBAL) {
      if (b >= chunk.K.length || typeof chunk.K[b] !== 'string') throw new Error(`global name reference out of range at instruction ${pc}`)
    } else if (op === RegOp.CLOSURE) {
      if (b >= protos.length) throw new Error(`function prototype reference out of range at instruction ${pc}`)
    } else if (op === RegOp.GETUPVAL || op === RegOp.SETUPVAL) {
      if (b >= upvalues.length) throw new Error(`upvalue reference out of range at instruction ${pc}`)
    } else if (op === RegOp.LOADKX) {
      if (pc + 1 >= chunk.nInstructions || chunk.code[offset + 4] !== RegOp.EXTRAARG) throw new Error(`LOADKX missing EXTRAARG at instruction ${pc}`)
      if (chunk.code[offset + 5]! >= chunk.K.length) throw new Error(`constant reference out of range at instruction ${pc}`)
    } else if (op === RegOp.SDF_R) {
      if (pc + 2 >= chunk.nInstructions || chunk.code[offset + 4] !== RegOp.EXTRAARG || chunk.code[offset + 8] !== RegOp.EXTRAARG) throw new Error(`SDF_R missing EXTRAARG slots at instruction ${pc}`)
      for (const operand of [b, c, chunk.code[offset + 5]!, chunk.code[offset + 6]!]) {
        if (operand >= RK_OFFSET && operand - RK_OFFSET >= chunk.K.length) throw new Error(`RK constant reference out of range at instruction ${pc}`)
      }
    } else if (op === RegOp.DOT3) {
      if (pc + 2 >= chunk.nInstructions || chunk.code[offset + 4] !== RegOp.EXTRAARG || chunk.code[offset + 8] !== RegOp.EXTRAARG) throw new Error(`DOT3 missing EXTRAARG slots at instruction ${pc}`)
      for (const operand of [b, c, chunk.code[offset + 5]!, chunk.code[offset + 6]!, chunk.code[offset + 7]!, chunk.code[offset + 9]!]) {
        if (operand >= RK_OFFSET && operand - RK_OFFSET >= chunk.K.length) throw new Error(`RK constant reference out of range at instruction ${pc}`)
      }
    }

    if ([RegOp.GETTABLE, RegOp.SETTABLE, RegOp.ADD, RegOp.SUB, RegOp.MUL, RegOp.DIV, RegOp.MOD, RegOp.POW, RegOp.IDIV].includes(op)) {
      const firstKey = op === RegOp.SETTABLE ? b : op === RegOp.GETTABLE ? c : b
      const secondKey = op === RegOp.SETTABLE ? c : op === RegOp.GETTABLE ? undefined : c
      for (const operand of [firstKey, secondKey]) {
        if (operand === undefined) continue
        if (operand >= RK_OFFSET && operand - RK_OFFSET >= chunk.K.length) throw new Error(`RK constant reference out of range at instruction ${pc}`)
      }
    }
    if (op === RegOp.JMP) {
      const target = pc + 1 + b
      if (target < 0 || target > chunk.nInstructions) throw new Error(`jump target out of range at instruction ${pc}`)
    }
  }
}

function validateWireChunk(value: unknown): asserts value is WireChunk {
  if (!isObject(value)) throw new Error('invalid serialized chunk')
  if (!Array.isArray(value.K) || !Array.isArray(value.code)) throw new Error('invalid serialized chunk arrays')
  if (!Array.isArray(value.protos) || !Array.isArray(value.upvalues)) throw new Error('invalid serialized chunk children')
  for (const proto of value.protos) validateWireChunk(proto)
}

export function serializeRegChunk(chunk: RegBytecodeChunk): Uint8Array {
  const payload = encodeChunk(chunk)
  const checksum = fnv1a(JSON.stringify(payload))
  const document: WireDocument = {
    magic: REG_BYTECODE_MAGIC,
    formatVersion: REG_BYTECODE_FORMAT_VERSION,
    checksum,
    payload,
  }
  return new TextEncoder().encode(JSON.stringify(document))
}

export function deserializeRegChunk(serialized: Uint8Array): RegBytecodeChunk {
  let document: WireDocument
  try {
    document = JSON.parse(new TextDecoder().decode(serialized)) as WireDocument
  } catch (error) {
    throw new Error(`invalid serialized bytecode: ${error instanceof Error ? error.message : String(error)}`)
  }
  if (!isObject(document)) throw new Error('invalid serialized bytecode document')
  if (document.magic !== REG_BYTECODE_MAGIC) throw new Error('invalid bytecode magic')
  if (document.formatVersion !== REG_BYTECODE_FORMAT_VERSION) throw new Error(`unsupported bytecode formatVersion: ${String(document.formatVersion)}`)
  if (!Number.isInteger(document.checksum)) throw new Error('invalid bytecode checksum')
  validateWireChunk(document.payload)
  const checksum = fnv1a(JSON.stringify(document.payload))
  if (document.checksum !== checksum) throw new Error('bytecode checksum mismatch')
  return decodeChunk(document.payload)
}

export class BytecodeSerializer {
  serialize(chunk: RegBytecodeChunk): Uint8Array {
    return serializeRegChunk(chunk)
  }

  deserialize(serialized: Uint8Array): RegBytecodeChunk {
    return deserializeRegChunk(serialized)
  }
}
