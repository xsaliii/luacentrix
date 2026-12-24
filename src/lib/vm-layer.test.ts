import test from 'node:test'
import assert from 'node:assert/strict'
import { LuauState } from 'luau-web'
import { transformSource } from './engine-core'

for (const level of [4, 5]) {
  test(`${level - 2} VM layers preserve arithmetic and captured values`, async () => {
    const source = 'local x=4 local function f(y) return x+y end return f(3),false'
    const output = await transformSource(source, level, 42, () => {}, true)
    const state = await LuauState.createAsync()
    state.env.set('loadstring', (code: string) => state.loadstring(code, 'dynamic', true), true)
    try {
      assert.deepEqual(await state.loadstring(output, 'nested', true)(), [7, false])
    } finally { state.destroy() }
  })
}
