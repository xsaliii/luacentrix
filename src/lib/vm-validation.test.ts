import test from 'node:test'
import assert from 'node:assert/strict'
import { LuauState } from 'luau-web'
import { transformSource } from './engine-core'

for (const source of [
  'return 7',
  'local x=false local function f() return x end return f()',
  'local t={} local i=1 i,t[i]=2,10 return t[1],t[2]',
  'local function f() return 1,nil,3 end return f()',
  'local x=0 for i=1,5 do x+=i end return x',
]) {
  test(`single VM equivalence: ${source}`, async () => {
    const state = await LuauState.createAsync()
    state.env.set('loadstring', (code: string) => state.loadstring(code, 'dynamic', true), true)
    try {
      const expected = await state.loadstring(source, 'original', true)()
      for (const seed of [1, 42, 99]) {
        const output = await transformSource(source, 3, seed, () => {}, true)
        assert.deepEqual(await state.loadstring(output, 'virtualized', true)(), expected)
      }
    } finally { state.destroy() }
  })
}
