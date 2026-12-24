import test from 'node:test'
import assert from 'node:assert/strict'
import { LuauState } from 'luau-web'
import { literalBytes, transformSource } from './engine-core'

const corpus = [
  'return 1 + 2 * 3',
  'return - -1',
  'local a=2; local b=3; return a+b',
  'return "a  b", "x\\ny"',
  'return "\\0001", "\\2551", "é", "\\u{1F600}"',
  'return [[\nhello\nworld]]',
  'local i=1 local t={} i,t[i]=2,10 return t[1],t[2]',
  'local function f() return 1,nil,3 end return f()',
  'local function f(...) return select("#",...),... end return f(1,nil,3)',
  'local x=false local function f() return x end return f()',
  'local function f() local x=0 return function() x+=1 return x end end local g=f() return g(),g()',
  'local a=42 local function f() local x=1 return a+x end return f()',
  'local self=3 local t={} function t:m() return self==t end return t:m()',
  'local x=10 if false then local x=1 elseif x==10 then return x end return 0',
  'local i=0 repeat local done=i>2 i+=1 until done return i',
  'local sum=0 for i=1,10 do if i==3 then continue end sum+=i end return sum',
  'local sum=0 for _,v in ipairs({2,3,4}) do sum+=v end return sum',
  'return 0x1f,1.25e2,0b1010',
  'local t=setmetatable({}, {__index=function(_,k) return k end}) return t.hello',
  'local ok,err=pcall(function() error("expected",0) end) return ok,err',
  'local x:number=2 local y=if x>1 then 4 else 5 return y',
  'local a=1 do local a=2 end return a',
  'local t={} local function f() t[#t+1]=1 return #t end local a,b=f(),f() return a,b,#t',
  'local t={10,20} local sum=0 for _,v in t do sum+=v end return sum',
]

async function execute(source: string): Promise<unknown[]> {
  const state = await LuauState.createAsync()
  state.env.set('loadstring', (code: string) => state.loadstring(code, 'dynamic', true), true)
  try { return await state.loadstring(source, 'test', true)() } finally { state.destroy() }
}

for (const level of [1, 2, 3, 4, 5]) {
  for (let index = 0; index < corpus.length; index++) {
    test(`Luau equivalence level ${level} case ${index + 1}`, async () => {
      const expected = await execute(corpus[index])
      for (const seed of [1, 42, 2147483647]) {
        const output = await transformSource(corpus[index], level, seed, () => {}, true, undefined, { vmLayers: Math.min(3, Math.max(0, level - 2)), shufflePasses: Math.min(8, level * 2) })
        assert.deepEqual(await execute(output), expected)
        assert.ok(!output.includes('Clyde'))
      }
    })
  }
}

test('string bytes preserve raw UTF-8 and escaped bytes separately', () => {
  assert.deepEqual(Array.from(literalBytes('"é\\255\\0001"'), c => c.charCodeAt(0)), [195,169,255,0,49])
})

test('reject invalid source without silently emitting output', async () => {
  for (const source of ['local x =', 'return 1 +', 'local x="unterminated', 'return "\\256"']) {
    await assert.rejects(transformSource(source, 1))
  }
  await assert.rejects(transformSource('return 1', 6), /not available/)
  await assert.rejects(transformSource('return 1', 0), /not available/)
  await assert.rejects(transformSource('', 1))
  await assert.rejects(transformSource('x'.repeat(1024 * 1024 + 1), 1))
})

export { corpus, execute }
