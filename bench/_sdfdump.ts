import { readFileSync } from 'node:fs'
import { lex } from '../Centrix-Obfuscator/src/lexer/Lexer.ts'
import { parseWithErrors } from '../Centrix-Obfuscator/src/parser/Parser.ts'
import { regCompile } from '../Centrix-Obfuscator/src/vm/RegCompiler.ts'
import { REG_INSTRUCTION_MODEL } from '../Centrix-Obfuscator/src/vm/VMInstructionModel.ts'

const src = readFileSync(process.argv[2], 'utf8')
const chunk = regCompile(parseWithErrors(lex(src).tokens).ast)
const names = new Map(REG_INSTRUCTION_MODEL.map(c => [c.opcode, c.name]))
const label = (op: number) => names.get(op) ?? `OP${op}`

function walk(c: any, depth: number): void {
  const code = c.code as number[]
  for (let i = 0; i < code.length / 4; i++) {
    const op = code[i * 4]!, a = code[i * 4 + 1]!, b = code[i * 4 + 2]!, cc = code[i * 4 + 3]!
    if (op === 27 || op === 5 || (op >= 10 && op <= 16)) {
      const prev = Math.max(0, i - 3)
      const lines: string[] = []
      for (let j = prev; j <= Math.min(code.length / 4 - 1, i + 3); j++) {
        lines.push(`${j}:${label(code[j * 4]!)} ${code[j * 4 + 1]},${code[j * 4 + 2]},${code[j * 4 + 3]}`)
      }
      console.log(`--- proto depth=${depth} at ${i} ---`)
      console.log(lines.join('\n'))
    }
  }
  for (const p of c.protos ?? []) walk(p, depth + 1)
}
walk(chunk, 0)
