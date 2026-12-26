import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, extname, join, resolve } from 'node:path'
import { LuauState } from 'luau-web'
import { transformProtected } from '../src/lib/engine-core'

type ManifestEntry = {
  name: string
  fixture: string
  artifact: string
  profile: 'medium' | 'max'
  seed: number
  generationMs: number
  bytes: number
  sha256: string
}

type Measurement = {
  name: string
  bytes: number
  medianMs: number
  p95Ms: number
  nativeMedianMs: number
  ratio: number
  equivalent: boolean
  error: string | null
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.floor(sorted.length / 2)]!
}

function describe(value: unknown): string {
  if (typeof value === 'function') return '[function]'
  if (typeof value === 'number' && Number.isNaN(value)) return 'nan'
  if (value === Infinity) return 'inf'
  if (value === -Infinity) return '-inf'
  if (value === undefined) return 'nil'
  try {
    const json = JSON.stringify(value)
    if (json !== undefined) return json
  } catch {
    return String(value)
  }
  return String(value)
}

function hashText(parts: string[]): string {
  return createHash('sha256').update(parts.join('\n')).digest('hex').slice(0, 24)
}

async function runProgram(code: string, runs: number, warmups: number): Promise<{ times: number[]; digest: string; error: string | null }> {
  const state = await LuauState.createAsync()
  const lines: string[] = []
  state.env.set('print', (...args: unknown[]) => {
    lines.push(args.map(describe).join('\t'))
  }, true)
  state.env.set('loadstring', (source: string) => state.loadstring(source, 'dynamic', true), true)
  try {
    const fn = state.loadstring(code, 'ab', true)
    for (let i = 0; i < warmups; i++) await fn()
    lines.length = 0
    const times: number[] = []
    let result: unknown
    for (let i = 0; i < runs; i++) {
      const start = performance.now()
      result = await fn()
      times.push(performance.now() - start)
    }
    return { times, digest: hashText([...lines, describe(result)]), error: null }
  } catch (error) {
    return { times: [], digest: '', error: String(error).slice(0, 300) }
  } finally {
    state.destroy()
  }
}

function readManifest(directory: string): ManifestEntry[] {
  return JSON.parse(readFileSync(join(directory, 'manifest.json'), 'utf8')) as ManifestEntry[]
}

async function emit(outDirectory: string, seed: number, profile: 'medium' | 'max', fixtures: string[]): Promise<void> {
  mkdirSync(outDirectory, { recursive: true })
  const manifest: ManifestEntry[] = []
  for (let index = 0; index < fixtures.length; index++) {
    const fixture = resolve(fixtures[index]!)
    const source = readFileSync(fixture, 'utf8')
    const stem = basename(fixture, extname(fixture))
    const name = `${index}-${stem}-${profile}-${seed}`
    const started = performance.now()
    const artifact = await transformProtected(source, profile, seed, () => {})
    const generationMs = performance.now() - started
    const artifactName = `${name}.lua`
    writeFileSync(join(outDirectory, artifactName), artifact)
    manifest.push({
      name,
      fixture,
      artifact: artifactName,
      profile,
      seed,
      generationMs,
      bytes: Buffer.byteLength(artifact),
      sha256: createHash('sha256').update(artifact).digest('hex'),
    })
    console.log(`${name} bytes=${Buffer.byteLength(artifact)} generation_ms=${generationMs.toFixed(1)}`)
  }
  writeFileSync(join(outDirectory, 'manifest.json'), JSON.stringify(manifest, null, 2))
}

async function measure(directory: string, runs: number, warmups: number): Promise<void> {
  for (const entry of readManifest(directory)) {
    const artifact = readFileSync(join(directory, entry.artifact), 'utf8')
    const source = readFileSync(entry.fixture, 'utf8')
    const native = await runProgram(source, runs, warmups)
    const protectedRun = await runProgram(artifact, runs, warmups)
    const nativeMedianMs = median(native.times)
    const medianMs = median(protectedRun.times)
    const sorted = [...protectedRun.times].sort((a, b) => a - b)
    const result: Measurement = {
      name: entry.name,
      bytes: entry.bytes,
      medianMs,
      p95Ms: sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1)] ?? 0,
      nativeMedianMs,
      ratio: medianMs / Math.max(nativeMedianMs, 0.0001),
      equivalent: native.error === null && protectedRun.error === null && native.digest === protectedRun.digest,
      error: native.error ?? protectedRun.error,
    }
    console.log(JSON.stringify(result))
  }
}

const [command, directory, third, fourth, ...rest] = process.argv.slice(2)
if (!command || !directory) {
  console.error('usage: protection-ab emit <out> <seed> <profile> <fixtures...> | protection-ab measure <dir> <runs> <warmups>')
  process.exit(2)
}
if (command === 'emit') {
  if (third === undefined || (fourth !== 'medium' && fourth !== 'max')) throw new Error('emit requires a seed and profile')
  await emit(directory, Number(third), fourth, rest)
} else if (command === 'measure') {
  await measure(directory, Number(third ?? 10), Number(fourth ?? 3))
} else {
  throw new Error(`Unknown command ${command}`)
}
