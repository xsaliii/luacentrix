import { LuauState } from 'luau-web'
import { lex } from '../Centrix-Obfuscator/src/lexer/Lexer.ts'
import { parseWithErrors } from '../Centrix-Obfuscator/src/parser/Parser.ts'
import { regCompile } from '../Centrix-Obfuscator/src/vm/RegCompiler.ts'
import { generateVM2 } from '../Centrix-Obfuscator/src/vm/vm2/generator.ts'

const cases = [
  'return 17+5==22',
  'return 17-5==12',
  'return 17*5==85',
  'return 17/5==3.4',
  'return 17%5==2',
  'return 17^2==289',
  'return 17//5==3',
  'local a=17; local b=5; return a/b',
  'local a=17; local b=5; return a/b==3.4',
  'local a=17; local b=5; return a+b==22,a-b==12,a*b==85,a/b',
  'local a=17; local b=5; return a+b==22,a-b==12,a*b==85,a/b==3.4,a%b==2,a^2==289,a//b==3',
  'local function f(a,b) return a+b==22 and a-b==12 and a*b==85 and a/b==3.4 and a%b==2 and a^2==289 and a//b==3 end return f(17,5)',
]
for (const source of cases) {
  const parsed = parseWithErrors(lex(source).tokens)
  const artifact = generateVM2(regCompile(parsed.ast), { level: 'normal', seed: 1, superblockMax: 0, fold: false, shuffle: false })
  const state = await LuauState.createAsync()
  try {
    const result = await state.loadstring(artifact, 'probe', true)()
    console.log(JSON.stringify(result), source)
  } catch (error: any) {
    console.log('ERROR', error?.message, source)
  } finally {
    state.destroy()
  }
}
