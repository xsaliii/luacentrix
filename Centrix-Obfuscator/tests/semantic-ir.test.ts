import test from 'node:test'
import assert from 'node:assert/strict'
import { lex } from '../src/lexer/Lexer.js'
import { parseWithErrors } from '../src/parser/Parser.js'
import { regCompile } from '../src/vm/RegCompiler.js'
import { lowerRegisterChunkToSemanticIR, validateSemanticIR } from '../src/vm/SemanticIR.js'

function ast(source: string) {
  const tokens = lex(source)
  assert.deepEqual(tokens.errors, [])
  const parsed = parseWithErrors(tokens.tokens)
  assert.deepEqual(parsed.errors, [])
  return parsed.ast
}

test('lowers validated register bytecode into basic-block semantic IR with function relationships', () => {
  const source = 'local function f(x) local y=x+1 return y end local a=f(1) return a'
  const ir = lowerRegisterChunkToSemanticIR(regCompile(ast(source)), 'memory.luau', 'module')
  validateSemanticIR(ir)
  assert.equal(ir.kind, 'luacentrix-register-semantic-ir')
  assert.equal(ir.formatVersion, 2)
  assert.equal(ir.sourceName, 'memory.luau')
  assert.equal(ir.moduleId, 'module')
  assert.equal(ir.functions.length, 1)
  const root = ir.functions[0]!
  assert.ok(root.instructions.length > 0)
  assert.ok(root.basicBlocks.length <= root.instructions.length + 1)
  assert.deepEqual(root.basicBlocks.flatMap(block => block.instructionIds).sort((a, b) => a - b), root.instructions.map(instruction => instruction.id).sort((a, b) => a - b))
  assert.equal(root.basicBlocks.at(-1)!.instructionIds.length, 0)
  assert.equal(root.basicBlocks.at(-1)!.id, root.basicBlocks.length - 1)
  assert.ok(root.protos.length >= 1)
  assert.ok(root.registerRequirements >= root.nParams)
  assert.ok(root.stackRequirements >= 0)
  assert.ok(root.locals.length >= root.registerRequirements)
  assert.ok(root.instructions.some(instruction => instruction.opcode === 34))
  assert.ok(root.instructions.every(instruction => {
    const location = instruction.sourceLocation
    return location !== null &&
      Number.isInteger(location.line) &&
      Number.isInteger(location.column) &&
      Number.isInteger(location.offset) &&
      location.line >= 1 &&
      location.column >= 1 &&
      location.offset >= 0
  }))
  assert.ok(root.protos[0]!.nParams >= 1)
  assert.ok(root.protos[0]!.upvalues === undefined || Array.isArray(root.protos[0]!.upvalues))
  const closureInstructionId = root.instructions.find(instruction => instruction.opcode === 34)!.id
  const closureBlock = root.basicBlocks.find(block => block.instructionIds.includes(closureInstructionId))!
  assert.ok(closureBlock.successors.length >= 1)
})

test('records repeated locals in one declaration with and without initializers', () => {
  for (const source of ['local x=0 local x,x print(x)', 'local x=0 local x,x=1,2 print(x)']) {
    const ir = lowerRegisterChunkToSemanticIR(regCompile(ast(source)))
    validateSemanticIR(ir)
    const symbols = ir.functions[0]!.scopeSymbols.filter(symbol => symbol.name === 'x' && !symbol.isSynthetic)
    assert.equal(symbols.length, 3, source)
    const original = symbols[0]!
    const repeated = symbols.slice(1)
    assert.equal(original.isShadowing, false, source)
    assert.equal(original.shadowedRegister, undefined, source)
    assert.ok(repeated.every(symbol => symbol.isShadowing), source)
    for (let index = 0; index < repeated.length; index++) {
      const expectedShadowedRegister = index === 0 ? original.register : repeated[index - 1]!.register
      assert.equal(repeated[index]!.shadowedRegister, expectedShadowedRegister, source)
    }
    assert.ok(repeated.every(symbol => symbol.scopeId === repeated[0]!.scopeId), source)
    assert.ok(repeated.every(symbol => symbol.startPc === repeated[0]!.startPc), source)
    assert.ok(repeated.every(symbol => symbol.endPc === repeated[0]!.endPc), source)
  }
})

