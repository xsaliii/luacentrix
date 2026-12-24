import test from 'node:test'
import assert from 'node:assert/strict'
import { LuauState } from 'luau-web'
import { resolveShufflePasses, resolveVmLayers, transformSource } from './engine-core'
import { deriveParams } from '../../Centrix-Obfuscator/src/vm/params'

const params = {
  ...deriveParams(1),
  maxVmLayers: 3,
  sizeTierLarge: 256 * 1024,
  sizeTierMedium: 128 * 1024,
  shuffleCapSmall: 1024,
  shuffleCapLarge: 128,
}

async function execute(source: string): Promise<unknown[]> {
  const state = await LuauState.createAsync()
  state.env.set('loadstring', (code: string) => state.loadstring(code, 'dynamic', true), true)
  try { return await state.loadstring(source, 'test', true)() } finally { state.destroy() }
}

test('vm layers never exceed three regardless of request', () => {
  assert.equal(resolveVmLayers(5, 1024, 99, params), 3)
  assert.equal(resolveVmLayers(5, 1024, 12, params), 3)
  assert.equal(resolveVmLayers(5, 1024, 3, params), 3)
  assert.equal(resolveVmLayers(5, 1024, 0, params), 1)
  assert.equal(resolveVmLayers(5, 1024, -4, params), 1)
  assert.equal(resolveVmLayers(5, 1024, undefined, params), 3)
  assert.equal(resolveVmLayers(4, 1024, undefined, params), 2)
  assert.equal(resolveVmLayers(3, 1024, undefined, params), 1)
  assert.equal(resolveVmLayers(2, 1024, undefined, params), 0)
  assert.equal(resolveVmLayers(1, 1024, 12, params), 0)
})

test('vm layers shrink for large sources', () => {
  assert.equal(resolveVmLayers(5, 300 * 1024, 3, params), 1)
  assert.equal(resolveVmLayers(5, 200 * 1024, 3, params), 2)
  assert.equal(resolveVmLayers(5, 300 * 1024, undefined, params), 1)
  assert.equal(resolveVmLayers(5, 200 * 1024, undefined, params), 2)
})

test('shuffle passes stay within zero and 1024', () => {
  assert.equal(resolveShufflePasses(5, 1024, 5000, params), 1024)
  assert.equal(resolveShufflePasses(5, 1024, -10, params), 0)
  assert.equal(resolveShufflePasses(5, 1024, undefined, params), params.shuffleCapSmall)
  assert.equal(resolveShufflePasses(4, 1024, undefined, params), params.shuffleCapSmall)
  assert.equal(resolveShufflePasses(3, 1024, undefined, params), params.shuffleCapLarge)
  assert.equal(resolveShufflePasses(3, 1024, 1024, params), 1024)
  assert.equal(resolveShufflePasses(3, 300 * 1024, 1024, params), params.shuffleCapLarge)
})

test('unseeded runs produce different output each time', async () => {
  const source = 'local x=1 local function f() return x+1 end return f()'
  const first = await transformSource(source, 3, undefined, () => {}, true, undefined, { vmLayers: 1, shufflePasses: 8 })
  const second = await transformSource(source, 3, undefined, () => {}, true, undefined, { vmLayers: 1, shufflePasses: 8 })
  assert.notEqual(first, second)
})

test('seeded runs are reproducible', async () => {
  const source = 'local x=1 local function f() return x+1 end return f()'
  const first = await transformSource(source, 3, 77, () => {}, true, undefined, { vmLayers: 1, shufflePasses: 8 })
  const second = await transformSource(source, 3, 77, () => {}, true, undefined, { vmLayers: 1, shufflePasses: 8 })
  assert.equal(first, second)
})

const smokeCorpus = [
  'return 1 + 2 * 3',
  'local i=0 repeat local done=i>2 i+=1 until done return i',
  'local sum=0 for i=1,10 do if i==3 then continue end sum+=i end return sum',
  'local x=false local function f() return x end return f()',
  'local t={} local function f() t[#t+1]=1 return #t end local a,b=f(),f() return a,b,#t',
  'local ok,err=pcall(function() error("expected",0) end) return ok,err',
  'local a=42 local function f() local x=1 return a+x end return f()',
  'local t=setmetatable({}, {__index=function(_,k) return k end}) return t.hello',
]

test('layered output with requested options executes to the same results', async () => {
  for (const source of smokeCorpus) {
    const expected = await execute(source)
    const output = await transformSource(source, 5, 12345, () => {}, true, undefined, { vmLayers: 3, shufflePasses: 16 })
    assert.deepEqual(await execute(output), expected, source)
  }
})

test('high shuffle settings stay executable within the safety budget', async () => {
  const source = 'local i=0 repeat local done=i>2 i+=1 until done local sum=0 for n=1,5 do sum+=n end return i,sum'
  const expected = await execute(source)
  const output = await transformSource(source, 5, 999, () => {}, true, undefined, { vmLayers: 3, shufflePasses: 64 })
  assert.deepEqual(await execute(output), expected)
})

test('extreme shuffle settings stay executable within the safety budget', async () => {
  const source = 'local i=0 repeat local done=i>2 i+=1 until done local sum=0 for n=1,5 do sum+=n end return i,sum'
  const expected = await execute(source)
  const output = await transformSource(source, 5, 999, () => {}, true, undefined, { vmLayers: 1, shufflePasses: 1024 })
  assert.deepEqual(await execute(output), expected)
})
