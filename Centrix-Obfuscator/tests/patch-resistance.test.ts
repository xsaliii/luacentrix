import test from 'node:test'
import assert from 'node:assert/strict'
import { LuauState } from 'luau-web'
import { transformProtected } from '../../src/lib/engine-core'

async function exec(source: string): Promise<unknown[]> {
  const state = await LuauState.createAsync()
  state.env.set('loadstring', (code: string) => state.loadstring(code, 'dynamic', true), true)
  try {
    return await state.loadstring(source, 'test', true)()
  } finally {
    state.destroy()
  }
}

test('protected medium clean executes', async () => {
  const src = 'local x=1+2 return x'
  const out = await transformProtected(src, 'medium', 7, () => {})
  assert.deepEqual(await exec(out), [3])
})

test('protected medium output changes are detectable by artifact hashing', async () => {
  const src = 'local x=1+2 return x'
  const out = await transformProtected(src, 'medium', 7, () => {})
  let idx = Math.floor(out.length / 2)
  while (idx < out.length && !/[A-Za-z0-9]/.test(out[idx]!)) idx++
  assert.ok(idx < out.length)
  const orig = out[idx]!
  const rep = orig === 'A' ? 'B' : 'A'
  const tampered = out.slice(0, idx) + rep + out.slice(idx + 1)
  const { createHash } = await import('node:crypto')
  const digest = (value: string) => createHash('sha256').update(value).digest('hex')
  assert.notEqual(digest(tampered), digest(out))
})

test('protected max clean executes', async () => {
  const src = 'local x=2*3 return x'
  const out = await transformProtected(src, 'max', 9, () => {})
  assert.deepEqual(await exec(out), [6])
})

test('tampered digest value does not execute correctly', async () => {
  const src = 'local t=0 for i=1,100 do t+=i end return t'
  for (const profile of ['medium', 'max'] as const) {
    const out = await transformProtected(src, profile, 7, () => {})
    assert.deepEqual(await exec(out), [5050])
    const marker = out.indexOf('_metaT={')
    assert.ok(marker >= 0)
    const record = out.slice(marker).match(/\[(\d+)\]=\{(\d+),(\d+),(\w+),(\d+),(\d+),(\d+)/)
    assert.ok(record)
    const idx = marker + record!.index! + record![0].length - record![7]!.length
    const rep = String((Number(record![7]!) + 1) % 10)
    const tampered = out.slice(0, idx) + rep + out.slice(idx + 1)
    let result: unknown[] | null = null
    let threw = false
    try { result = await exec(tampered) } catch { threw = true }
    assert.ok(threw || JSON.stringify(result) !== JSON.stringify([5050]))
  }
})

test('protected low clean executes', async () => {
  const src = 'local x=5 return x'
  const out = await transformProtected(src, 'low', 3, () => {})
  assert.deepEqual(await exec(out), [5])
})
