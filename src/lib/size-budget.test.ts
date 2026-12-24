import test from 'node:test'
import assert from 'node:assert/strict'
import { transformSource, transformProtected } from './engine-core'

const samples = [
  'return 1',
  'local x=0 for i=1,20 do x=x+i end return x',
  'local function f(n) if n<=1 then return n end return f(n-1)+f(n-2) end return f(10)',
]

test('size budgets protected profiles', async () => {
  for (const src of samples) {
    const srcBytes = Buffer.byteLength(src, 'utf8')
    for (const profile of ['low', 'medium', 'max'] as const) {
      const out = await transformProtected(src, profile, 123, () => {})
      const outBytes = Buffer.byteLength(out, 'utf8')
      const limit = profile === 'low' ? Math.max(4096, srcBytes * 40) : profile === 'medium' ? Math.max(65536, srcBytes * 800) : Math.max(131072, srcBytes * 1200)
      assert.ok(outBytes <= limit, `${profile} output ${outBytes} exceeds ${limit} for ${srcBytes}`)
    }
  }
})

test('size budgets stack levels', async () => {
  for (const src of samples) {
    const srcBytes = Buffer.byteLength(src, 'utf8')
    for (const level of [1, 3, 5] as const) {
      const out = await transformSource(src, level, 123, () => {}, true, undefined, { vmLayers: level >= 3 ? 1 : 0, shufflePasses: level >= 3 ? 2 : 0 })
      const outBytes = Buffer.byteLength(out, 'utf8')
      const limit = level === 1 ? Math.max(8192, srcBytes * 60) : level === 3 ? Math.max(65536, srcBytes * 1200) : Math.max(262144, srcBytes * 3000)
      assert.ok(outBytes <= limit, `level${level} output ${outBytes} exceeds ${limit} for ${srcBytes}`)
    }
  }
})
