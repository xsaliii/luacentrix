import test from 'node:test'
import assert from 'node:assert/strict'
import { lex } from '../src/lexer/Lexer'
import { parse } from '../src/parser/Parser'
import { obfuscate } from '../src/obfuscator/Obfuscator'
import { printChunk } from '../src/obfuscator/Printer'

test('renamer honors build seeds without changing the source tree', () => {
  const ast = parse(lex('local value=3 local other=4 return value+other').tokens)
  const original = JSON.stringify(ast)
  const run = (seed: number) => printChunk(obfuscate(ast, { seed }))
  assert.equal(run(42), run(42))
  assert.notEqual(run(42), run(99))
  assert.equal(JSON.stringify(ast), original)
})
