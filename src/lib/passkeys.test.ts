import test from 'node:test'
import assert from 'node:assert/strict'
import { fromBytes, toBytes } from './passkeys'

test('base64url helpers round trip without padding', () => {
  const bytes = new Uint8Array([0, 1, 2, 250, 251, 252, 253, 254, 255])
  const encoded = fromBytes(bytes)
  assert.equal(encoded.includes('='), false)
  assert.equal(encoded.includes('+'), false)
  assert.equal(encoded.includes('/'), false)
  assert.deepEqual(Array.from(toBytes(encoded)), Array.from(bytes))
})

test('base64url helpers parse padded and standard input', () => {
  assert.deepEqual(Array.from(toBytes('SGVsbG8td29ybGQ=')), Array.from(new TextEncoder().encode('Hello-world')))
  assert.deepEqual(Array.from(toBytes('SGVsbG8td29ybGQ')), Array.from(new TextEncoder().encode('Hello-world')))
})
