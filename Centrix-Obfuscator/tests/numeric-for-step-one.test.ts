import test from 'node:test'
import assert from 'node:assert/strict'
import { LuauState } from 'luau-web'
import { lex } from '../src/lexer/Lexer.js'
import { parseWithErrors } from '../src/parser/Parser.js'
import { regCompile } from '../src/vm/RegCompiler.js'
import { generateVM2 } from '../src/vm/vm2/generator.js'

function ast(source: string) {
  const tokens = lex(source)
  assert.deepEqual(tokens.errors, [])
  const parsed = parseWithErrors(tokens.tokens)
  assert.deepEqual(parsed.errors, [])
  return parsed.ast
}

function artifact(source: string, level: 'debug' | 'normal' | 'max' = 'normal'): string {
  return generateVM2(regCompile(ast(source)), { level, seed: 4242 })
}

async function exec(source: string): Promise<unknown[]> {
  const state = await LuauState.createAsync()
  state.env.set('print', () => {}, true)
  try {
    return await state.loadstring(source, 'numeric-for-step-one', true)()
  } finally {
    state.destroy()
  }
}

test('no-op self moves are removed without changing scope or evaluation', async () => {
  const sources = [
    'local x=1 for i=1,4 do x=x end return x',
    'for i=1,4 do local x=x x=x end',
    'local x=1 local function f() return x end for i=1,4 do x=x end return f()',
    'local x=1 for i=1,4 do x=x if i==2 then break end end return x',
  ]
  for (const source of sources) assert.deepEqual(await exec(artifact(source, 'max')), await exec(source), source)
})

test('canonical IDIV uses native Luau integer division including metamethods and precision', async () => {
  const sources = [
    'return 1//2',
    'return -1//2',
    'return 1//-2',
    'return -1//-2',
    'return 1//0',
    'return -1//0',
    'return 9007199254740991//2',
    'return 9007199254740991//4503599627370496',
    'local s=0 for i=1,8 do local a=i//2 s+=a end return s',
    `
      local events=""
      local function mark(name,value) events=events..name return value end
      local result=mark("a",9)//mark("b",2)
      return result,events
    `,
    `
      local t=setmetatable({},{__idiv=function(a,b) return 42 end})
      return t//2
    `,
    'local ok,err=pcall(function() return 1//"bad" end) return ok',
  ]
  for (const source of sources) assert.deepEqual(await exec(artifact(source, 'max')), await exec(source), source)
})

test('+1 numeric-for selects FORLOOP1 only when bytecode proves step one', async () => {
  const usesSpecialized = async (source: string): Promise<boolean> => {
    const marker = '__FORLOOP1__'
    const output = artifact(source, 'debug')
    const body = /local _i=\w+\[\w+\+1\]\+1;\w+\[\w+\+1\]=_i;local _l=\w+\[\w+\+2\];if _i<=_l then/
    const instrumented = output.replaceAll(/(local _i=\w+\[\w+\+1\]\+1;\w+\[\w+\+1\]=_i;local _l=\w+\[\w+\+2\];if _i<=_l then)/g, `print("${marker}") $1`)
    if (instrumented === output || !body.test(output)) return false
    const state = await LuauState.createAsync()
    let called = false
    state.env.set('print', (...args: unknown[]) => { if (args[0] === marker) called = true }, true)
    try {
      await state.loadstring(instrumented, 'numeric-for-selection', true)()
      return called
    } finally {
      state.destroy()
    }
  }
  assert.equal(await usesSpecialized('for i=1,10 do print(i) end'), true)
  assert.equal(await usesSpecialized('for i=1,10,1 do print(i) end'), true)
  assert.equal(await usesSpecialized('for i=1,10,1.0 do print(i) end'), true)
  assert.equal(await usesSpecialized('for i=1,10,2 do print(i) end'), false)
  assert.equal(await usesSpecialized('for i=1,10,-1 do print(i) end'), false)
  assert.equal(await usesSpecialized('for i=1,10,1/1 do print(i) end'), false)
  assert.equal(await usesSpecialized('x=1 for i=1,10,x do print(i) end'), false)
})

test('FORLOOP1 generated output contains no comments', () => {
  const output = artifact('for i=1,10 do local x=i end')
  const withoutStrings = output.replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g, '')
  assert.equal(withoutStrings.includes('--'), false)
  assert.equal(withoutStrings.includes('/*'), false)
  assert.equal(output.includes('</src>'), false)
})

