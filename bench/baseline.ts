import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { cpus, hostname, platform, release } from 'node:os'
import { resolve } from 'node:path'

const ROOT = resolve(import.meta.dirname, '..')
const arg = (name: string, fallback: string): string => {
  const hit = process.argv.find(value => value.startsWith(`--${name}=`))
  return hit ? hit.slice(name.length + 3) : fallback
}

const fixture = arg('fixtures', 'arith-hot')
const profile = arg('profiles', 'medium')
const seed = arg('seeds', '1')
const runs = arg('runs', '30')
const warmup = arg('warmup', '5')

const result = spawnSync(process.execPath, [
  '--import', 'tsx', resolve(ROOT, 'bench', 'luable.ts'),
  `--fixtures=${fixture}`, `--profiles=${profile}`, `--seeds=${seed}`, `--runs=${runs}`, `--warmup=${warmup}`,
], { encoding: 'utf8', cwd: ROOT })
if (result.status !== 0) {
  process.stderr.write(result.stderr ?? '')
  process.exit(result.status ?? 1)
}

const row = (result.stdout ?? '').split('\n').find(line => line.startsWith(`${fixture},${profile},${seed},`))
if (!row) {
  process.stderr.write(result.stdout ?? '')
  process.exit(1)
}
const [, , , bytes, genMs, nativeMs, obfMs, ratio, equal, error] = row.split(',')
const artifactPath = resolve(ROOT, 'bench', '.out', `${fixture}.${profile}.${seed}.lua`)
let artifactSha = ''
try { artifactSha = createHash('sha256').update(readFileSync(artifactPath)).digest('hex') } catch { artifactSha = '' }
const baseline = {
  machine: { hostname: hostname(), platform: platform(), release: release(), cpu: cpus()[0]?.model ?? 'unknown', cores: cpus().length },
  date: new Date().toISOString(),
  fixture,
  profile,
  seed: Number(seed),
  runs: Number(runs),
  warmup: Number(warmup),
  bytes: Number(bytes),
  artifactSha,
  genMs: Number(genMs),
  nativeMs: Number(nativeMs),
  obfMs: Number(obfMs),
  ratio: Number(ratio),
  stdoutEqual: equal === 'yes',
  error: error ?? '',
}
writeFileSync(resolve(ROOT, 'bench', 'baseline.json'), JSON.stringify(baseline, null, 2) + '\n')
console.log(JSON.stringify(baseline, null, 2))
