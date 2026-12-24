import { lex } from '../lexer/Lexer.js'
import { parseWithErrors } from '../parser/Parser.js'
import { regCompile } from './RegCompiler.js'
import { generateRegVM } from './reg-vm-gen.js'

const SOURCE = 'local a=17 local b=31 local c=(a*1103515245+b)%2147483647 if c<0 then c=0 end return c'

export function buildVerifier(seed: number): string {
  const tokens = lex(SOURCE)
  if (tokens.errors.length) throw new Error('Verifier parse error')
  const parsed = parseWithErrors(tokens.tokens)
  if (parsed.errors.length) throw new Error('Verifier parse error')
  return generateRegVM(regCompile(parsed.ast), {
    level: 'normal',
    polymorphicSeed: seed,
    executorGlobals: true,
    rawByteStrings: true,
    selfModifyingCode: false,
    rollingKey: true,
    loadTimeDecode: true,
    dispatchVariant: seed % 2 === 0 ? 3 : 4,
    dispatcherCount: 1,
    dispatcherSeed: seed,
    sandboxPolicy: 'off',
    disableFeatures: ['controlFlowFlattening', 'fakeHandlers', 'handlerNoise', 'deadCodeInjection'],
  })
}
