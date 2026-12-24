import { readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { transformProtected } from '../src/lib/engine-core'
import type { ProtectionProfile } from '../src/lib/engine-presets'
import { lex } from '../Centrix-Obfuscator/src/lexer/Lexer.ts'
import { parseWithErrors } from '../Centrix-Obfuscator/src/parser/Parser.ts'
import { regCompile } from '../Centrix-Obfuscator/src/vm/RegCompiler.ts'
import { generateVM2, generateNativeVM } from '../Centrix-Obfuscator/src/vm/vm2/generator.ts'

const [, , inputFile, profileArg, seedArg, outFile, engineArg] = process.argv
if (!inputFile || !profileArg || !seedArg || !outFile) {
  console.error('usage: _gen.ts <input.lua> <profile> <seed> <out.lua> [engine]')
  process.exit(2)
}

const source = readFileSync(inputFile, 'utf8')
const seed = Number(seedArg)
const start = performance.now()
let output: string
if (engineArg?.startsWith('vm2')) {
  const parsed = parseWithErrors(lex(source).tokens)
  if (parsed.errors.length) throw new Error(parsed.errors.map(e => e.message).join('\n'))
  const chunk = regCompile(parsed.ast)
  if (engineArg === 'vm2-native') {
    output = generateNativeVM(chunk, { level: profileArg === 'max' ? 'max' : 'normal', seed })
  } else {
    const fast = engineArg === 'vm2-fast' || engineArg === 'vm2-nofold'
    const hotCount = engineArg?.startsWith('vm2-hot') ? Number(engineArg.slice(7)) : undefined
    output = generateVM2(chunk, {
      level: profileArg === 'max' ? 'max' : 'normal',
      seed,
      hotChain: !fast,
      fold: engineArg !== 'vm2-nofold' && engineArg !== 'vm2-fast',
      superblockMax: fast ? 24 : undefined,
      minRun: fast ? 2 : undefined,
      hotCount,
    })
  }
} else {
  output = await transformProtected(source, profileArg as ProtectionProfile, seed, () => {})
}
const genMs = performance.now() - start
writeFileSync(outFile, output, 'utf8')
process.stdout.write('@@GEN@@' + genMs.toFixed(3) + '@@END@@\n')
process.stdout.write('@@BYTES@@' + Buffer.byteLength(output, 'utf8') + '@@END@@\n')
process.stdout.write('@@SHA@@' + createHash('sha256').update(output, 'utf8').digest('hex') + '@@END@@\n')
