import test from 'node:test'
import assert from 'node:assert/strict'
import { LuauState } from 'luau-web'
import { lex } from '../src/lexer/Lexer.js'
import { parseWithErrors } from '../src/parser/Parser.js'
import { regCompile } from '../src/vm/RegCompiler.js'
import { generateVM2 } from '../src/vm/vm2/generator.js'
import { serializeRegChunk } from '../src/vm/BytecodeSerializer.js'
import { lowerRegisterChunkToSemanticIR, validateSemanticIR } from '../src/vm/SemanticIR.js'
import { insertLeadingNOP, remapRegChunkReferences, removeLeadingNOP, type RegFunctionReferenceRemapping } from '../src/vm/ReferenceRemapping.js'
import type { RegBytecodeChunk } from '../src/vm/bytecode.js'

function ast(source: string) {
  const tokens = lex(source)
  assert.deepEqual(tokens.errors, [])
  const parsed = parseWithErrors(tokens.tokens)
  assert.deepEqual(parsed.errors, [])
  return parsed.ast
}

function collect(fn: RegBytecodeChunk, output: RegBytecodeChunk[] = []): RegBytecodeChunk[] {
  output.push(fn)
  for (const proto of fn.protos ?? []) collect(proto, output)
  return output
}

function reverse(length: number): Map<number, number> {
  const map = new Map<number, number>()
  for (let index = 0; index < length; index++) map.set(index, length - 1 - index)
  return map
}

function shiftRegisters(length: number): Map<number, number> {
  const map = new Map<number, number>()
  for (let index = 0; index < length; index++) map.set(index, index + 1)
  return map
}

async function execReturn(source: string): Promise<unknown[]> {
  const state = await LuauState.createAsync()
  try {
    return await state.loadstring(source, 'reference-remapping-return', true)()
  } finally {
    state.destroy()
  }
}

async function run(source: string): Promise<string[]> {
  const state = await LuauState.createAsync()
  const printed: string[] = []
  state.env.set('print', (...args: unknown[]) => printed.push(args.map(String).join(',')), true)
  try {
    await state.loadstring(source, 'reference-remapping', true)()
    return printed
  } finally {
    state.destroy()
  }
}

test('identity remapping preserves canonical serialization', () => {
  const chunk = regCompile(ast('local x=1 local function f() return x+1 end return f(2)'))
  const output = remapRegChunkReferences(chunk, new Map())
  assert.deepEqual(Buffer.from(serializeRegChunk(output)), Buffer.from(serializeRegChunk(chunk)))
})

test('remaps source locations scope metadata and shadowing registers', () => {
  const source = `
    local x=1
    do
      local x=2
      local function f(x)
        local x=x + 1
        return x
      end
    end
    return x
  `
  const chunk = regCompile(ast(source))
  const original = lowerRegisterChunkToSemanticIR(chunk, 'scope.luau', 'module')
  const originalRoot = original.functions[0]!
  const remapping = new Map<RegBytecodeChunk, RegFunctionReferenceRemapping>()
  const shift = shiftRegisters(chunk.maxRegs)
  remapping.set(chunk, { registers: shift })
  const nested = chunk.protos?.[0]
  const nestedShift = nested ? shiftRegisters(nested.maxRegs) : undefined
  if (nested && nestedShift) remapping.set(nested, { registers: nestedShift })

  const remappedChunk = remapRegChunkReferences(chunk, remapping)
  const remapped = lowerRegisterChunkToSemanticIR(remappedChunk, 'scope.luau', 'module')
  validateSemanticIR(remapped)
  const remappedRoot = remapped.functions[0]!
  assert.deepEqual(remappedRoot.sourceLocation, originalRoot.sourceLocation)
  assert.deepEqual(remappedRoot.instructions.map(instruction => instruction.sourceLocation), originalRoot.instructions.map(instruction => instruction.sourceLocation))

  const originalX = originalRoot.scopeSymbols.filter(symbol => symbol.name === 'x' && !symbol.isSynthetic)
  const remappedX = remappedRoot.scopeSymbols.filter(symbol => symbol.name === 'x' && !symbol.isSynthetic)
  assert.equal(remappedX.length, originalX.length)
  for (const before of originalX) {
    const register = shift.get(before.register) ?? before.register
    const after = remappedX.find(symbol => symbol.register === register && symbol.scopeId === before.scopeId)!
    assert.ok(after)
    assert.equal(after.isShadowing, before.isShadowing)
    assert.equal(after.startPc, before.startPc)
    assert.equal(after.endPc, before.endPc)
    assert.equal(after.shadowedRegister, before.shadowedRegister === undefined ? undefined : (shift.get(before.shadowedRegister) ?? before.shadowedRegister))
  }

  if (originalRoot.protos[0] && nestedShift) {
    const originalProto = originalRoot.protos[0]!
    const remappedProto = remappedRoot.protos[0]!
    assert.deepEqual(remappedProto.sourceLocation, originalProto.sourceLocation)
    assert.deepEqual(remappedProto.instructions.map(instruction => instruction.sourceLocation), originalProto.instructions.map(instruction => instruction.sourceLocation))
    const originalParam = originalProto.scopeSymbols.find(symbol => symbol.name === 'x' && symbol.isParameter)
    const remappedParam = remappedProto.scopeSymbols.find(symbol => symbol.name === 'x' && symbol.isParameter)
    if (originalParam && remappedParam) assert.equal(remappedParam.register, nestedShift.get(originalParam.register) ?? originalParam.register)
  }
})