test('records scope shadowing hidden registers params and capture metadata', () => {
  const source = `
    local x=1
    local function f(x)
      local x=x + 1
      return function() return x end
    end
    do
      local x=2
    end
    return x + f(1)()
  `
  const chunk = regCompile(ast(source))
  const ir = lowerRegisterChunkToSemanticIR(chunk, 'scope.luau', 'module')
  validateSemanticIR(ir)
  const root = ir.functions[0]!
  const xSymbols = root.scopeSymbols.filter(symbol => symbol.name === 'x' && !symbol.isSynthetic)
  const outerX = xSymbols.find(symbol => !symbol.isShadowing)!
  const shadowedX = xSymbols.find(symbol => symbol.isShadowing)!
  assert.ok(outerX)
  assert.ok(shadowedX)
  assert.equal(shadowedX.shadowedRegister, outerX.register)
  assert.notEqual(shadowedX.scopeId, outerX.scopeId)
  assert.ok(shadowedX.startPc >= 0)
  assert.ok((shadowedX.endPc ?? shadowedX.startPc) >= shadowedX.startPc)
  assert.ok(xSymbols.some(symbol => symbol.register === outerX.register && symbol.scopeId === outerX.scopeId))

  const proto = root.protos[0]!
  const protoX = proto.scopeSymbols.filter(symbol => symbol.name === 'x' && !symbol.isSynthetic)
  const paramX = protoX.find(symbol => symbol.isParameter)!
  const shadowX = protoX.find(symbol => !symbol.isParameter)!
  assert.ok(paramX)
  assert.ok(shadowX)
  assert.equal(shadowX.isShadowing, true)
  assert.equal(shadowX.shadowedRegister, paramX.register)
  assert.equal(proto.scopeSymbols.some(symbol => symbol.name === 'value'), false)

  const hiddenSource = regCompile(ast('for i=1,3 do local i=i end'))
  const hidden = lowerRegisterChunkToSemanticIR(hiddenSource).functions[0]!.scopeSymbols
  assert.ok(hidden.some(symbol => symbol.isSynthetic && symbol.name.includes('for_i')))
  assert.ok(hidden.some(symbol => symbol.isSynthetic && symbol.name.includes('for_lim')))
  assert.ok(hidden.some(symbol => symbol.isSynthetic && symbol.name.includes('for_step')))
  assert.ok(hidden.some(symbol => !symbol.isSynthetic && symbol.name === 'i' && symbol.isShadowing))
})

test('builds merged basic blocks with remapped control-flow edges', () => {
  const straight = lowerRegisterChunkToSemanticIR(regCompile(ast('local x=1 local y=2 return x'))).functions[0]!
  validateSemanticIR({ kind: 'luacentrix-register-semantic-ir', formatVersion: 2, sourceName: 'memory', moduleId: 'module', globals: [], functions: [straight] })
  const first = straight.basicBlocks[0]!
  assert.ok(first.instructionIds.length > 1)
  assert.deepEqual(first.instructionIds, Array.from({ length: first.instructionIds.length }, (_, index) => index))
  assert.deepEqual(first.successors, [straight.basicBlocks.length - 1])
  const firstConditional = lowerRegisterChunkToSemanticIR(regCompile(ast('if 1==1 then local x=1 else local x=2 end return 0'))).functions[0]!
  assert.ok(firstConditional.basicBlocks[0]!.successors.length === 2)

  const loop = lowerRegisterChunkToSemanticIR(regCompile(ast('for i=1,3 do if i==2 then break end if i==1 then continue end end return 0'))).functions[0]!
  validateSemanticIR({ kind: 'luacentrix-register-semantic-ir', formatVersion: 2, sourceName: 'memory', moduleId: 'module', globals: [], functions: [loop] })
  const forprep = loop.basicBlocks.find(block => block.instructionIds.some(id => loop.instructions[id]!.opcode === 30))!
  const forloop = loop.basicBlocks.find(block => block.instructionIds.some(id => loop.instructions[id]!.opcode === 31))!
  assert.equal(forprep.successors.length, 2)
  assert.ok(forloop.successors.length >= 2)
  const forprepInstruction = loop.instructions.find(instruction => instruction.opcode === 30)!
  const forloopInstruction = loop.instructions.find(instruction => instruction.opcode === 31)!
  const forprepLabel = forprepInstruction.operands[1]!
  const forloopLabel = forloopInstruction.operands[1]!
  assert.equal(forprepLabel.kind, 'label')
  assert.equal(forloopLabel.kind, 'label')
  if (forprepLabel.kind === 'label') assert.ok(forprep.successors.includes(forprepLabel.target))
  if (forloopLabel.kind === 'label') assert.ok(forloop.successors.includes(forloopLabel.target))

  const conditionalJumpId = firstConditional.instructions.find(instruction => instruction.opcode === 21)!.id
  const conditionalJumpBlock = firstConditional.basicBlocks.find(block => block.instructionIds.includes(conditionalJumpId))!
  const conditionalJumpLabel = firstConditional.instructions[conditionalJumpId]!.operands[1]!
  assert.equal(conditionalJumpLabel.kind, 'label')
  if (conditionalJumpLabel.kind === 'label') assert.ok(conditionalJumpBlock.successors.includes(conditionalJumpLabel.target))

  const nested = lowerRegisterChunkToSemanticIR(regCompile(ast('local function f() return 1 end return f()'))).functions[0]!
  assert.equal(nested.protos.length, 1)
  assert.equal(nested.protos[0]!.basicBlocks.at(-1)!.id, nested.protos[0]!.basicBlocks.length - 1)
})

