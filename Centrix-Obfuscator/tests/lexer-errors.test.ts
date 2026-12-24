import test from 'node:test'
import assert from 'node:assert/strict'
import { lex } from '../src/lexer/Lexer'

for (const source of ['return "unterminated', 'return "\\256"', 'return "\\x0"', 'return "\\u{110000}"', 'return "\\u{}"']) {
  test(`lexer rejects malformed string: ${source}`, () => {
    assert.ok(lex(source).errors.length > 0)
  })
}
for (const source of ['return "\\0001"', 'return "\\255"', 'return "\\xff"', 'return "\\u{1f600}"']) {
  test(`lexer accepts valid escape: ${source}`, () => assert.equal(lex(source).errors.length, 0))
}
