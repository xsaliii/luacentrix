import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { LuauState } from 'luau-web'
import { transformProtected } from '../../src/lib/engine-core'

const file = process.argv[2] ?? resolve(import.meta.dirname, '..', '..', 'bench', 'fixtures', 'luable-example.lua')
const source = readFileSync(file, 'utf8')

async function measure(input: string): Promise<{ ms: number; value: unknown }> {
  const state = await LuauState.createAsync()
  state.env.set('loadstring', (code: string) => state.loadstring(code, 'd', true), true)
  try {
    const fn = state.loadstring(input, 'bench', true)
    const start = performance.now()
    const value = await fn()
    return { ms: Math.round(performance.now() - start), value }
  } finally { state.destroy() }
}

const native = await measure(source)
console.log(`native: ${native.ms}ms`)

for (const profile of ['low', 'medium', 'max'] as const) {
  const times: number[] = []
  let bytes = 0
  let equivalent = true
  for (let seed = 1; seed <= 5; seed++) {
    const output = await transformProtected(source, profile, seed, () => {})
    bytes = output.length
    const result = await measure(output)
    times.push(result.ms)
    if (JSON.stringify(result.value) !== JSON.stringify(native.value)) equivalent = false
  }
  const sorted = [...times].sort((a, b) => a - b)
  console.log(`${profile}: bytes=${bytes} runs=[${times.join(',')}] median=${sorted[2]}ms ratio=${(sorted[2] / native.ms).toFixed(1)}x equivalent=${equivalent}`)
}
