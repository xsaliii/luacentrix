import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'

const ROOT = resolve(import.meta.dirname, '..')

function arg(name: string, fallback: string): string {
  const hit = process.argv.find(a => a.startsWith(`--${name}=`))
  return hit ? hit.slice(name.length + 3) : fallback
}

const profile = arg('profile', 'medium')
const seed = arg('seed', '1')

const res = spawnSync(process.execPath, [
  '--import', 'tsx', resolve(ROOT, 'bench', 'luable.ts'),
  '--fixtures=arith-hot', `--profiles=${profile}`, `--seeds=${seed}`, '--runs=3',
], { encoding: 'utf8', cwd: ROOT })

process.stdout.write(res.stdout ?? '')
process.stderr.write(res.stderr ?? '')
process.exit(res.status ?? 1)
