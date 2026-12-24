import test from 'node:test'
import assert from 'node:assert/strict'
import { LuauState } from 'luau-web'

const { lex } = await import('../src/lexer/Lexer.js')
const { parseWithErrors } = await import('../src/parser/Parser.js')
const { regCompile } = await import('../src/vm/RegCompiler.js')
const { generateVM2 } = await import('../src/vm/vm2/generator.js')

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
  try {
    return await state.loadstring(source, 'vm2-conformance', true)()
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
  'local function f(x: number): number return x * 2 end return f(21)',
  'local t = {3,1,2} local s = 0 for v in t do s += v end return s',
  'local s = 0 for i = 1, 10 do if i % 2 == 0 then continue end s += i end return s',
  'local b = buffer.create(8) buffer.writeu32(b, 0, 42) return buffer.readu32(b, 0)',
  'return 0xFF + 0b101 + 1_000',
  'local function khqW() local v = 10 local function inc(q) v += q end local function get() return v end inc(4) inc(-1) return get() == 13 and v == 13 end return khqW()',
]

test('merged immediate calls preserve semantics', async () => {
  const sources = [
    'return (function(x) return x*2+1 end)(21)',
    'return (function() return 7 end)()',
    'return (function(x,y) return x+y end)(3,4)',
    'return (function(x) if x>0 then return 1 end return 2 end)(5)',
    'return (function(x) if x>0 then return 1 end return 2 end)(-5)',
    'return (function(x) return (function(y) return x+y end)(3) end)(4)',
    'local a=(function(x) return x*2 end)(10) local b=(function(x) return x+1 end)(a) return b',
    'local t={v=5} local r=(function(x) return x+t.v end)(10) return r',
    'local g=function(v) return v+1 end return (function(x) return x*2 end)(g(21))',
    'local function g(v) return v+1 end return (function(x) return x*10 end)(g(4))',
    'local g=function(v) return v*3 end local h=function(v) return v+100 end return (function(x,y) return x+y end)(g(2),h(3))',
  ]
  for (const source of sources) {
    const expected = await exec(source)
    for (const level of ['normal', 'max'] as const) {
      const artifact = generateVM2(regCompile(ast(source)), { level, seed: 4242 })
      assert.deepEqual(await exec(artifact), expected, `merge mismatch for: ${source.slice(0, 60)} at ${level}`)
    }
  }
})

test('split continuations preserve semantics', async () => {
  const sources = [
    'local x=1 local function get() return x end x=x+1 x=x*2 x=x+3 x=x*4 x=x+5 x=x*6 x=x+7 x=x*8 x=x+9 x=x*10 x=x+11 return get()',
    'local a=1 local b=2 local c=3 local d=4 local e=5 local s=0 for i=1,20 do s+=a*b+c*d+e*i end s=s+a*b+c*d+e*3 s=s+a*c+b*d s=s*2+1 return s',
    'local function h(x) return x*3+1 end local a=1 local b=2 local c=3 local s=0 s+=h(a) s+=h(b) s+=h(c) s+=h(a+b) s+=h(b+c) s+=h(a+b+c) return s',
    'local t={v=10} local function get() return t.v end t.v=t.v+1 t.v=t.v*2 t.v=t.v+3 t.v=t.v*4 t.v=t.v+5 t.v=t.v*6 t.v=t.v+7 t.v=t.v*8 return get()',
    'local function f(n) if n<=1 then return n end local a=f(n-1) local b=f(n-2) local s=a+b s=s*2+1 s=s*3+2 s=s*5+3 s=s*7+4 s=s*11+5 return s end return f(12)',
  ]
  for (const source of sources) {
    const expected = await exec(source)
    for (const level of ['normal', 'max'] as const) {
      const artifact = generateVM2(regCompile(ast(source)), { level, seed: 4242 })
      assert.deepEqual(await exec(artifact), expected, `split mismatch for: ${source.slice(0, 60)} at ${level}`)
    }
  }
})

test('split-share constants survive wipe and re-decode cycles', async () => {
  const sources = [
    'local t={"alpha","beta","gamma","delta"} local function h(i) return t[i] end local s="" for r=1,50000 do s=h(r%4+1) end return s',
    'local function h(x) if x==1 then return "one" elseif x==2 then return "two" else return "three" end end local s="" for r=1,50000 do s=h(r%3+1) end return s',
    'local function h(x) return "v"..x end local s="" for r=1,30000 do s=h(r) end return s',
  ]
  for (const source of sources) {
    const expected = await exec(source)
    for (const level of ['normal', 'max'] as const) {
      const artifact = generateVM2(regCompile(ast(source)), { level, seed: 4242 })
      assert.deepEqual(await exec(artifact), expected, `split-share mismatch for: ${source.slice(0, 50)} at ${level}`)
    }
  }
})

