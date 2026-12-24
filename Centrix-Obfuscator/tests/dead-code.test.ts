import test from 'node:test'
import assert from 'node:assert/strict'
import { LuauState } from 'luau-web'

const { lex } = await import('../src/lexer/Lexer.js')
const { parseWithErrors } = await import('../src/parser/Parser.js')
const { injectDeadCode } = await import('../src/obfuscator/DeadCode.js')
const { printChunkOneLine } = await import('../src/obfuscator/Printer.js')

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

test('injectDeadCode preserves semantics', async () => {
  const cases = [
    'local x=1; return x+2',
    'local function f(n) if n<=1 then return n end return f(n-1)+f(n-2) end return f(8)',
    'local t={1,2,3}; local s=0; for i=1,#t do s=s+t[i] end; return s',
  ]
  for (const src of cases) {
    const expected = await exec(src)
    const out = printChunkOneLine(injectDeadCode(ast(src), { seed: 99, enabled: true, rate: 0.3 }))
    assert.deepEqual(await exec(out), expected)
  }
})
