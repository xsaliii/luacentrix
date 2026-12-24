import { readFileSync } from 'node:fs'
import { lex } from '../Centrix-Obfuscator/src/lexer/Lexer'

const code = readFileSync('C:/Users/Saliii/AppData/Local/Temp/opencode/vm3-medium.lua', 'utf8')
const result = lex(code)
console.log('errors', result.errors.length)
for (const e of result.errors.slice(0, 10)) console.log(JSON.stringify(e))
const lines = code.split('\n')
for (const e of result.errors.slice(0, 5)) {
  const line = e.loc?.start?.line
  if (line) console.log(`line ${line}:`, lines[line - 1]?.slice(Math.max(0, (e.loc.start.column ?? 0) - 80), (e.loc.start.column ?? 0) + 80))
}
