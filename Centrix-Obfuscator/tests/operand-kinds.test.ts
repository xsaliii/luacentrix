import test from 'node:test'
import assert from 'node:assert/strict'
import { remapRK } from '../src/vm/vm2/generator'
import { RegOp } from '../src/vm/bytecode'

const to = 1000
const rk = (index: number): number => index + 256

test('remapRK shifts only RK operand slots', () => {
  assert.deepEqual(remapRK([RegOp.GETTABLE as number, 5, 400, rk(3)], to), [RegOp.GETTABLE as number, 5, 400, rk(3) - 256 + to])
  assert.deepEqual(remapRK([RegOp.SELF as number, 5, 400, rk(3)], to), [RegOp.SELF as number, 5, 400, rk(3) - 256 + to])
  assert.deepEqual(remapRK([RegOp.ADD as number, 5, 400, rk(3)], to), [RegOp.ADD as number, 5, 400 - 256 + to, rk(3) - 256 + to])
  assert.deepEqual(remapRK([RegOp.SETTABLE as number, 5, 400, rk(3)], to), [RegOp.SETTABLE as number, 5, 400 - 256 + to, rk(3) - 256 + to])
})

test('remapRK leaves registers and direct K indices alone', () => {
  assert.deepEqual(remapRK([RegOp.MOVE as number, 5, 400, 0], to), [RegOp.MOVE as number, 5, 400, 0])
  assert.deepEqual(remapRK([RegOp.LOADK as number, 5, 400, 0], to), [RegOp.LOADK as number, 5, 400, 0])
  assert.deepEqual(remapRK([RegOp.GETGLOBAL as number, 5, 400, 0], to), [RegOp.GETGLOBAL as number, 5, 400, 0])
  assert.deepEqual(remapRK([RegOp.CONCAT as number, 5, 400, 401], to), [RegOp.CONCAT as number, 5, 400, 401])
})