test('producer-move combining preserves arithmetic metamethods and live temporaries', async () => {
  const metamethod = `
    local acc=0
    local observed=nil
    local t=setmetatable({},{__add=function(a,b)
      observed=acc
      return b
    end})
    for i=1,1 do
      acc=1
      acc=t+i
    end
    return observed,acc
  `
  assert.deepEqual(await exec(artifact(metamethod, 'max')), await exec(metamethod))

  const liveTemporary = `
    local out={}
    for i=1,1 do
      local x=i
      local y=x
      x=x+1
      out[#out+1]=y
      out[#out+1]=x
    end
    return table.concat(out,",")
  `
  assert.deepEqual(await exec(artifact(liveTemporary, 'max')), await exec(liveTemporary))
})

test('numeric chain fusion removes only proven-dead numeric temporaries', async () => {
  const output = artifact('for i=1,4 do local a=i*3+7 end', 'debug')
  assert.match(output, /for _i=[^ ]+ do _\w+=\(\(_i\)\*\([^)]*\)\)\+\([^)]*\) end;/)
  const source = `
    local out={}
    for i=1,8 do
      local a=i*3+7
      local b=a*2-1
      out[#out+1]=a
      out[#out+1]=b
    end
    return table.concat(out,",")
  `
  assert.deepEqual(await exec(artifact(source, 'max')), await exec(source))
})

test('numeric chain fusion preserves MUL plus SUB evaluation order and metamethods', async () => {
  const source = `
    local log=""
    local t=setmetatable({},{
      __mul=function(a,b) log=log.."m" return 1 end,
      __sub=function(a,b) log=log.."s" return 1 end,
    })
    for i=1,1 do local a=t*t-t end
    return log
  `
  assert.deepEqual(await exec(artifact(source, 'max')), await exec(source))

  const numeric = 'local out={} for i=1,4 do local a=i*3-7 local b=a*2 out[#out+1]=a out[#out+1]=b end return table.concat(out,",")'
  assert.deepEqual(await exec(artifact(numeric, 'max')), await exec(numeric))
})

test('left-associated numeric chain preserves order metamethods and numeric output', async () => {
  const source = `
    local log=""
    local t1=setmetatable({},{
      __add=function(a,b) log=log.."a" return a end,
      __sub=function(a,b) log=log.."s" return a end,
    })
    local t2=setmetatable({},{__mul=function(a,b) log=log.."m1" return a end})
    local t3=setmetatable({},{})
    local t4=setmetatable({},{__mul=function(a,b) log=log.."m2" return a end})
    local t5=setmetatable({},{})
    for i=1,1 do local result=t1+t2*t3-t4*t5 end
    return log
  `
  assert.deepEqual(await exec(artifact(source, 'max')), await exec(source))

  const numeric = `
    local out={}
    local xs=0.0
    for i=1,4 do
      local a=i*3+7
      local b=a-(i%13)
      xs=xs+a*0.5-b*0.25
      out[#out+1]=xs
    end
    return table.concat(out,",")
  `
  assert.deepEqual(await exec(artifact(numeric, 'max')), await exec(numeric))

  const errorSource = 'local ok=pcall(function() local x=1+1*1-1*"bad" end) return ok'
  assert.deepEqual(await exec(artifact(errorSource, 'max')), await exec(errorSource))
})

test('general consumer-left expression inlining preserves producer order metamethods and errors', async () => {
  const operations = ['(a+b)-c', '(a*b)+c', '(a/b)-c', '(a%b)+c', '(a^b)+c', '(a//b)+c', '(a+b)+c', '(a+b)*c']
  for (const expression of operations) {
    const source = `local out={} for i=1,4 do local a=i local b=i+1 local c=i+2 local result=${expression} out[#out+1]=result end return table.concat(out,",")`
    assert.deepEqual(await exec(artifact(source, 'max')), await exec(source), expression)
  }

  const metamethodCases = [
    { expression: '(t+t)-t', inner: '__add', outer: '__sub' },
    { expression: '(t*t)+t', inner: '__mul', outer: '__add' },
    { expression: '(t/t)-t', inner: '__div', outer: '__sub' },
    { expression: '(t+t)*t', inner: '__add', outer: '__mul' },
    { expression: '(t-t)+t', inner: '__sub', outer: '__add' },
    { expression: '(t^t)+t', inner: '__pow', outer: '__add' },
    { expression: '(t-t)-t', inner: '__sub', outer: '__sub' },
    { expression: '(t+t)/t', inner: '__add', outer: '__div' },
    { expression: '(t%t)+t', inner: '__mod', outer: '__add' },
    { expression: '(t//t)+t', inner: '__idiv', outer: '__add' },
  ]
  for (const testCase of metamethodCases) {
    const source = `
      local log=""
      local t=setmetatable({},{})
      setmetatable(t,{
        ${testCase.inner}=function(a,b) log=log.."i" return a end,
        ${testCase.outer}=function(a,b) log=log.."o" return a end,
      })
      local result=${testCase.expression}
      return log
    `
    assert.deepEqual(await exec(artifact(source, 'max')), await exec(source), testCase.expression)
  }

  const errorSource = 'local ok,err=pcall(function() local a=1 local b=1 local x=(a+b)*"bad" return x end) return ok'
  const protectedErrorResult = await exec(artifact(errorSource, 'max'))
  const nativeErrorResult = await exec(errorSource)
  assert.deepEqual(protectedErrorResult, nativeErrorResult)
})

