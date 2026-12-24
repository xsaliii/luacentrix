import { RegOp, RK_OFFSET, type RegBytecodeChunk } from './bytecode.js'
import { regInstructionContract } from './VMInstructionModel.js'
import { serializeRegChunk, deserializeRegChunk } from './BytecodeSerializer.js'
import {
  getRegFunctionSourceLocation,
  getRegInstructionSourceLocations,
  getRegScopeSymbols,
  setRegFunctionSourceLocation,
  setRegInstructionSourceLocations,
  setRegScopeSymbols,
} from './RegCompiler.js'

export type RegFunctionReferenceRemapping = {
  registers?: ReadonlyMap<number, number>
  constants?: ReadonlyMap<number, number>
  protos?: ReadonlyMap<number, number>
  upvalues?: ReadonlyMap<number, number>
  labels?: ReadonlyMap<number, number>
}

export type RegReferenceRemapping = ReadonlyMap<RegBytecodeChunk, RegFunctionReferenceRemapping>

function remapIndex(map: ReadonlyMap<number, number> | undefined, index: number): number {
  return map?.get(index) ?? index
}

function reorder<T>(values: readonly T[], map: ReadonlyMap<number, number> | undefined): T[] {
  if (!map) return [...values]
  const result = new Array<T>(values.length)
  for (let index = 0; index < values.length; index++) result[remapIndex(map, index)] = values[index]!
  return result
}

function remapRegisterOrConstant(value: number, remapping: RegFunctionReferenceRemapping): number {
  if (value < RK_OFFSET) return remapIndex(remapping.registers, value)
  return RK_OFFSET + remapIndex(remapping.constants, value - RK_OFFSET)
}

function copyRemappedMetadata(original: RegBytecodeChunk, output: RegBytecodeChunk, registers: ReadonlyMap<number, number> | undefined): void {
  const sourceLocations = getRegInstructionSourceLocations(original)
  while (sourceLocations.length < output.nInstructions) sourceLocations.push(null)
  setRegInstructionSourceLocations(output, sourceLocations.slice(0, output.nInstructions).map(location => location ? { ...location } : null))

  const functionLocation = getRegFunctionSourceLocation(original)
  setRegFunctionSourceLocation(output, functionLocation ? { ...functionLocation } : null)

  setRegScopeSymbols(output, getRegScopeSymbols(original).map(symbol => ({
    ...symbol,
    register: remapIndex(registers, symbol.register),
    shadowedRegister: symbol.shadowedRegister === undefined ? undefined : remapIndex(registers, symbol.shadowedRegister),
  })))
}

