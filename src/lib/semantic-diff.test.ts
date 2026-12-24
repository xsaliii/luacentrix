import test from 'node:test'
import assert from 'node:assert/strict'
import { LuauState } from 'luau-web'
import { transformSource, transformProtected, transformProtectedStack } from './engine-core'

const corpus = [
  'return 1 + 2 * 3',
  'local a,b,c=1,2,3; return a+b*c',
  'local x=0; for i=1,20 do x=x+i end; return x',
  'local t={5,4,3}; table.sort(t); return t[1],t[2],t[3]',
  'local function f(a,...) return a,select("#",...),... end; return f(1,2,nil,4)',
  'local t=setmetatable({},{__index=function(_,k) return k*2 end}); return t[3],t[5]',
  'local t=setmetatable({},{__add=function(a,b) return a.v+b.v end}); local a=setmetatable({v=2},getmetatable(t)); local b=setmetatable({v=5},getmetatable(t)); return a+b',
  'local ok,err=pcall(function() error("x",0) end); return ok,err',
  'local x=0; local f=function() x=x+1; return x end; return f(),f(),f()',
  'local a={1,2,3}; return #a,a[1],a[2],a[3]',
  'local s="ab\\99"; return #s,string.byte(s,3)',
  'for i=1,5 do if i==3 then break end end; local x=0; for i=1,5 do if i%2==0 then continue end x=x+i end; return x',
  'local function g() return 1,2,3 end; local a,b,c,d=0,g(); return a,b,c,d',
  'local t={a=1}; t.b=t.a+2; return t.a,t.b',
  'local x=1; do local x=2; x=x+1 end; return x',
  'return type({}),type(1),type(""),type(true),type(nil),type(function() end)',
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
  test(`semantic stack level3 case ${i + 1}`, async () => {
    const expected = await exec(src)
    for (const seed of [1, 1337, 2147483647]) {
      const out = await transformSource(src, 3, seed, () => {}, true, undefined, { vmLayers: 1, shufflePasses: 4 })
      assert.deepEqual(await exec(out), expected)
    }
  })
  test(`semantic protected medium case ${i + 1}`, async () => {
    const expected = await exec(src)
    for (const seed of [7, 99]) {
      const out = await transformProtected(src, 'medium', seed, () => {})
      assert.deepEqual(await exec(out), expected)
    }
  })
  test(`semantic protected max case ${i + 1}`, async () => {
    const expected = await exec(src)
    const out = await transformProtected(src, 'max', 42, () => {})
    assert.deepEqual(await exec(out), expected)
  })
  test(`semantic protected low case ${i + 1}`, async () => {
    const expected = await exec(src)
    const out = await transformProtected(src, 'low', 13, () => {})
    assert.deepEqual(await exec(out), expected)
  })
}