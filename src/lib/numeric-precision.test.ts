import test from 'node:test'
import assert from 'node:assert/strict'
import { LuauState } from 'luau-web'
import { transformProtected } from './engine-core'

async function execute(source: string): Promise<unknown[]> {
  const state = await LuauState.createAsync()
  try {
    return await state.loadstring(source, 'numeric-precision', true)()
  } finally {
    state.destroy()
  }
}

for (const literal of [
  '9007199254740900',
  '9007199254740992',
  '4503599627370497',
  '1',
  '1.5',
  '0x1',
  '0b1010',
  '1_000.25',
  '1e-300',
]) {
  for (const profile of ['medium', 'max'] as const) {
    test(`${profile} preserves numeric literal ${literal}`, async () => {
      const source = `return ${literal}`
      const expected = await execute(source)
      const output = await transformProtected(source, profile, 1, () => {})
      assert.deepEqual(await execute(output), expected)
    })
  }
}
