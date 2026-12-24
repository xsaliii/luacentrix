import { readFileSync } from 'node:fs'
import { lex } from '../Centrix-Obfuscator/src/lexer/Lexer.ts'
import { parseWithErrors } from '../Centrix-Obfuscator/src/parser/Parser.ts'
import { regCompile } from '../Centrix-Obfuscator/src/vm/RegCompiler.ts'
import { RegOp, type RegBytecodeChunk } from '../Centrix-Obfuscator/src/vm/bytecode.ts'
import { REG_INSTRUCTION_MODEL } from '../Centrix-Obfuscator/src/vm/VMInstructionModel.ts'

const file = process.argv[2]
if (!file) {
  console.error('usage: profile-vm <file.lua>')
  process.exit(2)
}

const source = readFileSync(file, 'utf8')
const { tokens, errors } = lex(source)
if (errors.length) {
  console.error(errors.map(error => error.message).join('\n'))
  process.exit(1)
}
const parsed = parseWithErrors(tokens)
if (parsed.errors.length) {
  console.error(parsed.errors.map(error => error.message).join('\n'))
  process.exit(1)
}

const root = regCompile(parsed.ast)

const opNames = new Map<number, string>()
for (const contract of REG_INSTRUCTION_MODEL) opNames.set(contract.opcode, contract.name)
const opName = (op: number): string => opNames.get(op) ?? `OP_${op}`

interface ProtoStats {
  id: number
  instructions: number
  code: number[]
  counts: Map<number, number>
  loops: Array<{ start: number; end: number }>
}

function walk(proto: RegBytecodeChunk, stats: ProtoStats[]): void {
  const id = stats.length
  const counts = new Map<number, number>()
  const loops: Array<{ start: number; end: number }> = []
  for (let i = 0; i < proto.nInstructions; i++) {
    const op = proto.code[i * 4]
    counts.set(op, (counts.get(op) ?? 0) + 1)
    if (op === RegOp.JMP || op === RegOp.FORLOOP) {
      const displacement = proto.code[i * 4 + 2]
      const target = i + displacement + 1
      if (displacement < 0 && target >= 0 && target < i) loops.push({ start: target, end: i })
    }
  }
  stats.push({ id, instructions: proto.nInstructions, code: proto.code, counts, loops })
  for (const child of proto.protos ?? []) walk(child, stats)
}

const protos: ProtoStats[] = []
walk(root, protos)

const global = new Map<number, number>()
const loopOnly = new Map<number, number>()
const loopBigrams = new Map<string, number>()
const loopTrigrams = new Map<string, number>()
let total = 0
let loopInstructions = 0
let loopRegions = 0

for (const proto of protos) {
  total += proto.instructions
  for (const [op, count] of proto.counts) global.set(op, (global.get(op) ?? 0) + count)
  const covered = new Set<number>()
  for (const loop of proto.loops) {
    loopRegions++
    for (let i = loop.start; i <= loop.end; i++) covered.add(i)
    const opAt = (i: number): number => proto.code[i * 4]
    for (let i = loop.start; i < loop.end; i++) {
      const pair = `${opName(opAt(i))}>${opName(opAt(i + 1))}`
      loopBigrams.set(pair, (loopBigrams.get(pair) ?? 0) + 1)
      if (i + 2 <= loop.end) {
        const triple = `${pair}>${opName(opAt(i + 2))}`
        loopTrigrams.set(triple, (loopTrigrams.get(triple) ?? 0) + 1)
      }
    }
  }
  loopInstructions += covered.size
  for (const i of covered) {
    const op = proto.code[i * 4]
    loopOnly.set(op, (loopOnly.get(op) ?? 0) + 1)
  }
}

function table(title: string, counts: Map<number | string, number>, denominator: number, limit: number): void {
  console.log(`\n${title}`)
  const rows = [...counts.entries()].sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0]))).slice(0, limit)
  for (const [key, count] of rows) {
    const pct = denominator ? `${((count / denominator) * 100).toFixed(1)}%` : ''
    console.log(`${String(key).padEnd(24)} ${String(count).padStart(7)}  ${pct.padStart(5)}`)
  }
}

console.log(`file: ${file}`)
console.log(`protos: ${protos.length}`)
console.log(`instructions: ${total}`)
console.log(`loop regions: ${loopRegions}`)
console.log(`instructions inside loops: ${loopInstructions} (${total ? ((loopInstructions / total) * 100).toFixed(1) : '0.0'}%)`)

table('opcode histogram (whole program)', new Map([...global].map(([op, count]) => [opName(op), count])), total, 40)
table('opcode histogram (loop bodies only)', new Map([...loopOnly].map(([op, count]) => [opName(op), count])), loopInstructions, 40)
table('top loop bigrams', loopBigrams, 0, 20)
table('top loop trigrams', loopTrigrams, 0, 20)

console.log('\nlargest protos')
for (const proto of [...protos].sort((a, b) => b.instructions - a.instructions).slice(0, 10)) {
  console.log(`proto ${String(proto.id).padStart(4)}  instructions ${String(proto.instructions).padStart(6)}  loops ${proto.loops.length}`)
}