test('producer UNM inlining preserves evaluation order and metamethods', async () => {
  const source = `
    local log=""
    local t=setmetatable({},{
      __add=function(a,b) log=log.."a" return 1 end,
      __unm=function(a) log=log.."u" return 1 end,
    })
    for i=1,1 do local a=-(t+t) end
    return log
  `
  assert.deepEqual(await exec(artifact(source, 'max')), await exec(source))

  const numeric = 'local out={} for i=1,4 do local a=-(i*3+7) out[#out+1]=a end return table.concat(out,",")'
  assert.deepEqual(await exec(artifact(numeric, 'max')), await exec(numeric))
})

test('producer UNM inlining preserves consumer-left order and metamethods', async () => {
  const source = `
    local log=""
    local t=setmetatable({},{
      __unm=function(a) log=log.."u" return a end,
      __add=function(a,b) log=log.."a" return a end,
      __sub=function(a,b) log=log.."s" return a end,
      __mul=function(a,b) log=log.."m" return a end,
      __div=function(a,b) log=log.."d" return a end,
      __mod=function(a,b) log=log.."o" return a end,
      __pow=function(a,b) log=log.."p" return a end,
      __idiv=function(a,b) log=log.."i" return a end,
    })
    for i=1,1 do
      local a=-t+t
      local b=-t-t
      local c=-t*t
      local d=-t/t
      local e=-t%t
      local f=-t^t
      local g=-t//t
    end
    return log
  `
  assert.deepEqual(await exec(artifact(source, 'max')), await exec(source))

  const numeric = 'local out={} for i=1,4 do local a=-i+i local b=-i*i local c=-i/i out[#out+1]=a out[#out+1]=b out[#out+1]=c end return table.concat(out,",")'
  assert.deepEqual(await exec(artifact(numeric, 'max')), await exec(numeric))
})

test('consecutive producer consumer pairs use scoped locals with identical order and metamethods', async () => {
  const source = `
    local log=""
    local t1=setmetatable({},{__add=function(a,b) log=log.."a" return 1 end})
    local t2=setmetatable({},{__mul=function(a,b) log=log.."m" return 1 end})
    local t3=setmetatable({},{__sub=function(a,b) log=log.."s" return 1 end})
    for i=1,1 do
      local a=t1+t2*t3
      local b=t1*t2-t3
    end
    return log
  `
  assert.deepEqual(await exec(artifact(source, 'max')), await exec(source))

  const orderSource = `
    local events=""
    local function mark(name)
      events=events..name
      return 1
    end
    for i=1,1 do local a=mark("a")+mark("b")*mark("c") local b=mark("d")*mark("e")-mark("f") end
    return events
  `
  assert.deepEqual(await exec(artifact(orderSource, 'max')), await exec(orderSource))
})

test('numeric chain fusion rejects metamethods, nonnumeric constants, and live temporaries', async () => {
  const sources = [
    'local s=0 for i=1,4 do local a=i*3+7 s+=a end return s',
    'local s=0 for i=1,4 do local a=i*3+7 local b=a s+=b s+=a end return s',
    'local s=0 for i=1,4 do local a=i*3+7 local b=a local c=a s+=b+c end return s',
  ]
  for (const source of sources) assert.deepEqual(await exec(artifact(source, 'max')), await exec(source))

  const pattern = /for _i=(?:\w+\.)?\w+\[\d+\],(?:\w+\.)?\w+\[\d+\] do (.*?) end;/
  const combined = /_arithT\[1\]\(_arithT\[3\]\(_i,\w+\[\d+\]\),\w+\[\d+\]\)/
  const nonnumericOutput = artifact('local s=0 for i=1,4 do local a=i*"bad"+7 s+=a end return s', 'debug')
  const nonnumericRegion = nonnumericOutput.match(pattern)
  assert.ok(nonnumericRegion)
  assert.doesNotMatch(nonnumericRegion[1]!, combined)

  const metamethodSource = `
    local log=""
    local t=setmetatable({},{
      __mul=function(a,b) log=log.."m" return 1 end,
      __add=function(a,b) log=log.."a" return 1 end,
    })
    for i=1,1 do local a=t*3+7 end
    return log
  `
  assert.deepEqual(await exec(artifact(metamethodSource, 'max')), await exec(metamethodSource))
})

