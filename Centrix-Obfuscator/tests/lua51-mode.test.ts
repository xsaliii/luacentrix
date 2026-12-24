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
  try { return await state.loadstring(source, 'lua51-mode', true)() } finally { state.destroy() }
}

test('lua51 mode avoids Luau-only integer division syntax', async () => {
  const source = 'local a = 7 local b = 2 return a // b, -a // b'
  const artifact = generateVM2(regCompile(ast(source)), { level: 'normal', seed: 4242, lua51: true })
  const { tokens } = lex(artifact)
  assert.equal(tokens.some(token => token.type === 'Punctuator' && (token as { value: string }).value === '//'), false)
  assert.match(artifact, /math\.floor/)
  assert.deepEqual(await exec(artifact), await exec(source))
})

test('default mode keeps canonical Luau integer division', () => {
  const artifact = generateVM2(regCompile(ast('return 7 // 2')), { level: 'normal', seed: 4242 })
  assert.ok(artifact.includes('//'))
})
