import test from 'node:test'
import assert from 'node:assert/strict'
import { lex } from '../src/lexer/Lexer.js'
import { parseWithErrors } from '../src/parser/Parser.js'
import { regCompile } from '../src/vm/RegCompiler.js'
import { RegOp } from '../src/vm/bytecode.js'
import { generateVM2 } from '../src/vm/vm2/generator.js'

function ast(source: string) {
  const tokens = lex(source)
  assert.deepEqual(tokens.errors, [])
  const parsed = parseWithErrors(tokens.tokens)
  assert.deepEqual(parsed.errors, [])
  return parsed.ast
}

test('CLOSEUPVAL returns immediately when no upvalues are open', () => {
  const output = generateVM2(regCompile(ast('local x=1 return x')), { level: 'normal', seed: 1 })
  assert.match(output, /if (?:_cmpT\[1\]\(#\w+(?:\.\w+)?,0\)|\(\(#\w+(?:\.\w+)?\)==\(0\)\)) then return end do local \w+=0;for \w+=1,#\w+(?:\.\w+)?/)
})

test('closure-free numeric loops omit CLOSEUPVAL but nested-function loops retain it', () => {
  const countCloseUpvals = (source: string): number => {
    const chunk = regCompile(ast(source))
    let count = 0
    for (let pc = 0; pc < chunk.nInstructions; pc++) if (chunk.code[pc * 4] === RegOp.CLOSEUPVAL) count++
    return count
  }
  assert.equal(countCloseUpvals('for i=1,10 do local x=i local y=x+1 end'), 0)
  assert.ok(countCloseUpvals('for i=1,10 do local x=i local function f() return x end end') > 0)
})
