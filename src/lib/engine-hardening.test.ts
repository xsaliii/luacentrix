import test from 'node:test'
import assert from 'node:assert/strict'
import { LuauState } from 'luau-web'
import { transformProtected } from './engine-core'
import { sha256Hex } from './build-integrity'

const cases = [
  'local t={} local i=1 i,t[i]=2,10 return t[1],t[2]',
  'local x=10 if false then local x=1 elseif x==10 then return x end return 0',
  'local function f() local x=0 return function() x+=1 return x end end local g=f() return g(),g()',
  'return "hello", "a\\nb", "\\255x"',
]

async function run(input: string, setup?: (state: LuauState) => void): Promise<unknown[]> {
  const state = await LuauState.createAsync()
  state.env.set('loadstring', (code: string) => state.loadstring(code, 'dynamic', true), true)
  setup?.(state)
  try { return await state.loadstring(input, 'test', true)() } finally { state.destroy() }
}

for (const profile of ['low', 'medium', 'max'] as const) {
  for (let index = 0; index < cases.length; index++) {
    test(`${profile} profile equivalence ${index + 1}`, async () => {
      const expected = await run(cases[index]!)
      const output = await transformProtected(cases[index]!, profile, 4242 + index, () => {})
      assert.deepEqual(await run(output), expected)
    })
  }
}

test('modified output is detectable by an independently recorded artifact hash', async () => {
  const output = await transformProtected('local x=10 if x==10 then return x end return 0', 'medium', 909, () => {})
  const digest = await sha256Hex(output)
  let idx = Math.floor(output.length / 2)
  while (idx < output.length && !/[A-Za-z0-9]/.test(output[idx]!)) idx++
  assert.ok(idx < output.length)
  const orig = output[idx]!
  const replacement = orig === 'A' ? 'B' : 'A'
  const tampered = output.slice(0, idx) + replacement + output.slice(idx + 1)
  assert.notEqual(await sha256Hex(tampered), digest)
})

test('protected output carries no product watermark or literal guard message', async () => {
  const output = await transformProtected('return "secret payload"', 'max', 77, () => {})
  for (const marker of ['LUACENTRIX', 'LuaCentrix', 'bytecode integrity check failed', 'CANARY', 'DIGEST', 'GUARD']) {
    assert.ok(!output.includes(marker), `unexpected marker: ${marker}`)
  }
})

test('protected output runs in a clean runtime without inspection or hooking APIs', async () => {
  const output = await transformProtected('return 1+1', 'medium', 5150, () => {})
  assert.deepEqual(await run(output), [2])
  for (const marker of ['debug.gethook', 'debug.traceback', 'hookfunction', 'hookmetamethod', 'replaceclosure', 'replacecosure', 'getrawmetatable', 'setrawmetatable']) {
    assert.ok(!output.includes(marker), marker)
  }
})