test('rolling re-encryption preserves semantics under recursion and repeated calls', async () => {
  const fns = Array.from({ length: 30 }, (_, i) => `local f${i}=function(x) return x*${i + 2}+${i} end`).join(' ')
  const calls = Array.from({ length: 30 }, (_, i) => `s+=f${i}(r)`).join(' ')
  const sources = [
    'local function fib(n) if n<=1 then return n end return fib(n-1)+fib(n-2) end return fib(18)',
    'local function even(n) if n==0 then return true end return odd(n-1) end function odd(n) if n==0 then return false end return even(n-1) end return even(100)',
    `${fns} local s=0 for r=1,3000 do ${calls} end return s`,
    'local function h(x) return x+1 end local s=0 for i=1,100000 do s=h(s)%1000003 end return s',
    'local a local b function a(n) if n<=0 then return 0 end return b(n-1)+1 end function b(n) if n<=0 then return 0 end return a(n-1)+1 end return a(50)',
    'local function h(x) x=x+1 x=x*2 x=x-3 x=x+4 x=x*3 x=x-5 x=x+6 x=x*2 x=x-7 x=x+8 x=x*3 x=x-9 x=x+10 x=x*2 x=x-11 x=x+12 x=x*3 x=x-13 x=x+14 x=x*2 x=x-15 x=x+16 x=x*3 x=x-17 x=x+18 x=x*2 x=x-19 x=x+20 return x end local s=0 for i=1,20000 do s=h(s)%1000003 end return s',
  ]
  for (const source of sources) {
    const expected = await exec(source)
    for (const level of ['normal', 'max'] as const) {
      const artifact = generateVM2(regCompile(ast(source)), { level, seed: 4242 })
      assert.deepEqual(await exec(artifact), expected, `rolling mismatch for: ${source.slice(0, 60)} at ${level}`)
    }
  }
})

test('compiler-emitted CALL1 CALL2 CALL3 preserve semantics', async () => {
  const sources = [
    'local f=function() return 7 end return f()',
    'local f=function(x) return x+1 end return f(41)',
    'local f=function(a,b) return a*b end return f(6,7)',
    'local f=function(a,b,c) return a+b+c end return f(1,2,3)',
    'local function g(...) return select("#",...) end local f=function(...) return g(...) end return f(1,2,3,4)',
    'local t={m=function(self,x) return self.v+x end,v=10} return t:m(5)',
    'local t={m=function(self) return self.v end,v=9} return t:m()',
    'local t={m=function(self,a,b) return self.v+a+b end,v=1} return t:m(2,3)',
    'local function f() return 1,2,3 end local a,b,c=f() return a+b+c',
    'local s=0 local function f(x) s+=x end f(5) f(6) return s',
    'local function f(...) local s=0 for _,v in ipairs({...}) do s+=v end return s end return f(1,2)',
  ]
  for (const source of sources) {
    const expected = await exec(source)
    for (const level of ['normal', 'max'] as const) {
      const artifact = generateVM2(regCompile(ast(source)), { level, seed: 4242 })
      assert.deepEqual(await exec(artifact), expected, `CALL mismatch for: ${source} at ${level}`)
    }
  }
})

test('LOADK_IDX superinstruction preserves semantics', async () => {
  const sources = [
    'local u = ("abc").upper return u("hi")',
    'return ("abc")["upper"]("hi")',
    'local x = ("hello").sub return x("hello", 2)',
    'local f = ("x").rep local g = f("x", 3) return g',
    'local s = "hello" local u = s.upper return u("hi")',
    'return ("hello"):upper()',
    'local t = {upper = function(s) return s .. "!" end} local u = t.upper return u("hi")',
    'local k = "upper" return ("abc")[k]("hi")',
  ]
  for (const source of sources) {
    const expected = await exec(source)
    for (const level of ['normal', 'max'] as const) {
      const artifact = generateVM2(regCompile(ast(source)), { level, seed: 4242 })
      assert.deepEqual(await exec(artifact), expected, `LOADK_IDX mismatch for: ${source} at ${level}`)
    }
  }
})

