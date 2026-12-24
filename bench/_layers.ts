import { readFileSync, writeFileSync } from 'node:fs'
import { lex } from '../Centrix-Obfuscator/src/lexer/Lexer.ts'
import { parseWithErrors } from '../Centrix-Obfuscator/src/parser/Parser.ts'
import { regCompile } from '../Centrix-Obfuscator/src/vm/RegCompiler.ts'
import { generateVM2, nestedVM2, chainVM2 } from '../Centrix-Obfuscator/src/vm/vm2/generator.ts'

const file = process.argv[2]
const source = readFileSync(file, 'utf8')
const chunk = regCompile(parseWithErrors(lex(source).tokens).ast)
const parse = (s: string) => parseWithErrors(lex(s).tokens).ast

writeFileSync('bench/.out/layer1.lua', generateVM2(chunk, { seed: 1, level: 'max', shuffle: true, fold: true }))
writeFileSync('bench/.out/layer2.lua', nestedVM2(chunk, 1, 2, 3))
writeFileSync('bench/.out/layer3.lua', chainVM2(chunk, 3, 1, s => regCompile(parse(s)), parse))
console.log('generated')
