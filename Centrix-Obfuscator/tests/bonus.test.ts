import test from 'node:test'
import assert from 'node:assert/strict'
import { BONUS_FEATURES, shuffledBonus, fullBonus } from '../src/vm/vm2/bonus.js'

test('bonus features list has five discrete features', () => {
  assert.equal(BONUS_FEATURES.length, 5)
})

test('shuffledBonus is deterministic per seed', () => {
  assert.deepEqual(shuffledBonus(1), shuffledBonus(1))
  assert.notDeepEqual(shuffledBonus(1), shuffledBonus(2))
})

test('fullBonus enables all features', () => {
  const b = fullBonus(1)
  assert.ok(b.stackConstructor && b.captureCellClosing && b.operandCapsule && b.circularBufferTransport && b.multiStageWrapper && b.statefulSelection)
  assert.equal(b.order.length, BONUS_FEATURES.length)
})
