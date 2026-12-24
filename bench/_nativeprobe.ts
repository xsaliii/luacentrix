import { LuauState } from 'luau-web'
import { lex } from '../Centrix-Obfuscator/src/lexer/Lexer.ts'
import { parseWithErrors } from '../Centrix-Obfuscator/src/parser/Parser.ts'
import { regCompile } from '../Centrix-Obfuscator/src/vm/RegCompiler.ts'
import { generateNativeVM } from '../Centrix-Obfuscator/src/vm/vm2/generator.ts'

const corpus = [
  'return 1+2*3',
  'local x=0 for i=1,10 do x=x+i end return x',
  'local i=0 while i<5 do i+=1 end return i',
  'local n=0 repeat n+=1 until n>=4 return n',
  'local function f(n) if n<=1 then return n end return f(n-1)+f(n-2) end return f(10)',
  'local function f() return 1,2,3 end local a,b,c=f() return a+b+c',
  'local function mk() local x=0 return function() x+=1 return x end end local g=mk() return g(),g()',
  'local t={a=1,b=2} local s=0 for k,v in pairs(t) do s=s+v end return s',
  'local function add(...) local s=0 for _,v in ipairs({...}) do s=s+v end return s end return add(1,2,3)',
  'local ok,err=pcall(function() error("x",0) end) return ok,err',
  'local t={} t.x=5 t["y"]=7 return t.x+t.y',
  'local s=string.format("%d-%s",42,"a") return s',
  'local t={1,2,3,4} local n=0 for _,v in ipairs(t) do n+=v end return n,#t',
  'return "hello", "a\\nb"',
  'local a=17; local b=5; return a+b==22,a-b==12,a*b==85,a/b==3.4,a%b==2,a^2==289,a//b==3',
  'local t={1,2,3}; return table.concat(t)',
]
for (const source of corpus) {
  console.log('START', source)
  const parsed = parseWithErrors(lex(source).tokens)
  const native = await LuauState.createAsync()
  let expected: unknown[]
  try { expected = await native.loadstring(source, 'native', true)() as unknown[] } finally { native.destroy() }
  const artifact = generateNativeVM(regCompile(parsed.ast), { level: 'normal', seed: 1 })
  const state = await LuauState.createAsync()
  try {
    const actual = await state.loadstring(artifact, 'native-vm', true)() as unknown[]
    console.log(JSON.stringify(actual) === JSON.stringify(expected) ? 'PASS' : 'MISMATCH', JSON.stringify(actual), JSON.stringify(expected), source)
  } catch (error: any) {
    console.log('ERROR', error?.message, source)
  } finally {
    state.destroy()
  }
}