test('rejects invalid CFG instruction coverage and successor references', () => {
  const valid = lowerRegisterChunkToSemanticIR(regCompile(ast('if 1==1 then return 1 end return 0')))
  const root = valid.functions[0]!
  const wrap = (basicBlocks: typeof root.basicBlocks) => ({ ...valid, functions: [{ ...root, basicBlocks }] })
  const nonEmpty = root.basicBlocks.findIndex(block => block.instructionIds.length > 0)
  const duplicate = root.basicBlocks.map((block, index) => index === nonEmpty + 1 ? { ...block, instructionIds: [root.basicBlocks[nonEmpty]!.instructionIds[0]!] } : block)
  assert.throws(() => validateSemanticIR(wrap(duplicate)), /instruction/)
  const unreferenced = root.basicBlocks.map((block, index) => index === nonEmpty ? { ...block, instructionIds: block.instructionIds.slice(1) } : block)
  assert.throws(() => validateSemanticIR(wrap(unreferenced)), /instruction|blocks/)
  const outOfRange = root.basicBlocks.map((block, index) => index === nonEmpty ? { ...block, successors: [root.basicBlocks.length] } : block)
  assert.throws(() => validateSemanticIR(wrap(outOfRange)), /successor/)
  const wrongBlockId = root.basicBlocks.map((block, index) => index === nonEmpty ? { ...block, id: -1 } : block)
  assert.throws(() => validateSemanticIR(wrap(wrongBlockId)), /block id/)
})

test('rejects out-of-range jump labels', () => {
  const valid = lowerRegisterChunkToSemanticIR(regCompile(ast('if 1==1 then return 1 end return 0')))
  const root = valid.functions[0]!
  const jumpIndex = root.instructions.findIndex(instruction => instruction.opcode === 21)
  assert.ok(jumpIndex >= 0)
  const instructions = root.instructions.map((instruction, index) => index === jumpIndex ? {
    ...instruction,
    operands: instruction.operands.map((operand, operandIdx) => operandIdx === 1 ? { kind: 'label' as const, target: root.basicBlocks.length } : operand),
  } : instruction)
  assert.throws(() => validateSemanticIR({ ...valid, functions: [{ ...root, instructions }] }), /label reference/)
})

