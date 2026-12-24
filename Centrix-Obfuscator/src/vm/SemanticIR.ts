import type { Constant, RegBytecodeChunk } from './bytecode.js'
import { RegOp, RK_OFFSET } from './bytecode.js'
import { serializeRegChunk, deserializeRegChunk } from './BytecodeSerializer.js'
import { regInstructionContract, type VMOperandKind } from './VMInstructionModel.js'
import { getRegFunctionSourceLocation, getRegInstructionSourceLocation, getRegScopeSymbols } from './RegCompiler.js'

export type SemanticOperand =
  | { kind: 'register'; index: number }
  | { kind: 'constant'; index: number }
  | { kind: 'register-or-constant'; value: number }
  | { kind: 'immediate'; value: number }
  | { kind: 'label'; target: number }
  | { kind: 'prototype'; index: number }
  | { kind: 'upvalue'; index: number }
  | { kind: 'unused' }

export type SemanticScopeSymbol = {
  name: string
  register: number
  scopeId: number
  isSynthetic: boolean
  isParameter: boolean
  isShadowing: boolean
  shadowedRegister?: number
  startPc: number
  endPc?: number
}

export type SemanticInstruction = {
  id: number
  opcode: RegOp
  a: number
  b: number
  c: number
  operands: readonly SemanticOperand[]
  sourceLocation: SourceLocation | null
}

export type SourceLocation = {
  line: number
  column: number
  offset: number
}

export type SemanticBasicBlock = {
  id: number
  instructionIds: readonly number[]
  successors: readonly number[]
}

export type SemanticFunction = {
  id: number
  constants: readonly Constant[]
  instructions: readonly SemanticInstruction[]
  basicBlocks: readonly SemanticBasicBlock[]
  locals: { register: number; name?: string }[]
  scopeSymbols: SemanticScopeSymbol[]
  upvalues: readonly [number, number][]
  protos: readonly SemanticFunction[]
  registerRequirements: number
  stackRequirements: number
  nParams: number
  isVararg: boolean
  sourceLocation: SourceLocation | null
}

export type SemanticIR = {
  kind: 'luacentrix-register-semantic-ir'
  formatVersion: 2
  sourceName: string
  moduleId: string
  globals: readonly string[]
  functions: readonly SemanticFunction[]
}

function semanticOperand(kind: VMOperandKind, value: number): SemanticOperand {
  if (kind === 'register') return { kind: 'register', index: value }
  if (kind === 'constant') return { kind: 'constant', index: value }
  if (kind === 'register-or-constant') return { kind: 'register-or-constant', value }
  if (kind === 'label') return { kind: 'label', target: value }
  if (kind === 'prototype') return { kind: 'prototype', index: value }
  if (kind === 'upvalue') return { kind: 'upvalue', index: value }
  if (kind === 'unused') return { kind: 'unused' }
  return { kind: 'immediate', value }
}

