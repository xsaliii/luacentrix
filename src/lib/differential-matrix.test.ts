import test from 'node:test'
import assert from 'node:assert/strict'
import { LuauState } from 'luau-web'
import { transformSource, transformProtected, transformProtectedStack } from './engine-core'

const corpus = [
  'return 1',
  'local a=1; local b=2; return a+b',
  'local t={1,2,3}; return #t,t[1],t[3]',
  'local function f(x) if x>0 then return x*f(x-1) end return 1 end return f(5)',
  'local ok,err=pcall(function() error("e",0) end) return ok,err',
  'for i=1,10 do end return 10',
  'local x=0; while x<5 do x=x+1 end; return x',
  'local t={a=1}; function t:m(v) self.a=self.a+v return self.a end; return t:m(2)',
  'local a,b,c = (function() return 1,2,3 end)(); return a,b,c',
  'return ({...})[1]',
]

async function exec(source: string): Promise<unknown[]> {
  const state = await LuauState.createAsync()
  state.env.set('loadstring', (code: string) => state.loadstring(code, 'dynamic', true), true)
  try {
    return await state.loadstring(source, 'test', true)()
  } finally {
    state.destroy()
  }
}

for (let i = 0; i < corpus.length; i++) {
  const src = corpus[i]!
  test(`matrix protected low/medium/max ${i + 1}`, async () => {
    const expected = await exec(src)
    for (const profile of ['low', 'medium', 'max'] as const) {
      const out = await transformProtected(src, profile, 7, () => {})
      assert.deepEqual(await exec(out), expected)
    }
  })
  test(`matrix stack levels ${i + 1}`, async () => {
    const expected = await exec(src)
    for (const level of [1, 2, 3, 4, 5]) {
      const out = await transformSource(src, level, 9, () => {}, true, undefined, { vmLayers: Math.min(2, Math.max(0, level - 2)), shufflePasses: 2 })
      assert.deepEqual(await exec(out), expected)
    }
  })
}