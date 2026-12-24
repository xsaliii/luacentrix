import test from 'node:test'
import assert from 'node:assert/strict'
import { LuauState } from 'luau-web'

const { lex } = await import('../src/lexer/Lexer.js')
const { parseWithErrors } = await import('../src/parser/Parser.js')
const { compile } = await import('../src/vm/Compiler.js')
const { runVM } = await import('../src/vm/vm-runner.js')
const { generateVM } = await import('../src/vm/vm-gen.js')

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

const simpleCases = [
  'return 1+2*3',
  'local x=0; for i=1,10 do x=x+i end; return x',
  'local function f(n) if n<=1 then return n end return f(n-1)+f(n-2) end return f(10)',
]

const cases = [
  ...simpleCases,
  'local t={a=1,b=2}; local s=0; for k,v in pairs(t) do s=s+v end; return s',
  'local ok,err=pcall(function() error("x",0) end) return ok,err',
]

function normalize(v: unknown): unknown[] {
  if (Array.isArray(v)) return v
  if (v === undefined) return []
  return [v]
}

test('vm-runner parity with Luau source', async () => {
  for (const src of simpleCases) {
    const chunk = compile(ast(src))
    const vmOut = normalize(runVM(chunk.K, chunk.code, {}, 0, chunk.protos))
    const luauOut = await exec(src)
    assert.deepEqual(vmOut, luauOut)
  }
})

test('generated VM parity with Luau source', async () => {
  for (const src of cases) {
    const expected = await exec(src)
    const out = generateVM(compile(ast(src)), { level: 'normal', _noWatermark: true, forceSingleVM: true })
    assert.deepEqual(await exec(out), expected)
  }
})
