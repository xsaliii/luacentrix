import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { lex } from '../Centrix-Obfuscator/src/lexer/Lexer'
import { parseWithErrors } from '../Centrix-Obfuscator/src/parser/Parser'
import { regCompile } from '../Centrix-Obfuscator/src/vm/RegCompiler'
import { generateVM2 } from '../Centrix-Obfuscator/src/vm/vm2/generator'

const ROOT = resolve(import.meta.dirname, '..')

const sources = [
  readFileSync(resolve(ROOT, 'bench', 'fixtures', 'arith-hot.lua'), 'utf8'),
  `local t = {1, 2, x = 3}
local function mk(n)
  local acc = 0
  return function(x)
    acc += x
    return acc + n
  end
end
local g = mk(10)
for i = 1, 20 do
  t[i] = g(i)
  if i % 3 == 0 then t[i] = tostring(t[i]) end
end
return table.concat(t, "-")`,
]

const seeds = [1, 7, 4242]

function numericLiterals(artifact: string): Set<string> {
  const { tokens, errors } = lex(artifact)
  if (errors.length) throw new Error(errors[0]!.message)
  const out = new Set<string>()
  for (const token of tokens) if (token.type === 'Number') out.add(String((token as { value: unknown }).value))
  return out
}

const artifacts: string[] = []
const perSeed = seeds.map(seed => {
  const set = new Set<string>()
  for (const source of sources) {
    const { tokens } = lex(source)
    const parsed = parseWithErrors(tokens)
    if (parsed.errors.length) throw new Error(parsed.errors[0]!.message)
    const artifact = generateVM2(regCompile(parsed.ast), { level: 'normal', seed })
    artifacts.push(artifact)
    for (const literal of numericLiterals(artifact)) set.add(literal)
  }
  return set
})

const common = [...perSeed[0]!].filter(value => perSeed.every(set => set.has(value))).sort((a, b) => Number(a) - Number(b))

let known: Array<{ value: string; reason: string }> = []
try {
  known = JSON.parse(readFileSync(resolve(ROOT, 'bench', 'literal-baseline.json'), 'utf8')) as Array<{ value: string; reason: string }>
} catch {
  known = []
}
const knownValues = new Set(known.map(entry => entry.value))
const unexplained = common.filter(value => !knownValues.has(value))

console.log(`seeds ${seeds.join(',')} sources ${sources.length} common literals ${common.length} documented ${known.length} unexplained ${unexplained.length}`)
if (unexplained.length > 0) {
  console.log(`unexplained: ${unexplained.join(',')}`)
  for (const value of unexplained.slice(0, 6)) {
    const at = artifacts[0]!.search(new RegExp(`(?<![0-9.])${value}(?![0-9.])`))
    if (at >= 0) console.log(`CTX ${value}: ${JSON.stringify(artifacts[0]!.slice(Math.max(0, at - 80), at + 60))}`)
  }
  process.exitCode = 1
}
