import { readFileSync } from 'node:fs'
import { lex } from '../Centrix-Obfuscator/src/lexer/Lexer.ts'
import { parseWithErrors } from '../Centrix-Obfuscator/src/parser/Parser.ts'
import { regCompile } from '../Centrix-Obfuscator/src/vm/RegCompiler.ts'
import { REG_INSTRUCTION_MODEL } from '../Centrix-Obfuscator/src/vm/VMInstructionModel.ts'

const src = readFileSync(process.argv[2], 'utf8')
const chunk = regCompile(parseWithErrors(lex(src).tokens).ast)
const names = new Map(REG_INSTRUCTION_MODEL.map(c => [c.opcode, c.name]))
const label = (op: number) => names.get(op) ?? `OP${op}`
const all: any[] = []
function collect(c: any): void { all.push(c); for (const p of c.protos ?? []) collect(p) }
collect(chunk)
const ranked = all.map((c, i) => ({ c, i, mul: (c.code as number[]).filter((_, k) => k % 4 === 0 && c.code[k] === 12).length })).sort((a, b) => b.mul - a.mul)
const target = ranked[0]!
console.log(`proto ${target.i} instructions ${target.c.code.length / 4} muls ${target.mul}`)
const code = target.c.code as number[]
for (let i = 0; i < code.length / 4; i++) {
  const op = code[i * 4]!, a = code[i * 4 + 1]!, b = code[i * 4 + 2]!, cc = code[i * 4 + 3]!
  console.log(`${String(i).padStart(4)} ${label(op).padEnd(12)} ${a},${b},${cc}`)
}