test('rejects invalid semantic operand references', () => {
  const valid = lowerRegisterChunkToSemanticIR(regCompile(ast('local function f(x) return x+1 end return f(1)')))
  const root = valid.functions[0]!
  const wrapRoot = (instructions: typeof root.instructions) => ({ ...valid, functions: [{ ...root, instructions }] })
  const replaceOperand = (instructionIndex: number, operandIndex: number, replace: (operand: typeof root.instructions[number]['operands'][number]) => typeof root.instructions[number]['operands'][number]) =>
    root.instructions.map((instruction, index) => index === instructionIndex ? { ...instruction, operands: instruction.operands.map((operand, operandIdx) => operandIdx === operandIndex ? replace(operand) : operand) } : instruction)

  const registerIndex = root.instructions.findIndex(instruction => instruction.operands.some(operand => operand.kind === 'register'))
  const registerOperandIndex = root.instructions[registerIndex]!.operands.findIndex(operand => operand.kind === 'register')
  assert.throws(() => validateSemanticIR(wrapRoot(replaceOperand(registerIndex, registerOperandIndex, () => ({ kind: 'register', index: root.registerRequirements })))), /register reference/)

  const constantIndex = root.instructions.findIndex(instruction => instruction.operands.some(operand => operand.kind === 'constant'))
  const constantOperandIndex = root.instructions[constantIndex]!.operands.findIndex(operand => operand.kind === 'constant')
  assert.throws(() => validateSemanticIR(wrapRoot(replaceOperand(constantIndex, constantOperandIndex, () => ({ kind: 'constant', index: root.constants.length })))), /constant reference/)

  const closureIndex = root.instructions.findIndex(instruction => instruction.opcode === 34)
  assert.throws(() => validateSemanticIR(wrapRoot(replaceOperand(closureIndex, 1, () => ({ kind: 'prototype', index: root.protos.length })))), /prototype reference/)

  const labelIndex = root.instructions.findIndex(instruction => instruction.opcode === 21)
  if (labelIndex >= 0) assert.throws(() => validateSemanticIR(wrapRoot(replaceOperand(labelIndex, 1, () => ({ kind: 'label', target: root.basicBlocks.length })))), /label reference/)

  assert.throws(() => validateSemanticIR(wrapRoot(root.instructions.map((instruction, index) => index === 0 ? { ...instruction, operands: instruction.operands.slice(1) } : instruction))), /operands/)

  const nestedValid = lowerRegisterChunkToSemanticIR(regCompile(ast('local x=1 local function f() return x end return f()')))
  const proto = nestedValid.functions[0]!.protos[0]!
  const upvalueIndex = proto.instructions.findIndex(instruction => instruction.opcode === 37)
  assert.ok(upvalueIndex >= 0)
  const invalidProtoInstructions = proto.instructions.map((instruction, index) => index === upvalueIndex ? { ...instruction, operands: instruction.operands.map((operand, operandIdx) => operandIdx === 1 ? { kind: 'upvalue' as const, index: proto.upvalues?.length ?? 0 } : operand) } : instruction)
  assert.throws(() => validateSemanticIR({ ...nestedValid, functions: [{ ...nestedValid.functions[0]!, protos: [{ ...proto, instructions: invalidProtoInstructions }] }] }), /upvalue reference/)
})

test('preserves accurate nested source locations', () => {
  const source = 'local x=1\nlocal function f(a)\n  local y=a+1\n  return y\nend\nreturn f(x)'
  const ir = lowerRegisterChunkToSemanticIR(regCompile(ast(source)), 'locations.luau', 'module')
  validateSemanticIR(ir)
  const root = ir.functions[0]!
  const proto = root.protos[0]!
  assert.ok(proto.sourceLocation)
  assert.equal(proto.sourceLocation.line, 2)
  const add = proto.instructions.find(instruction => instruction.opcode === 10)
  assert.ok(add?.sourceLocation)
  const location = add.sourceLocation
  assert.equal(location.line, 3)
  assert.equal(source.slice(location.offset, location.offset + 3), 'a+1')
  assert.equal(source.split('\n')[location.line - 1]!.slice(location.column - 1, location.column + 2), 'a+1')
})

test('rejects invalid instruction, block, operand, and format data', () => {
  const valid = lowerRegisterChunkToSemanticIR(regCompile(ast('if 1==1 then return 1 end return 0')))
  const invalidOpcode = { ...valid, functions: [{ ...valid.functions[0]!, instructions: valid.functions[0]!.instructions.map((instruction, index) => index === 0 ? { ...instruction, opcode: Number.NaN } : instruction) }] }
  assert.throws(() => validateSemanticIR(invalidOpcode), /opcode/)
  const invalidOperand = { ...valid, functions: [{ ...valid.functions[0]!, instructions: valid.functions[0]!.instructions.map((instruction, index) => index === 0 ? { ...instruction, a: 1.5 } : instruction) }] }
  assert.throws(() => validateSemanticIR(invalidOperand), /operand/)
  const invalidBlock = { ...valid, functions: [{ ...valid.functions[0]!, basicBlocks: valid.functions[0]!.basicBlocks.map((block, index) => index === 0 ? { ...block, successors: [-1] } : block) }] }
  assert.throws(() => validateSemanticIR(invalidBlock), /successor/)
  const invalidSourceLocation = { ...valid, functions: [{ ...valid.functions[0]!, sourceLocation: { line: 0, column: 1, offset: 0 } }] }
  assert.throws(() => validateSemanticIR(invalidSourceLocation), /sourceLocation/)
  assert.throws(() => validateSemanticIR({ ...valid, formatVersion: 3 } as never), /format/)
})
