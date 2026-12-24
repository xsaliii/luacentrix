import test from 'node:test'
import assert from 'node:assert/strict'
import { LuauState } from 'luau-web'

process.env.NO_CIPHER = '1'

const { lex } = await import('../src/lexer/Lexer.js')
const { parseWithErrors } = await import('../src/parser/Parser.js')
const { regCompile } = await import('../src/vm/RegCompiler.js')
const { generateRegVM } = await import('../src/vm/reg-vm-gen.js')

function ast(source: string) {
  const tokens = lex(source)
  assert.deepEqual(tokens.errors, [])
  const result = parseWithErrors(tokens.tokens)
  assert.deepEqual(result.errors, [])
  return result.ast
}

async function exec(source: string): Promise<unknown[]> {
  const state = await LuauState.createAsync()
  state.env.set('print', () => {}, true)
  state.env.set('loadstring', (code: string) => state.loadstring(code, 'dynamic', true), true)
  try {
    return await state.loadstring(source, 'conformance', true)()
  } finally {
    state.destroy()
  }
}

async function execPrinted(source: string): Promise<string[]> {
  const state = await LuauState.createAsync()
  const printed: string[] = []
  state.env.set('print', (...args: unknown[]) => printed.push(args.map(String).join(',')), true)
  try {
    await state.loadstring(source, 'fused-conformance', true)()
    return printed
  } finally {
    state.destroy()
  }
}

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
  'return 1//2,-1//2,1//-2,9007199254740991//2,1//0',
  'local t=setmetatable({},{__idiv=function(a,b) return 42 end}) return t//2',
  'local events="" local function mark(name,value) events=events..name return value end local result=mark("a",9)//mark("b",2) return result,events',
  'local ok=pcall(function() return 1//"bad" end) return ok',
]

test('register VM conformance: fused opcodes preserve native output', async () => {
  const sources = [
    'if true then print(1) end',
    'if true then print(1) else print(2) end',
    'if 1==1 then print(1) end',
    'if 1<2 then print(1) end',
    'if 1<=2 then print(1) end',
    'print(1)',
    'print("x")',
    'local x=1 print(x)',
    'local x=1 local y=x print(y)',
    'local x=1 local y=2 print(x+y)',
    'local x=1 local y=2 local z=x local w=y print(z+w)',
    'local t=setmetatable({},{__index=function() return function() print(1) end end}) t:m()',
  ]
  for (const source of sources) {
    const artifact = generateRegVM(regCompile(ast(source)), {
      level: 'max',
      forceFeatures: ['opcodeFusion', 'controlFlowFlattening', 'opcodeShuffle'],
      polymorphicSeed: 4242,
    })
    assert.deepEqual(await execPrinted(artifact), await execPrinted(source), source)
    assert.equal(artifact.includes('--'), false)
    assert.equal(artifact.includes('/*'), false)
    assert.equal(artifact.includes('</src>'), false)
  }

  const returnSources = [
    'return 1',
    'return "x"',
    'local x=1 return x',
    'local x=1 local y=x return y',
    'local x=1 local y=2 return x+y',
    'local x=1 local y=2 local z=x local w=y return z+w',
  ]
  for (const source of returnSources) {
    const artifact = generateRegVM(regCompile(ast(source)), {
      level: 'max',
      forceFeatures: ['opcodeFusion', 'controlFlowFlattening', 'opcodeShuffle'],
      polymorphicSeed: 4242,
    })
    assert.deepEqual(await exec(artifact), await exec(source), source)
  }
})

test('register VM conformance: compiler-emitted CALL1 CALL2 CALL3 preserve native output', async () => {
  const sources = [
    'local f=function() return 7 end return f()',
    'local f=function(x) return x+1 end return f(41)',
    'local f=function(a,b) return a*b end return f(6,7)',
    'local f=function(a,b,c) return a+b+c end return f(1,2,3)',
    'local function g(...) return select("#",...) end local f=function(...) return g(...) end return f(1,2,3,4)',
    'local t={m=function(self,x) return self.v+x end,v=10} return t:m(5)',
    'local t={m=function(self) return self.v end,v=9} return t:m()',
    'local function f() return 1,2,3 end local a,b,c=f() return a+b+c',
    'local function f(...) local s=0 for _,v in ipairs({...}) do s+=v end return s end return f(1,2)',
  ]
  for (const source of sources) {
    const expected = await exec(source)
    for (const level of ['debug', 'normal', 'max'] as const) {
      for (const seed of [1, 7, 4242]) {
        const artifact = generateRegVM(regCompile(ast(source)), {
          level,
          executorGlobals: false,
          sandboxPolicy: 'off',
          polymorphicSeed: seed,
        } as never)
        assert.deepEqual(await exec(artifact), expected, `CALL mismatch for: ${source} at ${level} seed ${seed}`)
      }
    }
    const forced = generateRegVM(regCompile(ast(source)), {
      level: 'max',
      forceFeatures: ['opcodeFusion', 'controlFlowFlattening', 'opcodeShuffle'],
      polymorphicSeed: 4242,
    })
    assert.deepEqual(await exec(forced), expected, `CALL forced mismatch for: ${source}`)
  }
})

