import test from 'node:test'
import assert from 'node:assert/strict'
import { LuauState } from 'luau-web'

const { lex } = await import('../src/lexer/Lexer.js')
const { parseWithErrors } = await import('../src/parser/Parser.js')
const { encodeNumbers, encodeNumbersInSource } = await import('../src/obfuscator/NumberEncoder.js')
const { printChunkOneLine } = await import('../src/obfuscator/Printer.js')
const { deriveParams } = await import('../src/vm/params.js')

function ast(source: string) {
  const tokens = lex(source)
  assert.deepEqual(tokens.errors, [])
  const result = parseWithErrors(tokens.tokens)
  assert.deepEqual(result.errors, [])
  return result.ast
}

async function exec(source: string): Promise<unknown[]> {
  const state = await LuauState.createAsync()
  state.env.set('loadstring', (code: string) => state.loadstring(code, 'dynamic', true), true)
  try {
    return await state.loadstring(source, 'test', true)()
  } finally {
    state.destroy()
  }
}

test('encodeNumbers AST preserves semantics', async () => {
  const cases = [
    'return 1+2*3',
    'local x=10; return x-4',
    'local t={1,2,3}; return #t,t[2]',
    'local x=0; for i=1,5 do x=x+i end; return x',
    'return 3.5, -2, 0xff',
  ]
  for (const src of cases) {
    const expected = await exec(src)
    const out = printChunkOneLine(encodeNumbers(ast(src), { seed: 42, enabled: true }))
    assert.deepEqual(await exec(out), expected)
  }
})

test('encodeNumbersInSource preserves semantics', async () => {
  const cases = [
    'return 1+2*3',
    'local x=10; return x-4',
    'return 3.5, 0xff',
  ]
  for (const src of cases) {
    const expected = await exec(src)
    const out = encodeNumbersInSource(src, 42, deriveParams(42))
    assert.deepEqual(await exec(out), expected)
  }
})
