import test from 'node:test'
import assert from 'node:assert/strict'
import { lex } from '../src/lexer/Lexer.js'
import { parseWithErrors } from '../src/parser/Parser.js'
import { regCompile } from '../src/vm/RegCompiler.js'
import { generateVM2 } from '../src/vm/vm2/generator.js'

function ast(source: string) {
  const tokens = lex(source)
  assert.deepEqual(tokens.errors, [])
  const result = parseWithErrors(tokens.tokens)
  assert.deepEqual(result.errors, [])
  return result.ast
}

const SOURCE = 'local secret = "plaintext-secret-token" local n=secret .. tostring(123456789) return n, secret'

test('no plaintext source string of length >=8 in artifact', () => {
  const artifact = generateVM2(regCompile(ast(SOURCE)), { level: 'max', seed: 1 })
  const tokens = ['plaintext-secret-token', 'secret', '123456789']
  for (const t of tokens) assert.ok(!artifact.includes(t), `leaked ${t}`)
  assert.ok(artifact.length > 0)
})

test('no loadstring or string.pack/unpack', () => {
  const artifact = generateVM2(regCompile(ast(SOURCE)), { level: 'max', seed: 7 })
  assert.ok(!artifact.includes('loadstring'))
  assert.ok(!artifact.includes('string.pack'))
  assert.ok(!artifact.includes('string.unpack'))
})

test('numeric MBA used for constants', () => {
  const artifact = generateVM2(regCompile(ast('return 12345')), { level: 'max', seed: 3 })
  assert.ok(!/[^-\d.]12345[^-\d.]/.test(artifact))
})

test('different seeds produce different output', () => {
  const chunk = regCompile(ast(SOURCE))
  const a = generateVM2(chunk, { level: 'normal', seed: 1 })
  const b = generateVM2(chunk, { level: 'normal', seed: 2 })
  assert.notEqual(a, b)
})

test('same seed produces identical output', () => {
  const chunk = regCompile(ast(SOURCE))
  const a = generateVM2(chunk, { level: 'normal', seed: 1 })
  const b = generateVM2(chunk, { level: 'normal', seed: 1 })
  assert.equal(a, b)
})
