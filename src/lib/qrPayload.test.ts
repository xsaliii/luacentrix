import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { isQrSessionId, parseQrSignInPayload } from './qrPayload'

const origin = 'https://luacentrix.example'
const sessionId = `qr_${'a1'.repeat(24)}`

describe('parseQrSignInPayload', () => {
  it('accepts a sign-in link on the same origin', () => {
    assert.equal(parseQrSignInPayload(`${origin}/qr-login?session=${sessionId}`, origin), sessionId)
  })

  it('accepts a relative sign-in link', () => {
    assert.equal(parseQrSignInPayload(`/qr-login?session=${sessionId}`, origin), sessionId)
  })

  it('rejects links on another origin', () => {
    assert.equal(parseQrSignInPayload(`https://evil.example/qr-login?session=${sessionId}`, origin), null)
  })

  it('rejects other paths on the same origin', () => {
    assert.equal(parseQrSignInPayload(`${origin}/login?session=${sessionId}`, origin), null)
    assert.equal(parseQrSignInPayload(`${origin}/qr-login/extra?session=${sessionId}`, origin), null)
  })

  it('rejects missing or malformed session ids', () => {
    assert.equal(parseQrSignInPayload(`${origin}/qr-login`, origin), null)
    assert.equal(parseQrSignInPayload(`${origin}/qr-login?session=qr_short`, origin), null)
    assert.equal(parseQrSignInPayload(`${origin}/qr-login?session=${sessionId.slice(0, -1)}`, origin), null)
    assert.equal(isQrSessionId(sessionId), true)
    assert.equal(isQrSessionId('not-a-session'), false)
  })

  it('rejects arbitrary scanned text', () => {
    assert.equal(parseQrSignInPayload('WIFI:T:WPA;S:home;P:secret;;', origin), null)
    assert.equal(parseQrSignInPayload('https://example.com/somewhere', origin), null)
    assert.equal(parseQrSignInPayload('', origin), null)
  })
})