test('SDF_R superinstruction preserves semantics', async () => {
  const sources = [
    'local x=3 local y=4 local z=12 local r=1 return math.sqrt(x*x+y*y+z*z)-r',
    'local x=3 local y=4 local z=12 return math.sqrt(x*x+y*y+z*z)',
    'local sqrt=math.sqrt local x=3 local y=4 local z=12 local r=2 return sqrt(x*x+y*y+z*z)-r',
    'local x=1 local y=2 local z=2 local r=0.5 return math.sqrt(x*x+y*y+z*z)-r',
    'local function f(x,y,z,r) return math.sqrt(x*x+y*y+z*z)-r end return f(3,4,12,1)',
    'local x=3 local y=4 local z=12 local m=math return m.sqrt(x*x+y*y+z*z)',
    'local x=1 local y=1 local z=1 return math.sqrt(x*x+y*y)-0',
  ]
  for (const source of sources) {
    const expected = await exec(source)
    for (const level of ['normal', 'max'] as const) {
      const artifact = generateVM2(regCompile(ast(source)), { level, seed: 4242 })
      assert.deepEqual(await exec(artifact), expected, `SDF_R mismatch for: ${source} at ${level}`)
    }
  }
})

test('DOT3 superinstruction preserves semantics', async () => {
  const sources = [
    'local a=1 local b=2 local c=3 local d=4 local e=5 local f=6 return a*b+c*d+e*f',
    'local x=3 local y=4 local z=12 return math.sqrt(x*x+y*y+z*z)',
    'local a=1 local b=2 local c=3 local d=4 local e=5 local f=6 local g=a*b+c*d+e*f return g',
    'local a=1 local b=2 local c=3 local d=a*b+b*c return d',
    'local a=1 local b=2 local c=3 local d=4 local e=5 local f=6 local r=a*b+c*d return r+e*f',
    'local t=setmetatable({},{__mul=function() return 3 end,__add=function(x) return x end}) local a=1 return a*a+a*a+a*a',
    'local log="" local function m(v) log=log..v return 2 end local a=1 local b=2 local c=3 local d=4 local e=5 local f=6 return a*b+c*d+e*f,log',
  ]
  for (const source of sources) {
    const expected = await exec(source)
    for (const level of ['normal', 'max'] as const) {
      const artifact = generateVM2(regCompile(ast(source)), { level, seed: 4242 })
      assert.deepEqual(await exec(artifact), expected, `DOT3 mismatch for: ${source} at ${level}`)
    }
  }
})

test('single assignment direct-destination preserves semantics', async () => {
  const sources = [
    'local x=1 x=x+1 return x',
    'local x=1 local y=2 x=y y=x return x,y',
    'local a=1 local b=2 a,b=b,a return a,b',
    'local t={v=10} local x=1 x=t.v return x',
    'local t={} local x=0 x=t.missing return x',
    'local mt={__index=function() return 7 end} local t=setmetatable({},mt) local x=1 x=t.any return x',
    'local log="" local function mark(s) log=log..s return s end local t={setmetatable({},{__index=function() return mark("i") end})} local x=mark("a") x=t[1].k return x,log',
    'local x="a" x=x.."b".."c" return x',
    'local x=1 x=-x return x',
    'local x=0 x=(x or 9) return x',
    'local a=1 local b=2 a=a+b b=a-b return a,b',
  ]
  for (const source of sources) {
    const expected = await exec(source)
    for (const level of ['normal', 'max'] as const) {
      const artifact = generateVM2(regCompile(ast(source)), { level, seed: 4242 })
      assert.deepEqual(await exec(artifact), expected, `mismatch for: ${source} at ${level}`)
    }
  }
})

test('protected output does not emit hybrid native function bodies', async () => {
  const source = 'local function outer(n) local s=0 local helper=function(x) return x*3+1 end for i=1,n do s+=helper(i) end return s end return outer(100)'
  const expected = await exec(source)
  for (const hybridThreshold of [5, 10, 20]) {
    const artifact = generateVM2(regCompile(ast(source)), { level: 'normal', seed: 4242, hybridNative: true, hybridThreshold })
    assert.deepEqual(await exec(artifact), expected, `mismatch at hybridThreshold ${hybridThreshold}`)
    assert.ok(!/\b_hf\d+\s*=/.test(artifact))
    assert.ok(!artifact.includes('local _sbT='))
  }
})

for (const level of ['debug', 'normal', 'max'] as const) {
  for (const seed of [1, 7, 4242]) {
    test(`vm2 conformance: ${level} seed ${seed}`, async () => {
      for (const source of corpus) {
        const expected = await exec(source)
        const artifact = generateVM2(regCompile(ast(source)), { level, seed })
        const actual = await exec(artifact)
        assert.deepEqual(actual, expected, `mismatch for: ${source}`)
      }
    })
  }
}
