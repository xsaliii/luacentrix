import { spawnSync } from 'node:child_process'
import { mkdirSync, existsSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'

const ROOT = resolve(import.meta.dirname, '..')
const OUT = join(ROOT, 'bench', '.out')
const FIXTURES = join(ROOT, 'bench', 'fixtures')

function arg(name: string, fallback: string): string {
  const hit = process.argv.find(a => a.startsWith(`--${name}=`))
  return hit ? hit.slice(name.length + 3) : fallback
}

const fixtures = arg('fixtures', 'luable-example,arith-hot').split(',').filter(Boolean)
const profiles = arg('profiles', 'medium,max').split(',').filter(Boolean)
const seeds = arg('seeds', '1,7').split(',').map(Number).filter(n => Number.isFinite(n))
const runs = Number(arg('runs', '3'))
const warmup = Number(arg('warmup', '0'))
const engine = arg('engine', 'shipped')

function child(script: string, args: string[]): { stdout: string; stderr: string; status: number } {
  const res = spawnSync(process.execPath, ['--import', 'tsx', script, ...args], { encoding: 'utf8', cwd: ROOT })
  return { stdout: res.stdout ?? '', stderr: res.stderr ?? '', status: res.status ?? 1 }
}

function sentinel(stdout: string, tag: string): string | null {
  const m = stdout.match(new RegExp(`@@${tag}@@(.*?)@@END@@`))
  return m ? m[1] : null
}

interface RunResult { stdout: string; ms: number; error: string | null }

function runFile(file: string): RunResult {
  const res = child(join(ROOT, 'bench', '_runner.ts'), [file])
  const b64 = sentinel(res.stdout, 'LUABLE')
  const ms = Number(sentinel(res.stdout, 'MS') ?? 'NaN')
  const errB64 = sentinel(res.stdout, 'ERR') ?? ''
  if (b64 === null) {
    return { stdout: '', ms: NaN, error: `runner failed (status ${res.status}): ${res.stderr.slice(0, 400)}` }
  }
  const error = Buffer.from(errB64, 'base64').toString('utf8') || null
  return { stdout: Buffer.from(b64, 'base64').toString('utf8'), ms, error }
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

mkdirSync(OUT, { recursive: true })
const rows: string[] = []
rows.push('fixture,profile,seed,bytes,gen_ms,native_median_ms,obf_median_ms,ratio,stdout_equal,error')

for (const fixtureName of fixtures) {
  const nativeFile = join(FIXTURES, `${fixtureName}.lua`)
  if (!existsSync(nativeFile)) { console.error(`skip missing fixture: ${nativeFile}`); continue }

  const nativeRuns: RunResult[] = []
  for (let i = 0; i < warmup; i++) runFile(nativeFile)
  for (let i = 0; i < runs; i++) nativeRuns.push(runFile(nativeFile))
  const native = nativeRuns.filter(r => r.error === null)
  if (native.length === 0) {
    console.error(`[${fixtureName}] native run failed: ${nativeRuns[0]?.error}`)
    rows.push([fixtureName, 'native', '', '', '', '', '', '', 'n/a', 'native_failed'].join(','))
    continue
  }
  const nativeMedian = median(native.map(r => r.ms))
  const nativeStdout = native[0].stdout

  for (const profile of profiles) {
    for (const seed of seeds) {
      const artifactFile = join(OUT, `${fixtureName}.${profile}.${seed}.lua`)
      const gen = child(join(ROOT, 'bench', '_gen.ts'), [nativeFile, profile, String(seed), artifactFile, engine])
      const genMs = Number(sentinel(gen.stdout, 'GEN') ?? 'NaN')
      const bytes = Number(sentinel(gen.stdout, 'BYTES') ?? 'NaN')
      if (!Number.isFinite(genMs)) {
        rows.push([fixtureName, profile, seed, '', '', nativeMedian.toFixed(3), '', '', '', `gen_failed:${gen.stderr.slice(0, 160)}`].join(','))
        continue
      }

      const obfRuns: RunResult[] = []
      for (let i = 0; i < warmup; i++) runFile(artifactFile)
      for (let i = 0; i < runs; i++) obfRuns.push(runFile(artifactFile))
      const good = obfRuns.filter(r => r.error === null)
      const obfMedian = good.length ? median(good.map(r => r.ms)) : NaN
      const equal = good.length > 0 && good.every(r => r.stdout === nativeStdout)
      const ratio = Number.isFinite(obfMedian) ? obfMedian / nativeMedian : NaN
      const err = good.length === 0 ? (obfRuns[0]?.error ?? 'no_good_runs').replace(/[\r\n,]/g, ' ') : ''

      rows.push([
        fixtureName, profile, seed, bytes,
        genMs.toFixed(1), nativeMedian.toFixed(3),
        Number.isFinite(obfMedian) ? obfMedian.toFixed(3) : '',
        Number.isFinite(ratio) ? ratio.toFixed(2) : '',
        equal ? 'yes' : 'no', err,
      ].join(','))
      const tag = `[${fixtureName} ${profile} s${seed}]`
      if (!Number.isFinite(obfMedian)) console.error(`${tag} obf run failed: ${err}`)
      else console.error(`${tag} ratio=${ratio.toFixed(2)}x equal=${equal ? 'yes' : 'NO'} bytes=${bytes} gen=${genMs.toFixed(0)}ms`)
    }
  }
}

for (const row of rows) console.log(row)
if (process.argv.includes('--clean')) rmSync(OUT, { recursive: true, force: true })
