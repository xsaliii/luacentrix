import { writeFileSync, readFileSync } from 'node:fs'
import { lex } from '../Centrix-Obfuscator/src/lexer/Lexer'
import { parseWithErrors } from '../Centrix-Obfuscator/src/parser/Parser'
import { generateVm3 } from '../Centrix-Obfuscator/src/vm/vm3/generate'

const src = readFileSync('luable-example-rhyp9zk4r9c2.lua', 'utf8')
const tokens = lex(src)
const parsed = parseWithErrors(tokens.tokens)
writeFileSync('C:/Users/Saliii/AppData/Local/Temp/opencode/vm3-medium.lua', generateVm3(parsed.ast, { seed: 4242, tier: 'balanced' }))
console.log('done')
