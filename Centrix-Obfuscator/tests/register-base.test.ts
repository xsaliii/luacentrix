import test from 'node:test'
import assert from 'node:assert/strict'
import { LuauState } from 'luau-web'
import { lex } from '../src/lexer/Lexer'
import { parseWithErrors } from '../src/parser/Parser'
import { regCompile } from '../src/vm/RegCompiler'
import { generateVM2 } from '../src/vm/vm2/generator'

function ast(source: string) {
  const { tokens, errors } = lex(source)
  assert.deepEqual(errors, [])
  const parsed = parseWithErrors(tokens)
  assert.deepEqual(parsed.errors, [])
  return parsed.ast
}

async function exec(source: string): Promise<unknown[]> {
  const state = await LuauState.createAsync()
  try {
    return await state.loadstring(source, 'regbase', true)()
  } finally {
    state.destroy()
  }
}

const source = `
local function mk()
  local x = 0
  return function()
    x += 1
    return x
  end
end
local g = mk()
local s = 0
for i = 1, 10 do s += g() end
return s, g()
`

test('register base shift is applied and preserves semantics', async () => {
  for (const level of ['normal', 'max'] as const) {
    const artifact = generateVM2(regCompile(ast(source)), { level, seed: 4242 })
    assert.match(artifact, /local _metaT=\{/)
    const padValues = [...artifact.matchAll(/\[\d+\]=\{\d+,(\d+),/g)].map(m => Number(m[1]))
    assert.ok(padValues.length > 0 && padValues.every(v => v >= 5))
    assert.deepEqual(await exec(artifact), await exec(source))
  }
})