function buildCFG(instructions: readonly SemanticInstruction[], instructionCount: number): { instructions: SemanticInstruction[]; basicBlocks: SemanticBasicBlock[] } {
  if (instructionCount === 0) return { instructions: [], basicBlocks: [{ id: 0, instructionIds: [], successors: [] }] }
  const leaders = new Set<number>([0])
  for (let pc = 0; pc < instructionCount; pc++) {
    const successors = instructionSuccessors(pc, instructions[pc]!, instructionCount)
    if (successors.length === 1 && successors[0] === pc + 1) continue
    if (pc + 1 < instructionCount) leaders.add(pc + 1)
    for (const target of successors) if (target < instructionCount) leaders.add(target)
  }
  const starts = [...leaders].filter(pc => pc >= 0 && pc < instructionCount).sort((a, b) => a - b)
  const blockOfInstruction = new Array<number>(instructionCount + 1)
  for (let index = 0; index < starts.length; index++) {
    const start = starts[index]!
    const end = starts[index + 1] ?? instructionCount
    for (let pc = start; pc < end; pc++) blockOfInstruction[pc] = index
  }
  const exitId = starts.length
  blockOfInstruction[instructionCount] = exitId
  const blocks: SemanticBasicBlock[] = []
  for (let index = 0; index < starts.length; index++) {
    const start = starts[index]!
    const end = starts[index + 1] ?? instructionCount
    const instructionIds: number[] = []
    for (let pc = start; pc < end; pc++) instructionIds.push(instructions[pc]!.id)
    const successorTargets = instructionSuccessors(end - 1, instructions[end - 1]!, instructionCount)
    const successors = [...new Set(successorTargets.map(target => {
      if (target === instructionCount) return exitId
      return blockOfInstruction[target]!
    }))].sort((a, b) => a - b)
    blocks.push({ id: index, instructionIds, successors })
  }
  blocks.push({ id: exitId, instructionIds: [], successors: [] })

  const remappedInstructions = instructions.map((instruction, pc): SemanticInstruction => {
    if (instruction.opcode !== RegOp.JMP && instruction.opcode !== RegOp.FORPREP && instruction.opcode !== RegOp.FORLOOP) return instruction
    const target = pc + 1 + instruction.b
    const mappedTarget = target === instructionCount ? exitId : blockOfInstruction[target]
    if (mappedTarget === undefined) return instruction
    return {
      ...instruction,
      operands: instruction.operands.map((operand, index): SemanticOperand => {
        if (index !== 1 || operand.kind !== 'label') return operand
        return { kind: 'label', target: mappedTarget }
      }),
    }
  })
  return { instructions: remappedInstructions, basicBlocks: blocks }
}

function checkScopeSymbol(symbol: SemanticScopeSymbol, fn: SemanticFunction): void {
  if (typeof symbol.name !== 'string') throw new Error('invalid scope symbol name')
  if (!Number.isInteger(symbol.register) || symbol.register < 0 || symbol.register >= fn.registerRequirements) throw new Error('invalid scope register')
  if (!Number.isInteger(symbol.scopeId) || symbol.scopeId < 0) throw new Error('invalid scope id')
  if (!Number.isInteger(symbol.startPc) || symbol.startPc < 0) throw new Error('invalid scope startPc')
  if (symbol.endPc !== undefined && (!Number.isInteger(symbol.endPc) || symbol.endPc < symbol.startPc)) throw new Error('invalid scope endPc')
  if (symbol.shadowedRegister !== undefined && (!Number.isInteger(symbol.shadowedRegister) || symbol.shadowedRegister < 0 || symbol.shadowedRegister >= fn.registerRequirements)) throw new Error('invalid shadowedRegister')
  if (symbol.isShadowing !== (symbol.shadowedRegister !== undefined)) throw new Error('invalid shadowing metadata')
  if (typeof symbol.isSynthetic !== 'boolean' || typeof symbol.isParameter !== 'boolean') throw new Error('invalid scope flags')
}

function checkOperand(operand: SemanticOperand, fn: SemanticFunction, blockCount: number): void {
  if (operand.kind === 'unused') return
  if (operand.kind === 'register') {
    if (!Number.isInteger(operand.index) || operand.index < 0 || operand.index >= fn.registerRequirements) throw new Error('invalid register reference')
    return
  }
  if (operand.kind === 'constant') {
    if (!Number.isInteger(operand.index) || operand.index < 0 || operand.index >= fn.constants.length) throw new Error('invalid constant reference')
    return
  }
  if (operand.kind === 'register-or-constant') {
    if (!Number.isInteger(operand.value) || operand.value < 0) throw new Error('invalid register-or-constant reference')
    if (operand.value < RK_OFFSET) {
      if (operand.value >= fn.registerRequirements) throw new Error('invalid register-or-constant reference')
    } else if (operand.value - RK_OFFSET >= fn.constants.length) throw new Error('invalid register-or-constant reference')
    return
  }
  if (operand.kind === 'immediate') {
    if (!Number.isInteger(operand.value)) throw new Error('invalid immediate')
    return
  }
  if (operand.kind === 'label') {
    if (!Number.isInteger(operand.target) || operand.target < 0 || operand.target >= blockCount) throw new Error('invalid label reference')
    return
  }
  if (operand.kind === 'prototype') {
    if (!Number.isInteger(operand.index) || operand.index < 0 || operand.index >= fn.protos.length) throw new Error('invalid prototype reference')
    return
  }
  if (operand.kind === 'upvalue') {
    if (!Number.isInteger(operand.index) || operand.index < 0 || operand.index >= fn.upvalues.length) throw new Error('invalid upvalue reference')
  }
}

