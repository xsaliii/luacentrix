import test from 'node:test'
import assert from 'node:assert/strict'
import { REG_INSTRUCTION_MODEL, regInstructionContract, RegOp } from '../src/vm/VMInstructionModel.js'
import { createRegChunk, regEmit } from '../src/vm/bytecode.js'
import { optimizeRegIR } from '../src/vm/ir-optimize.js'

test('register instruction model has unique contiguous contracts', () => {
  assert.ok(REG_INSTRUCTION_MODEL.length >= RegOp.EXTRAARG + 1)
  const names = new Set<string>()
  for (let opcode = 0; opcode < REG_INSTRUCTION_MODEL.length; opcode++) {
    const contract = regInstructionContract(opcode as RegOp)
    assert.equal(contract.opcode, opcode)
    assert.ok(contract.name.length > 0)
    assert.ok(contract.semanticSummary.length > 0)
    assert.ok(contract.a && contract.b && contract.c)
    assert.ok(contract.controlFlow && contract.errorBehavior && contract.yieldBehavior && contract.memoryBehavior)
    assert.ok(!names.has(contract.name))
    names.add(contract.name)
  }
})

test('core compiler opcodes all have contracts', () => {
  for (let opcode = RegOp.NOP; opcode <= RegOp.EXTRAARG; opcode++) assert.ok(REG_INSTRUCTION_MODEL[opcode])
})

test('IR optimizer preserves LOADNIL with a zero range', () => {
  const chunk = createRegChunk()
  regEmit(chunk, RegOp.LOADNIL, 3, 0, 0)
  assert.equal(optimizeRegIR(chunk), 0)
  assert.deepEqual(chunk.code, [RegOp.LOADNIL, 3, 0, 0])
})
