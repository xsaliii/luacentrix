import test from 'node:test'
import assert from 'node:assert/strict'

async function key(secret: string): Promise<CryptoKey> {
  const material = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(secret))
  return crypto.subtle.importKey('raw', material, 'AES-GCM', false, ['encrypt', 'decrypt'])
}

async function encrypt(value: string, secret: string): Promise<string> {
  if (!value) return ''
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await key(secret), new TextEncoder().encode(value))
  return `${Buffer.from(iv).toString('base64')}.${Buffer.from(data).toString('base64')}`
}

async function decrypt(value: string, secret: string): Promise<string> {
  if (!value) return ''
  const [iv, data] = value.split('.')
  if (!iv || !data) return ''
  try {
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: Buffer.from(iv, 'base64') }, await key(secret), Buffer.from(data, 'base64'))
    return new TextDecoder().decode(plain)
  } catch { return '' }
}

test('credential encryption round trips with the correct key', async () => {
  const secret = 'operator-encryption-key'
  const token = 'lootlabs_creator_token_secret_123'
  const encrypted = await encrypt(token, secret)
  assert.notEqual(encrypted, token)
  assert.match(encrypted, /^[A-Za-z0-9+/]+=*\.[A-Za-z0-9+/]+=*$/)
  assert.equal(await decrypt(encrypted, secret), token)
})

test('credentials cannot be decrypted with the wrong key', async () => {
  const encrypted = await encrypt('secret-token', 'correct-key')
  assert.equal(await decrypt(encrypted, 'wrong-key'), '')
})

test('two encryptions of the same value differ', async () => {
  const a = await encrypt('same', 'key')
  const b = await encrypt('same', 'key')
  assert.notEqual(a, b)
})

test('empty values stay empty', async () => {
  assert.equal(await encrypt('', 'key'), '')
  assert.equal(await decrypt('', 'key'), '')
})