function checkSourceLocation(location: SourceLocation): void {
  if (!Number.isInteger(location.line) || !Number.isInteger(location.column) || !Number.isInteger(location.offset)) throw new Error('invalid sourceLocation')
  if (location.line < 1 || location.column < 1 || location.offset < 0) throw new Error('invalid sourceLocation')
}

function instructionSuccessors(pc: number, instruction: SemanticInstruction, instructionCount: number): number[] {
  const next = pc + 1
  const conditional = [next, next + 1].filter(target => target >= 0 && target <= instructionCount)
  const inRange = (target: number) => target >= 0 && target <= instructionCount
  switch (instruction.opcode) {
    case RegOp.JMP:
      return inRange(next + instruction.b) ? [next + instruction.b] : []
    case RegOp.RETURN:
    case RegOp.TAILCALL:
      return [instructionCount]
    case RegOp.LOADBOOL:
      return instruction.c === 0 ? (inRange(next) ? [next] : []) : (inRange(next + 1) ? [next + 1] : [])
    case RegOp.EQ:
    case RegOp.LT:
    case RegOp.LE:
    case RegOp.TEST:
    case RegOp.TESTSET:
    case RegOp.TFORLOOP:
      return conditional
    case RegOp.FORPREP:
    case RegOp.FORLOOP:
      return [next, next + instruction.b].filter(inRange)
    case RegOp.FUSED_TEST_JMP:
    case RegOp.FUSED_EQ_JMP:
    case RegOp.FUSED_LT_JMP:
    case RegOp.FUSED_LE_JMP:
    case RegOp.FUSED_TESTSET_JMP:
    case RegOp.FUSED_GGET:
    case RegOp.FUSED_GGET_CALL:
      return conditional
    case RegOp.FUSED_LOADK_RET:
    case RegOp.FUSED_MOVE_RET:
      return [instructionCount]
    default:
      return inRange(next) ? [next] : []
  }
}

function convertChunk(chunk: RegBytecodeChunk, id: number): SemanticFunction {
  const instructions: SemanticInstruction[] = []
  const instructionCount = chunk.nInstructions
  for (let pc = 0; pc < instructionCount; pc++) {
    const offset = pc * 4
    const a = chunk.code[offset + 1] ?? 0
    const b = chunk.code[offset + 2] ?? 0
    const c = chunk.code[offset + 3] ?? 0
    const opcode = (chunk.code[offset] ?? RegOp.NOP) as RegOp
    const instructionContract = regInstructionContract(opcode)
    instructions.push({
      id: pc,
      opcode,
      a,
      b,
      c,
      operands: [
        semanticOperand(instructionContract.a, a),
        semanticOperand(instructionContract.b, b),
        semanticOperand(instructionContract.c, c),
      ],
      sourceLocation: getRegInstructionSourceLocation(chunk, pc),
    })
  }
  const cfg = buildCFG(instructions, instructionCount)
  return {
    id,
    constants: [...chunk.K],
    instructions: cfg.instructions,
    basicBlocks: cfg.basicBlocks,
    locals: Array.from({ length: chunk.maxRegs }, (_, register) => ({ register })),
    scopeSymbols: getRegScopeSymbols(chunk),
    upvalues: (chunk.upvalues ?? []).map(([kind, index]) => [kind, index]),
    protos: (chunk.protos ?? []).map((proto, protoId) => convertChunk(proto, protoId)),
    registerRequirements: chunk.maxRegs,
    stackRequirements: chunk.maxRegs,
    nParams: chunk.nParams,
    isVararg: chunk.isVararg,
    sourceLocation: getRegFunctionSourceLocation(chunk),
  }
}

