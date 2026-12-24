import { LuauState } from 'luau-web'
import { transformProtected } from '../src/lib/engine-core'

const workloads: Record<string, string> = {
  W1arith: 'local s=0.0 for i=1,2000000 do s=s+i*1.5-0.25 end return s',
  W2fib: 'local function f(n) if n<2 then return n end return f(n-1)+f(n-2) end return f(24)',
  W3table: 'local t={} for i=1,100000 do t[i]=100001-i end table.sort(t) local s=0 for i=1,100000 do s=s+t[i] end return s',
  W4string: 'local s="" for i=1,20000 do s=s..tostring(i%97) end return #s',
  W5closure: 'local function mk() local x=0 return function() x+=1 return x end end local g=mk() local s=0 for i=1,1000000 do s=s+g() end return s',
  W6meta: 'local mt={__add=function(a,b) return {v=a.v+b.v} end,__index={}} local a=setmetatable({v=1},mt) local b=setmetatable({v=2},mt) local s=0 for i=1,200000 do a=a+b s=s+a.v end return s',
  W7loops: 'local s=0 local i=0 while i<1000000 do i+=1 s=s+i%7 end local j=0 repeat j+=1 s=s+j%5 until j>=500000 return s',
  W8generic: 'local t={} for i=1,1000 do t[i]=i end local s=0 for k,v in ipairs(t) do s=s+v end local c=0 for k in pairs({a=1,b=2,c=3}) do c+=1 end return s+c',
}

async function measure(input: string): Promise<{ ms: number; value: unknown }> {
  const state = await LuauState.createAsync()
  state.env.set('loadstring', (code: string) => state.loadstring(code, 'd', true), true)
  try {
    const fn = state.loadstring(input, 'bench', true)
    const start = performance.now()
    const value = await fn()
    return { ms: performance.now() - start, value }
  } finally {
    state.destroy()
  }
}

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b)
  return s[Math.floor(s.length / 2)]!
}

const profile = (process.argv[2] ?? 'max') as 'low' | 'medium' | 'max'
const ratios: number[] = []
for (const [name, src] of Object.entries(workloads)) {
  const nativeFirst = await measure(src)
  await measure(src)
  const nativeTimes: number[] = []
  for (let i = 0; i < 3; i++) nativeTimes.push((await measure(src)).ms)
  const nativeMs = median(nativeTimes)
  const nativeValue = nativeFirst.value
  const output = await transformProtected(src, profile, 4242, () => {})
  const obfTimes: number[] = []
  let equivalent = true
  for (let i = 0; i < 3; i++) {
    const r = await measure(output)
    obfTimes.push(r.ms)
    if (JSON.stringify(r.value) !== JSON.stringify(nativeValue)) equivalent = false
  }
  const obfMs = median(obfTimes)
  const ratio = obfMs / Math.max(nativeMs, 0.001)
  ratios.push(ratio)
  console.log(`${name}: bytes=${output.length} native=${nativeMs.toFixed(1)}ms obf=${obfMs.toFixed(1)}ms ratio=${ratio.toFixed(2)}x equivalent=${equivalent}`)
}
const geo = Math.exp(ratios.reduce((a, r) => a + Math.log(r), 0) / ratios.length)
console.log(`geomean ratio=${geo.toFixed(2)}x worst=${Math.max(...ratios).toFixed(2)}x profile=${profile}`)
