import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { performance } from 'node:perf_hooks'
import { LuauState } from 'luau-web'
import { lex } from '../Centrix-Obfuscator/src/lexer/Lexer.js'
import { parseWithErrors } from '../Centrix-Obfuscator/src/parser/Parser.js'
import { regCompile } from '../Centrix-Obfuscator/src/vm/RegCompiler.js'
import { compileRegisterVM } from '../Centrix-Obfuscator/src/vm/VMBackend.js'
import { transformProtected } from '../src/lib/engine-core'

type RunResult = { medianMs: number; p95Ms: number; output: string }

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}

function percentile(sorted: number[], p: number): number {
  return sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * p) - 1)] ?? NaN
}

async function measure(code: string, runs = 5): Promise<RunResult> {
  const state = await LuauState.createAsync()
  let printed: string[] = []
  state.env.set('print', (...args: unknown[]) => printed.push(args.map(String).join(',')), true)
  try {
    const fn = state.loadstring(code, 'arith-hot-300', true)
    printed = []
    await fn()
    const output = printed.join('\n')
    printed = []
    const times: number[] = []
    for (let i = 0; i < runs; i++) {
      const start = performance.now()
      await fn()
      times.push(performance.now() - start)
      printed = []
    }
    times.sort((a, b) => a - b)
    return { medianMs: percentile(times, 0.5), p95Ms: percentile(times, 0.95), output }
  } finally {
    state.destroy()
  }
}

const source = readFileSync(new URL('./fixtures/arith-hot-300.lua', import.meta.url), 'utf8')
const snapshot = JSON.parse(readFileSync(new URL('./fixtures/arith-hot-300.snapshot.json', import.meta.url), 'utf8')) as {
  sourceSha256: string
  printedOutput: string
  printedOutputSha256: string
  original300MsWorkload: boolean
  verifiedOriginal300MsWorkload: boolean
  baselineStable: boolean
}
const native = await measure(source)
const sourceSha256 = sha256(source)
const printedOutputSha256 = sha256(native.output)
const snapshotMatches = sourceSha256 === snapshot.sourceSha256 &&
  native.output === snapshot.printedOutput &&
  printedOutputSha256 === snapshot.printedOutputSha256
const parsed = parseWithErrors(lex(source).tokens)
if (parsed.errors.length) throw new Error(parsed.errors.map(error => error.message).join('\n'))

const canonicalSource = compileRegisterVM(regCompile(parsed.ast), {
  seed: 1,
  options: { fold: true, hotChain: true, shuffle: true },
}).output
const canonical = await measure(canonicalSource)

const rows: { engine: string; result: RunResult }[] = [
  { engine: 'native', result: native },
  { engine: 'canonical-vm2', result: canonical },
  { engine: 'shipped-medium', result: await measure(await transformProtected(source, 'medium', 1, () => {}, undefined)) },
  { engine: 'shipped-max', result: await measure(await transformProtected(source, 'max', 1, () => {}, undefined)) },
]

for (const { engine, result } of rows) {
  console.log(JSON.stringify({
    workload: 'synthetic-arith-hot-300',
    verifiedOriginal300MsWorkload: snapshot.verifiedOriginal300MsWorkload,
    original300MsWorkload: snapshot.original300MsWorkload,
    baselineStable: snapshot.baselineStable,
    sourceSha256,
    printedOutputSha256,
    matchesSnapshot: snapshotMatches && result.output === native.output,
    engine,
    medianMs: result.medianMs,
    p95Ms: result.p95Ms,
    outputEqual: result.output === native.output,
    medianOverheadPct: native.medianMs > 0 ? (result.medianMs / native.medianMs - 1) * 100 : NaN,
    p95OverheadPct: native.p95Ms > 0 ? (result.p95Ms / native.p95Ms - 1) * 100 : NaN,
    meetsProtectedMedian350To400: result.medianMs >= 350 && result.medianMs <= 400,
    meetsProtectedP95350To400: result.p95Ms >= 350 && result.p95Ms <= 400,
    meetsRequiredMedianOverhead20PctApprox: native.medianMs > 0 && Math.abs((result.medianMs / native.medianMs - 1) * 100 - 20) <= 5,
    meetsRequiredP9533Point3PctApprox: native.p95Ms > 0 && Math.abs((result.p95Ms / native.p95Ms - 1) * 100 - (100 / 3)) <= 5,
  }))
}
