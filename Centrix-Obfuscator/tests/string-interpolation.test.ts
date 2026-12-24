import test from 'node:test'
import assert from 'node:assert/strict'
import { LuauState } from 'luau-web'
import { lex } from '../src/lexer/Lexer'
import { parseWithErrors } from '../src/parser/Parser'
import { obfuscate } from '../src/obfuscator/Obfuscator'
import { printChunk } from '../src/obfuscator/Printer'
import { regCompile } from '../src/vm/RegCompiler'
import { generateVM2 } from '../src/vm/vm2/generator'
import type { Chunk } from '../src/ast/types'

function ast(source: string): Chunk {
  const { tokens, errors } = lex(source)
  if (errors.length) throw new Error(errors[0]!.message)
  const parsed = parseWithErrors(tokens)
  if (parsed.errors.length) throw new Error(parsed.errors[0]!.message)
  return parsed.ast
}

async function exec(source: string): Promise<unknown[]> {
  const state = await LuauState.createAsync()
  try {
    return await state.loadstring(source, 't', true)()
  } finally {
    state.destroy()
  }
}

const cases = [
  'return `{true}`, `{nil}`, `{123}`, `{1.5}`',
  'local tostring = function() return "X" end return `{true}`',
  'local t = setmetatable({}, {__tostring = function() return "T" end}) return `{t}`',
  'local order = {} local function f(n) order[#order+1] = n return n end local r = `{f(1)}-{f(2)}-{f(3)}` return r, table.concat(order, ",")',
  'return `a{1}b{2}c`',
  'local x = 5 return `val={x}`',
  'return `{\'q\'}x`',
]

for (const source of cases) {
  test(`interpolation round-trips: ${source.slice(0, 48)}`, async () => {
    const transformed = obfuscate(ast(source), { seed: 7 })
    assert.ok(!JSON.stringify(transformed).includes('StringInterpolation'))
    const printed = printChunk(transformed)
    assert.deepEqual(await exec(printed), await exec(source))
  })
}

test('no capture is emitted when interpolation is absent', () => {
  const source = 'local x = 1 return x'
  const transformed = obfuscate(ast(source), { seed: 7 })
  assert.ok(!JSON.stringify(transformed).includes('__lc_ts'))
})

test('register compiler lowers interpolation without the obfuscator', async () => {
  const source = 'local tostring = function() return "X" end return `{true}`, `{nil}`, `{123}`'
  const artifact = generateVM2(regCompile(ast(source)), { level: 'normal', seed: 7 })
  assert.deepEqual(await exec(artifact), await exec(source))
})
