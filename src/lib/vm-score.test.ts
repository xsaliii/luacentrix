import test from 'node:test'
import assert from 'node:assert/strict'
import { deriveParams } from '../../Centrix-Obfuscator/src/vm/params'
import { transformProtected } from './engine-core'

const source = 'local x=0 for i=1,20 do x+=i end return x'

test('deriveParams is deterministic and bounded', () => {
  const a = deriveParams(4242)
  const b = deriveParams(4242)
  assert.deepEqual(a, b)
  assert.ok(a.vmLayerBudget >= 1 && a.vmLayerBudget <= 2)
  assert.ok(a.fakeHandlerCount >= 2 && a.fakeHandlerCount <= 6)
  assert.ok(a.guardPhase >= 0 && a.guardPhase <= 15)
  assert.ok(a.opaquePadMax > a.opaquePadMin)
  assert.ok(a.maxOutputBytes >= 6 * 1024 * 1024)
  assert.ok(a.digestRotate >= 3 && a.digestRotate <= 15)
  assert.equal(a.verifierMode, 'register')
})

test('seeded protected output is reproducible', async () => {
  const a = await transformProtected(source, 'medium', 991, () => {})
  const b = await transformProtected(source, 'medium', 991, () => {})
  assert.equal(a, b)
})

test('unseeded protected output differs', async () => {
  const a = await transformProtected(source, 'medium', undefined, () => {})
  const b = await transformProtected(source, 'medium', undefined, () => {})
  assert.notEqual(a, b)
})

test('invalid source is rejected without output', async () => {
  await assert.rejects(() => transformProtected('local =', 'medium', 12, () => {}))
})

test('protected output carries no product marker', async () => {
  const output = await transformProtected('return "payload"', 'max', 77, () => {})
  for (const marker of ['LUACENTRIX', 'LuaCentrix', 'CANARY', 'DIGEST', 'GUARD']) assert.ok(!output.includes(marker))
})