test('register VM conformance: LOADK_IDX superinstruction preserves native output', async () => {
  const sources = [
    'local u = ("abc").upper return u("hi")',
    'return ("abc")["upper"]("hi")',
    'local x = ("hello").sub return x("hello", 2)',
    'local f = ("x").rep local g = f("x", 3) return g',
    'return ("hello"):upper()',
  ]
  for (const source of sources) {
    const expected = await exec(source)
    for (const level of ['debug', 'normal', 'max'] as const) {
      for (const seed of [1, 7, 4242]) {
        const artifact = generateRegVM(regCompile(ast(source)), {
          level,
          executorGlobals: false,
          sandboxPolicy: 'off',
          polymorphicSeed: seed,
        } as never)
        assert.deepEqual(await exec(artifact), expected, `LOADK_IDX mismatch for: ${source} at ${level} seed ${seed}`)
      }
    }
    const forced = generateRegVM(regCompile(ast(source)), {
      level: 'max',
      forceFeatures: ['opcodeFusion', 'controlFlowFlattening', 'opcodeShuffle'],
      polymorphicSeed: 4242,
    })
    assert.deepEqual(await exec(forced), expected, `LOADK_IDX forced mismatch for: ${source}`)
  }
})

test('register VM conformance: SDF_R superinstruction preserves native output', async () => {
  const sources = [
    'local x=3 local y=4 local z=12 local r=1 return math.sqrt(x*x+y*y+z*z)-r',
    'local x=3 local y=4 local z=12 return math.sqrt(x*x+y*y+z*z)',
    'local sqrt=math.sqrt local x=3 local y=4 local z=12 local r=2 return sqrt(x*x+y*y+z*z)-r',
    'local function f(x,y,z,r) return math.sqrt(x*x+y*y+z*z)-r end return f(3,4,12,1)',
  ]
  for (const source of sources) {
    const expected = await exec(source)
    for (const level of ['debug', 'normal', 'max'] as const) {
      for (const seed of [1, 7, 4242]) {
        const artifact = generateRegVM(regCompile(ast(source)), {
          level,
          executorGlobals: false,
          sandboxPolicy: 'off',
          polymorphicSeed: seed,
        } as never)
        assert.deepEqual(await exec(artifact), expected, `SDF_R mismatch for: ${source} at ${level} seed ${seed}`)
      }
    }
    const forced = generateRegVM(regCompile(ast(source)), {
      level: 'max',
      forceFeatures: ['opcodeFusion', 'controlFlowFlattening', 'opcodeShuffle'],
      polymorphicSeed: 4242,
    })
    assert.deepEqual(await exec(forced), expected, `SDF_R forced mismatch for: ${source}`)
  }
})

test('register VM conformance: DOT3 superinstruction preserves native output', async () => {
  const sources = [
    'local a=1 local b=2 local c=3 local d=4 local e=5 local f=6 return a*b+c*d+e*f',
    'local x=3 local y=4 local z=12 return x*x+y*y+z*z',
    'local a=0.5 local b=2 local c=3 local d=4 local e=5 local f=6.25 return a*b+c*d+e*f',
    'local s="x" local t={__mul=function() return 10 end,__add=function() return 1 end} return 1',
    'local a=1 local b=2 local c=3 local d=4 local e=5 local f=6 local g=a*b+c*d+e*f return g',
    'local a=1 local b=2 local c=3 local d=a*b+b*c return d',
    'local a=1 local b=2 local c=3 local d=4 local e=5 local f=6 local r=a*b+c*d return r+e*f',
  ]
  for (const source of sources) {
    const expected = await exec(source)
    for (const level of ['debug', 'normal', 'max'] as const) {
      for (const seed of [1, 7, 4242]) {
        const artifact = generateRegVM(regCompile(ast(source)), {
          level,
          executorGlobals: false,
          sandboxPolicy: 'off',
          polymorphicSeed: seed,
        } as never)
        assert.deepEqual(await exec(artifact), expected, `DOT3 mismatch for: ${source} at ${level} seed ${seed}`)
      }
    }
    const forced = generateRegVM(regCompile(ast(source)), {
      level: 'max',
      forceFeatures: ['opcodeFusion', 'controlFlowFlattening', 'opcodeShuffle'],
      polymorphicSeed: 4242,
    })
    assert.deepEqual(await exec(forced), expected, `DOT3 forced mismatch for: ${source}`)
  }
})

for (const level of ['debug', 'normal', 'max'] as const) {
  for (const seed of [1, 7, 4242]) {
    test(`register VM conformance: ${level} seed ${seed}`, async () => {
      for (const source of corpus) {
        const expected = await exec(source)
        const artifact = generateRegVM(regCompile(ast(source)), {
          level,
          executorGlobals: false,
          sandboxPolicy: 'off',
          polymorphicSeed: seed,
        } as never)
        assert.deepEqual(await exec(artifact), expected, `mismatch for: ${source}`)
      }
    })
  }
}
