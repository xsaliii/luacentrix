import test from 'node:test'
import assert from 'node:assert/strict'
import { REG_INSTRUCTION_MODEL, regInstructionContract, RegOp } from '../src/vm/VMInstructionModel.js'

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
