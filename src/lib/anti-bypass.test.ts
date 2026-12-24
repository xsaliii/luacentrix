import test from 'node:test'
import assert from 'node:assert/strict'
import { detectTampering, isTampered, checkTimerAcceleration } from './antiBypass'

const g = globalThis as unknown as Record<string, unknown>

test('clean environment reports no tampering', () => {
  const findings = detectTampering()
  assert.equal(isTampered(findings), false, JSON.stringify(findings))
})

test('strong findings trigger immediately, weak findings need two', () => {
  assert.equal(isTampered({ strong: ['fetch'], weak: [] }), true)
  assert.equal(isTampered({ strong: [], weak: ['array-push'] }), false)
  assert.equal(isTampered({ strong: [], weak: ['array-push', 'manager-script'] }), true)
  assert.equal(isTampered({ strong: [], weak: [] }), false)
})

test('two weak signals trigger, one does not', () => {
  const originalPush = Array.prototype.push
  const originalForEach = Array.prototype.forEach
  Array.prototype.push = function (...args: unknown[]) { return Reflect.apply(originalPush, this, args) as number }
  try {
    const oneWeak = detectTampering()
    assert.equal(isTampered(oneWeak), false, JSON.stringify(oneWeak))
    Array.prototype.forEach = function (...args: unknown[]) { return Reflect.apply(originalForEach, this, args) }
    const twoWeak = detectTampering()
    assert.equal(isTampered(twoWeak), true, JSON.stringify(twoWeak))
  } finally {
    Array.prototype.push = originalPush
    Array.prototype.forEach = originalForEach
  }
})

test('normal timers are not accelerated', async () => {
  assert.equal(await checkTimerAcceleration(120), false)
})
