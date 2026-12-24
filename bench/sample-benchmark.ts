import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { LuauState } from 'luau-web'
import { transformProtected } from '../src/lib/engine-core'
import { lex } from '../Centrix-Obfuscator/src/lexer/Lexer'
import { parseWithErrors } from '../Centrix-Obfuscator/src/parser/Parser'
import { regCompile } from '../Centrix-Obfuscator/src/vm/RegCompiler'
import { generateVM2 } from '../Centrix-Obfuscator/src/vm/vm2/generator'

const file = 'bench/fixtures/luable-example.lua'
const source = readFileSync(file, 'utf8')

function ast(s: string) {
  const t = lex(s)
  if (t.errors.length) throw new Error(t.errors.map(e => e.message).join('\n'))
  const p = parseWithErrors(t.tokens)
  if (p.errors.length) throw new Error(p.errors.map(e => e.message).join('\n'))
  return p.ast
}

async function measure(code: string, runs: number) {
  const state = await LuauState.createAsync()
  const lines: string[] = []
  state.env.set('print', (...args: unknown[]) => { lines.push(args.map(a => typeof a === 'string' ? a : String(a)).join('\t')) }, true)
  state.env.set('loadstring', (code: string) => state.loadstring(code, 'dynamic', true), true)
  try {
    const fn = state.loadstring(code, 'bench', true)
    for (let i = 0; i < 5; i++) await fn()
    lines.length = 0
    const times: number[] = []
    for (let i = 0; i < runs; i++) {
      const t = performance.now()
      await fn()
      times.push(performance.now() - t)
    }
    times.sort((a, b) => a - b)
    const median = times[Math.floor(times.length / 2)]!
    const p95 = times[Math.min(times.length - 1, Math.ceil(times.length * 0.95) - 1)]!
    return { median, p95, min: times[0]!, max: times[times.length - 1]!, digest: createHash('sha256').update(lines.join('\n')).digest('hex').slice(0, 16) }
  } finally { state.destroy() }
}

const artifacts: Array<[string, string]> = []
for (const p of ['low', 'medium', 'max'] as const) {
  const t0 = performance.now()
  try { artifacts.push([p, await transformProtected(source, p, 4242, () => {})]) }
  catch (e) { console.log(`${p}: generation FAILED ${e instanceof Error ? e.message.slice(0, 180) : e}`); continue }
  console.log(`${p}: gen=${(performance.now() - t0).toFixed(0)}ms`)
}
try { artifacts.push(['vm2-max', generateVM2(regCompile(ast(source)), { level: 'max', seed: 4242 })]) }
catch (e) { console.log(`vm2-max: generation FAILED ${e instanceof Error ? e.message.slice(0, 180) : e}`) }

const RUNS = 30
const literals = Array.from(source.matchAll(/"([^"\\]*(?:\\.[^"\\]*)*)"|'([^'\\]*(?:\\.[^'\\]*)*)'/g)).map(m => m[1] ?? m[2] ?? '').filter(s => s.length >= 4)

const nativeMedians: number[] = []
let nativeDigest = ''
for (let rep = 1; rep <= 3; rep++) {
  const native = await measure(source, RUNS)
  nativeMedians.push(native.median)
  nativeDigest = native.digest
  console.log(`rep${rep} native: median=${native.median.toFixed(1)}ms p95=${native.p95.toFixed(1)}ms min=${native.min.toFixed(1)}ms max=${native.max.toFixed(1)}ms bytes=${Buffer.byteLength(source)} digest=${native.digest}`)
  if (rep === 3) break
  for (const [name, code] of artifacts) {
    try {
      const r = await measure(code, RUNS)
      const leaks = literals.filter(s => code.includes(s)).length
      console.log(`rep${rep} ${name}: median=${r.median.toFixed(1)}ms p95=${r.p95.toFixed(1)}ms min=${r.min.toFixed(1)}ms max=${r.max.toFixed(1)}ms bytes=${Buffer.byteLength(code)} ratio=${(r.median / native.median).toFixed(2)}x digest=${r.digest} match=${r.digest === native.digest} leaks=${leaks}`)
    } catch (e) {
      console.log(`rep${rep} ${name}: execution FAILED ${e instanceof Error ? e.message.slice(0, 180) : e}`)
    }
  }
}
const nativeMedian = nativeMedians.sort((a, b) => a - b)[1]!
console.log(`native aggregate median=${nativeMedian.toFixed(1)}ms`)
for (const [name, code] of artifacts) {
  try {
    const r = await measure(code, RUNS)
    const leaks = literals.filter(s => code.includes(s)).length
    console.log(`final ${name}: median=${r.median.toFixed(1)}ms p95=${r.p95.toFixed(1)}ms bytes=${Buffer.byteLength(code)} ratio=${(r.median / nativeMedian).toFixed(2)}x overhead=${(((r.median - nativeMedian) / nativeMedian) * 100).toFixed(1)}% digest=${r.digest} match=${r.digest === nativeDigest} leaks=${leaks}`)
  } catch (e) {
    console.log(`final ${name}: execution FAILED ${e instanceof Error ? e.message.slice(0, 180) : e}`)
  }
}
