import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { LuauState } from 'luau-web'
import { transformProtected } from '../src/lib/engine-core'
import { deriveParams } from '../Centrix-Obfuscator/src/vm/params'

const fixture = process.argv[2] ?? resolve(import.meta.dirname, 'fixtures', 'luable-example.lua')
let source = ''
try { source = readFileSync(fixture, 'utf8') } catch { source = 'local x=0 for i=1,20 do x+=i end return x' }

async function measure(input: string): Promise<{ ms: number; value: unknown }> {
  const state = await LuauState.createAsync()
  state.env.set('loadstring', (code: string) => state.loadstring(code, 'bench-dynamic', true), true)
  try {
    const fn = state.loadstring(input, 'bench-measure', true)
    const start = performance.now()
    const value = await fn()
    return { ms: Math.round(performance.now() - start), value }
  } finally { state.destroy() }
}

const native = await measure(source)
const params = deriveParams(4242)
const rows: string[] = []
for (const profile of ['low', 'medium', 'max'] as const) {
  for (let seed = 1; seed <= 5; seed++) {
    const start = performance.now()
    const output = await transformProtected(source, profile, seed, () => {})
    const generation = Math.round(performance.now() - start)
    const result = await measure(output)
    const actualPath = profile === 'low' ? 'native' : profile === 'max' ? 'native+adaptive' : 'native'
    rows.push([profile, seed, new TextEncoder().encode(output).length, generation, result.ms, JSON.stringify(result.value) === JSON.stringify(native.value), actualPath].join(','))
  }
}
console.log('profile,seed,bytes,generation_ms,run_ms,equivalent,vm_path')
for (const row of rows) console.log(row)
