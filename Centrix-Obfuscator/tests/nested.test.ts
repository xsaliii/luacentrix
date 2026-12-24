import test from 'node:test'
import assert from 'node:assert/strict'
import { lex } from '../src/lexer/Lexer.js'
import { parseWithErrors } from '../src/parser/Parser.js'
import { regCompile } from '../src/vm/RegCompiler.js'
import { generateVM2, estimateArtifactBytes, chainVM2, nestedVM2 } from '../src/vm/vm2/generator.js'
import { LuauState } from 'luau-web'

function chunkOf(source: string) {
  const tokens = lex(source)
  assert.deepEqual(tokens.errors, [])
  const result = parseWithErrors(tokens.tokens)
  assert.deepEqual(result.errors, [])
  return regCompile(result.ast)
}

test('estimateArtifactBytes scales with layers and is positive', () => {
  const chunk = chunkOf('local x=0 for i=1,10 do x=x+i end return x')
  const l1 = estimateArtifactBytes(chunk, 1)
  const l2 = estimateArtifactBytes(chunk, 2)
  assert.ok(l1 > 0)
  assert.ok(l2 > l1)
  assert.equal(estimateArtifactBytes(chunk, 1), estimateArtifactBytes(chunk, 1))
})

test('chainVM2 clamps layers to 1..3', () => {
  const chunk = chunkOf('return 1+2*3')
  assert.ok(chainVM2(chunk, 0, 1).length > 0)
  assert.ok(chainVM2(chunk, 5, 1).length > 0)
})

test('chainVM2 produces deterministic output', () => {
  const chunk = chunkOf('return 1+2*3')
  assert.equal(chainVM2(chunk, 1, 1), chainVM2(chunk, 1, 1))
  assert.notEqual(chainVM2(chunk, 1, 1), chainVM2(chunk, 1, 2))
})

test('nested VM2 artifact is valid and shuffled', () => {
  const chunk = chunkOf('return 1+2*3')
  const a = generateVM2(chunk, { level: 'max', seed: 1 })
  const b = generateVM2(chunk, { level: 'max', seed: 2 })
  assert.notEqual(a, b)
})

test('nestedVM2 requires distinct seeds', () => {
  const chunk = chunkOf('return 1+2*3')
  assert.throws(() => nestedVM2(chunk, 1, 1, 1))
})

test('nestedVM2 executes inner token-gated runner and matches native', async () => {
  const src = 'local x=0 for i=1,5 do x=x+i end return x'
  const chunk = chunkOf(src)
  const artifact = nestedVM2(chunk, 1, 2, 99)
  assert.ok(!artifact.includes('loadstring'))
  const s = await LuauState.createAsync()
  const r = await s.loadstring(artifact, 'nested', true)()
  assert.deepEqual(r, [15])
  s.destroy()
})
