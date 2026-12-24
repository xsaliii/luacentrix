import test from 'node:test'
import assert from 'node:assert/strict'
import { LuauState } from 'luau-web'
import { emitString, makeStringDecoder, configureStringCodec } from '../src/vm/vm2/constants.js'
import { makeRng } from '../src/vm/rng.js'

async function run(source: string): Promise<unknown[]> {
  const state = await LuauState.createAsync()
  try {
    return await state.loadstring(source, 'string-codec', true)()
  } finally {
    state.destroy()
  }
}

const samples = ['hello world', 'LuaCentrix', 'key_0123456789abcdef', String.fromCharCode(...Array.from({ length: 64 }, (_, index) => 32 + index))]

test('generated string decoder round trips samples', async () => {
  const decoder = makeStringDecoder('dec')
  const rng = makeRng(4242)
  for (const value of samples) {
    const result = await run(`${decoder}\nreturn ${emitString(value, rng, 'dec')}`)
    assert.deepEqual(result, [value])
  }
})

test('inline string decoder round trips samples', async () => {
  const rng = makeRng(99)
  for (const value of samples) {
    const result = await run(`return ${emitString(value, rng)}`)
    assert.deepEqual(result, [value])
  }
})

test('string decoder uses a keyed stream instead of the affine positional formula', () => {
  const decoder = makeStringDecoder('dec')
  assert.equal(decoder.includes('-_j)'), false)
  assert.ok(/_st=\(_st\*/.test(decoder))
  assert.ok(decoder.includes('math.floor(_st/65536)%256'))
})

test('string decoder is polymorphic and seed-derived', () => {
  configureStringCodec(1)
  const a = makeStringDecoder('d1')
  configureStringCodec(7)
  const b = makeStringDecoder('d2')
  assert.notEqual(a, b)
  assert.ok(a.includes('if _m==0'))
  assert.ok(a.includes('elseif _m==2'))
})