test('restricted native numeric-for preserves writes before arithmetic errors', async () => {
  const source = `
    local acc=0
    local ok,err=pcall(function()
      for i=1,1 do
        acc=1
        local x=i+"bad"
      end
    end)
    return ok,acc
  `
  const protectedSource = artifact(source, 'max')
  assert.deepEqual(await exec(protectedSource), await exec(source))
})

test('unobserved induction output register prologue is omitted conservatively', () => {
  const output = artifact('for i=1,10 do end', 'debug')
  const match = output.match(/for _i=(?:\w+\.)?\w+\[\d+\],(?:\w+\.)?\w+\[\d+\] do (.*?) end;/)
  assert.ok(match)
  assert.equal(match[1], '')
})

test('restricted native numeric-for region is selected only for safe pure +1 loops', () => {
  const pattern = /for _i=(?:\w+\.)?\w+\[\d+\],(?:\w+\.)?\w+\[\d+\] do/
  const selected = pattern.test(artifact('for i=1,10 do local x=i x=x+1 end', 'debug'))
  assert.equal(selected, true)
  assert.equal(pattern.test(artifact('for i=1,10 do print(i) end', 'debug')), false)
  assert.equal(pattern.test(artifact('for i=1,10 do break end', 'debug')), false)
  assert.equal(pattern.test(artifact('for i=1,10,2 do local x=i end', 'debug')), false)
})

const corpus = [
  'local s=0 for i=1,10 do s+=i end return s',
  'local s=0 for i=1,10,1 do s+=i end return s',
  'local s=0 for i=1,10,1.0 do s+=i end return s',
  'local s=0 for i=10,1 do s+=i end return s',
  'local s=0 for i=1,10 do s+=i if i==4 then break end end return s',
  'local s=0 for i=1,10 do if i%2==0 then continue end s+=i end return s',
  'local s=0 for i=1,10 do local x=i s+=x end return s',
  'local s=0 for i=1,10 do s=i end return s',
  'local s=0 for i=1,10 do i=i+1 s+=i end return s',
  'local s=0 for i=1,10 do local function f() return i end s+=f() end return s',
  'local s=0 for i=1,10 do local function f() return i end break end return s',
  'local s=0 for i=1,10 do if i==4 then break end s+=i end return s,i',
  'local t={} for i=1,4 do t[#t+1]=i end return table.concat(t,",")',
  'for i=1,4 do return i end',
  'local s=0 for i=1,4 do s+=i s+=1 end return s',
  'local s=0 for i=-0,1 do s+=i end return s',
  'local s=0 for i=1/0,1 do s+=i end return s',
  'for i=-1/0,1 do return i end',
  'local s=0 for i=0/0,1 do s+=i end return s',
  'local s=0 for i=1,1/0 do if i>100 then break end s+=i end return s',
  'local s=0 for i=1,-1/0 do s+=i end return s',
  'local s=0 for i=1,0/0 do s+=i end return s',
  'local s=0 for i=4503599627370496,4503599627370498 do s=i end return s',
  'local s=0 for i=9007199254740991,9007199254740992 do s=i break end return s',
  'local events="" local function mark(name,value) events=events..name return value end for i=mark("a",1),mark("b",4),mark("c",1) do events=events.."i"..i end return events',
  'local events="" local function mark(name,value) events=events..name return value end for i=mark("a",1),mark("b",4),mark("c",1) do events=events.."i"..i break end return events',
  'local events="" local function mark(name,value) events=events..name return value end for i=mark("a",1),mark("b",4),1 do local x=i end return events',
  'local events="" local function mark(name,value) events=events..name return value end for i=mark("a",1),mark("b",4),1 do local x=i end return events,i',
]

for (const level of ['debug', 'normal', 'max'] as const) {
  test(`FORLOOP1 preserves numeric-for semantics at ${level}`, async () => {
    for (const source of corpus) {
      const expected = await exec(source)
      const actual = await exec(artifact(source, level))
      assert.deepEqual(actual, expected, `mismatch for: ${source}`)
    }
  })
}