test('safe leading NOP insertion remaps conditional CFG layout without output changes', async () => {
  const source = 'if 1==1 then local x=1 else local x=2 end print(1)'
  const chunk = regCompile(ast(source))
  const originalSerialized = Buffer.from(serializeRegChunk(chunk))
  const originalOutput = generateVM2(chunk, { level: 'max', seed: 4242 })
  const inserted = insertLeadingNOP(chunk)
  const insertedOutput = generateVM2(inserted, { level: 'max', seed: 4242 })
  const removed = removeLeadingNOP(inserted)
  const originalSemantic = lowerRegisterChunkToSemanticIR(chunk)
  const insertedSemantic = lowerRegisterChunkToSemanticIR(inserted)
  validateSemanticIR(insertedSemantic)
  const originalJump = originalSemantic.functions[0]!.instructions.find(instruction => instruction.opcode === 21)!
  const insertedJump = insertedSemantic.functions[0]!.instructions.find(instruction => instruction.opcode === 21)!
  assert.deepEqual(insertedJump.operands[1], originalJump.operands[1])
  const originalConditionalId = (originalSemantic.functions[0]!.instructions.find(instruction => instruction.opcode === 46) ?? originalSemantic.functions[0]!.instructions.find(instruction => instruction.opcode === 22))!.id
  const insertedConditionalId = (insertedSemantic.functions[0]!.instructions.find(instruction => instruction.opcode === 46) ?? insertedSemantic.functions[0]!.instructions.find(instruction => instruction.opcode === 22))!.id
  const originalConditionalBlock = originalSemantic.functions[0]!.basicBlocks.find(block => block.instructionIds.includes(originalConditionalId))!
  const insertedConditionalBlock = insertedSemantic.functions[0]!.basicBlocks.find(block => block.instructionIds.includes(insertedConditionalId))!
  assert.deepEqual(insertedConditionalBlock.successors, originalConditionalBlock.successors)
  const expected = await run(source)
  assert.deepEqual(await run(originalOutput), expected)
  assert.deepEqual(await run(insertedOutput), expected)
  assert.deepEqual(Buffer.from(serializeRegChunk(removed)), originalSerialized)
})

test('scope-aware register constant prototype upvalue remapping preserves native output', async () => {
  const source = `
    local x=1
    local function f()
      local x=2
      return x
    end
    local function capture()
      local value="é"
      return function() return value end
    end
    for i=1,4 do
      if i==2 then continue end
      if i==4 then break end
      print(i,x,f())
    end
    print(x)
    print(capture()() == "é")
  `
  const chunk = regCompile(ast(source))
  const originalOutput = generateVM2(chunk, { level: 'max', seed: 4242 })
  const functions = collect(chunk)
  const remapping = new Map<RegBytecodeChunk, RegFunctionReferenceRemapping>()
  for (const fn of functions) {
    remapping.set(fn, {
      constants: reverse(fn.K.length),
      protos: reverse((fn.protos ?? []).length),
      upvalues: reverse((fn.upvalues ?? []).length),
    })
  }
  remapping.set(chunk, { ...(remapping.get(chunk) ?? {}), registers: shiftRegisters(chunk.maxRegs) })
  const remapped = remapRegChunkReferences(chunk, remapping)
  const remappedOutput = generateVM2(remapped, { level: 'max', seed: 4242 })
  const expected = await run(source)
  assert.deepEqual(await run(originalOutput), expected)
  assert.deepEqual(await run(remappedOutput), expected)
})

test('remaps LOADKX extended constant references', async () => {
  const values = Array.from({ length: 300 }, (_, index) => `"value${index}"`).join(',')
  const source = `local values={${values}} return values[1]`
  const chunk = regCompile(ast(source))
  validateSemanticIR(lowerRegisterChunkToSemanticIR(chunk))
  const originalOutput = generateVM2(chunk, { seed: 4242 })
  const remapped = remapRegChunkReferences(chunk, new Map([[chunk, { constants: reverse(chunk.K.length) }]]))
  const remappedOutput = generateVM2(remapped, { seed: 4242 })
  const expected = await execReturn(source)
  assert.deepEqual(await execReturn(originalOutput), expected)
  assert.deepEqual(await execReturn(remappedOutput), expected)
})

test('recursive nested upvalue sources follow parent register and upvalue renumbering', async () => {
  const source = `
    local a=1
    local b=2
    local function outer()
      return function()
        return a + b
      end
    end
    return outer()()
  `
  const chunk = regCompile(ast(source))
  const originalOutput = generateVM2(chunk, { seed: 1 })
  const remapping = new Map<RegBytecodeChunk, RegFunctionReferenceRemapping>()
  for (const fn of collect(chunk)) {
    remapping.set(fn, { upvalues: reverse((fn.upvalues ?? []).length) })
  }
  remapping.set(chunk, { ...(remapping.get(chunk) ?? {}), registers: shiftRegisters(chunk.maxRegs) })
  const remapped = remapRegChunkReferences(chunk, remapping)
  const remappedOutput = generateVM2(remapped, { seed: 1 })
  const expected = await execReturn(source)
  assert.deepEqual(await execReturn(originalOutput), expected)
  assert.deepEqual(await execReturn(remappedOutput), expected)
})