function remapFunction(
  chunk: RegBytecodeChunk,
  remappingFor: RegReferenceRemapping,
  parentRemapping?: RegFunctionReferenceRemapping,
): RegBytecodeChunk {
  const remapping = remappingFor.get(chunk) ?? {}
  const sourceInstructions: number[][] = []
  for (let pc = 0; pc < chunk.nInstructions; pc++) {
    const offset = pc * 4
    sourceInstructions.push([
      chunk.code[offset] ?? RegOp.NOP,
      chunk.code[offset + 1] ?? 0,
      chunk.code[offset + 2] ?? 0,
      chunk.code[offset + 3] ?? 0,
    ])
  }

  const code: number[] = []
  for (let pc = 0; pc < sourceInstructions.length; pc++) {
    const instruction = sourceInstructions[pc]!.slice()
    const op = instruction[0]! as RegOp
    const contract = regInstructionContract(op)
    let a = instruction[1]!
    let b = instruction[2]!
    let c = instruction[3]!

    if (contract.a === 'register') a = remapIndex(remapping.registers, a)
    if (contract.b === 'register') b = remapIndex(remapping.registers, b)
    else if (contract.b === 'register-or-constant') b = remapRegisterOrConstant(b, remapping)
    else if (contract.b === 'constant') b = remapIndex(remapping.constants, b)
    else if (contract.b === 'prototype') b = remapIndex(remapping.protos, b)
    else if (contract.b === 'upvalue') b = remapIndex(remapping.upvalues, b)
    else if (contract.b === 'label') {
      const target = pc + 1 + b
      const remappedTarget = remapIndex(remapping.labels, target)
      b = remappedTarget - pc - 1
    }
    if (contract.c === 'register') c = remapIndex(remapping.registers, c)
    else if (contract.c === 'register-or-constant') c = remapRegisterOrConstant(c, remapping)

    if (op === RegOp.EXTRAARG && pc > 0 && sourceInstructions[pc - 1]![0] === RegOp.LOADKX) {
      a = remapIndex(remapping.constants, a)
    } else if (op === RegOp.EXTRAARG && pc > 0 && sourceInstructions[pc - 1]![0] === RegOp.SDF_R) {
      a = remapRegisterOrConstant(a, remapping)
      b = remapRegisterOrConstant(b, remapping)
      c = remapIndex(remapping.registers, c)
    } else if (op === RegOp.EXTRAARG && pc > 0 && sourceInstructions[pc - 1]![0] === RegOp.DOT3) {
      a = remapRegisterOrConstant(a, remapping)
      b = remapRegisterOrConstant(b, remapping)
      c = remapRegisterOrConstant(c, remapping)
    } else if (op === RegOp.EXTRAARG && pc > 1 && sourceInstructions[pc - 1]![0] === RegOp.EXTRAARG && sourceInstructions[pc - 2]![0] === RegOp.DOT3) {
      a = remapRegisterOrConstant(a, remapping)
    }

    code.push(op, a, b, c)
  }

  let outputMaxRegs = chunk.maxRegs
  for (const register of remapping.registers?.values() ?? []) outputMaxRegs = Math.max(outputMaxRegs, register + 1)

  const protos = reorder((chunk.protos ?? []).map(proto => remapFunction(proto, remappingFor, remapping)), remapping.protos)
  const upvalueSources = (chunk.upvalues ?? []).map(([kind, index]) => {
    if (kind === 1) return [kind, remapIndex(parentRemapping?.registers, index)] as [number, number]
    return [kind, remapIndex(parentRemapping?.upvalues, index)] as [number, number]
  })
  const upvalues = reorder(upvalueSources, remapping.upvalues)

  const output: RegBytecodeChunk = {
    ...chunk,
    K: reorder(chunk.K, remapping.constants),
    code,
    protos,
    upvalues,
    maxRegs: outputMaxRegs,
  }
  copyRemappedMetadata(chunk, output, remapping.registers)
  return output
}

export function remapRegChunkReferences(chunk: RegBytecodeChunk, remapping: RegReferenceRemapping): RegBytecodeChunk {
  const output = remapFunction(chunk, remapping)
  deserializeRegChunk(serializeRegChunk(output))
  return output
}

export function insertLeadingNOP(chunk: RegBytecodeChunk): RegBytecodeChunk {
  deserializeRegChunk(serializeRegChunk(chunk))
  const output: RegBytecodeChunk = {
    ...chunk,
    code: [RegOp.NOP, 0, 0, 0, ...chunk.code],
    nInstructions: chunk.nInstructions + 1,
  }
  deserializeRegChunk(serializeRegChunk(output))
  return output
}

export function removeLeadingNOP(chunk: RegBytecodeChunk): RegBytecodeChunk {
  deserializeRegChunk(serializeRegChunk(chunk))
  if (chunk.code[0] !== RegOp.NOP || chunk.code[1] !== 0 || chunk.code[2] !== 0 || chunk.code[3] !== 0) throw new Error('missing leading NOP')
  const output: RegBytecodeChunk = {
    ...chunk,
    code: chunk.code.slice(4),
    nInstructions: chunk.nInstructions - 1,
  }
  deserializeRegChunk(serializeRegChunk(output))
  return output
}
