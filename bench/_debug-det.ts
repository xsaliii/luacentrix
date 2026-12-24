import { writeFileSync, readFileSync } from 'node:fs'
import { lex } from '../Centrix-Obfuscator/src/lexer/Lexer'
import { parseWithErrors } from '../Centrix-Obfuscator/src/parser/Parser'
import { printChunkOneLine } from '../Centrix-Obfuscator/src/obfuscator/Printer'
import { hoistConstants } from '../Centrix-Obfuscator/src/vm/vm3/constants'

const src = readFileSync('bench/fixtures/luable-example.lua', 'utf8')
const ast = parseWithErrors(lex(src).tokens).ast
const result = hoistConstants(ast, 777)
const stmt = result.ast.body[76]!
writeFileSync('C:/Users/Saliii/AppData/Local/Temp/opencode/stmt77.lua', printChunkOneLine({ ...result.ast, body: [stmt] } as never))
console.log('written')