export function lowerRegisterChunkToSemanticIR(chunk: RegBytecodeChunk, sourceName = '<memory>', moduleId = 'module'): SemanticIR {
  deserializeRegChunk(serializeRegChunk(chunk))
  const functions = [convertChunk(chunk, 0)]
  const globals = new Set<string>()
  const scanGlobals = (functionNode: SemanticFunction): void => {
    for (const instruction of functionNode.instructions) {
      if (instruction.opcode !== RegOp.GETGLOBAL && instruction.opcode !== RegOp.SETGLOBAL) continue
      const name = functionNode.constants[instruction.b]
      if (typeof name === 'string') globals.add(name)
    }
    for (const proto of functionNode.protos) scanGlobals(proto)
  }
  scanGlobals(functions[0]!)
  return {
    kind: 'luacentrix-register-semantic-ir',
    formatVersion: 2,
    sourceName,
    moduleId,
    globals: [...globals].sort(),
    functions,
  }
}

export function validateSemanticIR(ir: SemanticIR): SemanticIR {
  if (ir.kind !== 'luacentrix-register-semantic-ir' || ir.formatVersion !== 2) throw new Error('invalid SemanticIR format')
  if (typeof ir.sourceName !== 'string' || typeof ir.moduleId !== 'string') throw new Error('SemanticIR module metadata must be strings')
  if (!Array.isArray(ir.functions) || ir.functions.length !== 1) throw new Error('SemanticIR requires one root function')
  const root = ir.functions[0]!
  const checkFunction = (fn: SemanticFunction): void => {
    if (fn.sourceLocation !== null) checkSourceLocation(fn.sourceLocation)
    if (!Number.isInteger(fn.registerRequirements) || fn.registerRequirements < 1) throw new Error('invalid registerRequirements')
    if (!Number.isInteger(fn.stackRequirements) || fn.stackRequirements < 0) throw new Error('invalid stackRequirements')
    if (!Array.isArray(fn.scopeSymbols)) throw new Error('scopeSymbols must be an array')
    for (const symbol of fn.scopeSymbols) checkScopeSymbol(symbol, fn)
    if (!Array.isArray(fn.basicBlocks) || fn.basicBlocks.length === 0) throw new Error('basicBlocks must not be empty')
    const instructionIds = new Set(fn.instructions.map(instruction => instruction.id))
    for (let index = 0; index < fn.instructions.length; index++) {
      const instruction = fn.instructions[index]!
      if (!Number.isInteger(instruction.id)) throw new Error('invalid instruction id')
      if (!Number.isInteger(instruction.opcode)) throw new Error('invalid opcode')
      if (!Number.isInteger(instruction.a) || !Number.isInteger(instruction.b) || !Number.isInteger(instruction.c)) throw new Error('invalid instruction operand')
      if (!Array.isArray(instruction.operands) || instruction.operands.length !== 3) throw new Error('invalid semantic operands')
      for (const operand of instruction.operands) checkOperand(operand, fn, fn.basicBlocks.length)
      if (instruction.opcode === RegOp.EXTRAARG && index > 0 && fn.instructions[index - 1]!.opcode === RegOp.LOADKX) checkOperand({ kind: 'constant', index: instruction.a }, fn, fn.basicBlocks.length)
      if (instruction.sourceLocation !== null) checkSourceLocation(instruction.sourceLocation)
    }
    const assignedInstructionIds = new Set<number>()
    for (let index = 0; index < fn.basicBlocks.length; index++) {
      const block = fn.basicBlocks[index]!
      if (!Number.isInteger(block.id) || block.id !== index) throw new Error('invalid block id')
      for (const id of block.instructionIds) {
        if (!instructionIds.has(id)) throw new Error('dangling instruction reference')
        if (assignedInstructionIds.has(id)) throw new Error('duplicate instruction reference')
        assignedInstructionIds.add(id)
      }
      for (const target of block.successors) {
        if (!Number.isInteger(target) || target < 0 || target >= fn.basicBlocks.length) throw new Error('dangling or invalid block successor')
      }
    }
    for (const instruction of fn.instructions) if (!assignedInstructionIds.has(instruction.id)) throw new Error('unreferenced instruction')
    if (assignedInstructionIds.size !== fn.instructions.length) throw new Error('basicBlocks do not match instructions')
    for (const proto of fn.protos) checkFunction(proto)
  }
  checkFunction(root)
  return ir
}


