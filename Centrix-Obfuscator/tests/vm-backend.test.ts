import test from 'node:test'
import assert from 'node:assert/strict'
import { LuauState } from 'luau-web'
import { lex } from '../src/lexer/Lexer.js'
import { parseWithErrors } from '../src/parser/Parser.js'
import { regCompile } from '../src/vm/RegCompiler.js'
import { compileRegisterVM } from '../src/vm/VMBackend.js'
import { deserializeRegChunk } from '../src/vm/BytecodeSerializer.js'

function ast(source: string) {
  const tokens = lex(source)
  assert.deepEqual(tokens.errors, [])
  const parsed = parseWithErrors(tokens.tokens)
  assert.deepEqual(parsed.errors, [])
  return parsed.ast
}

async function execute(source: string): Promise<unknown[]> {
  const state = await LuauState.createAsync()
  try { return await state.loadstring(source, 'vm-backend', true)() } finally { state.destroy() }
}

for (const layers of [1, 2]) {
  test(`register VM backend preserves real programs through ${layers} layer(s)`, async () => {
    const testSource = `
local function fib(n)
  if n < 2 then return n end
  return fib(n-1)+fib(n-2)
end
local function makeCounter()
  local n=0
  return function(amount) n+=amount return n end
end
local count=makeCounter()
local a,b=count(2),count(3)
return a,b,fib(8)
`
    const expected = await execute(testSource)
    const compilation = compileRegisterVM(regCompile(ast(testSource)), { seed: 1234 + layers, layers, level: 'max' })
    assert.deepEqual(await execute(compilation.output), expected)
    assert.equal(compilation.layers, layers)
    assert.equal(compilation.formatVersion, 1)
    assert.ok(compilation.serialized.length > 0)
    assert.ok(compilation.output.length > 0)
    assert.ok(!compilation.output.includes('--'))
    const restored = deserializeRegChunk(compilation.serialized)
    assert.equal(restored.code.length, compilation.chunk.code.length)
  })
}

test('rejects invalid layer counts', () => {
  const chunk = regCompile(ast('return 1'))
  for (const layers of [0, 3, 4, 1.5, Number.NaN]) assert.throws(() => compileRegisterVM(chunk, { layers }), /layers/)
})
