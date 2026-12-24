import test from 'node:test'
import assert from 'node:assert/strict'
import { LuauState } from 'luau-web'
import { transformProtected } from './engine-core'

async function execute(input: string, setup?: (state: LuauState) => void): Promise<unknown[]> {
  const state = await LuauState.createAsync()
  state.env.set('loadstring', (code: string) => state.loadstring(code, 'dynamic', true), true)
  setup?.(state)
  try { return await state.loadstring(input, 'test', true)() } finally { state.destroy() }
}

const source = 'local x=0 for i=1,20 do x+=i end return x'

test('standard sandbox policy runs normally in the verification sandbox', async () => {
  const output = await transformProtected(source, 'medium', 777, () => {})
  const expected = await execute(source)
  assert.deepEqual(await execute(output), expected)
})

test('output does not require debug or hooking APIs', async () => {
  const output = await transformProtected(source, 'medium', 778, () => {})
  const expected = await execute(source)
  assert.deepEqual(await execute(output), expected)
  for (const marker of ['debug.gethook', 'debug.traceback', 'hookfunction', 'hookmetamethod', 'getnamecallmethod', 'setnamecallmethod']) {
    assert.ok(!output.includes(marker), marker)
  }
})

test('output runs when hooking globals are merely present', async () => {
  const output = await transformProtected(source, 'medium', 780, () => {})
  const expected = await execute(source)
  assert.deepEqual(await execute(output, state => state.env.set('hookfunction', () => {}, true)), expected)
})

test('output does not inspect environment hooks or traceback signatures', async () => {
  const output = await transformProtected(source, 'medium', 781, () => {})
  const expected = await execute(source)
  assert.deepEqual(await execute(output, state => {
    state.env.set('getfenv', () => state.env, true)
    state.env.set('debug', { traceback: () => 'unluac stack trace', gethook: () => 'clr' }, true)
  }), expected)
})

test('ordinary environment features do not trigger generated checks', async () => {
  const output = await transformProtected(source, 'medium', 783, () => {})
  const expected = await execute(source)
  assert.deepEqual(await execute(output, state => state.env.set('getgenv', () => ({}), true)), expected)
})
