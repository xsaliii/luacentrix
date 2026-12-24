import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, statSync, mkdtempSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'

const ROOT = resolve(import.meta.dirname, '..', '..')
const GEN = join(ROOT, 'bench', '_gen.ts')
const FIXTURE = join(ROOT, 'bench', 'fixtures', 'luable-example.lua')

function sha() {
  const dir = mkdtempSync(join(tmpdir(), 'centrix-det-'))
  try {
    return (profile: string, seed: number): string => {
      const out = join(dir, `${profile}-${seed}.lua`)
      const res = spawnSync(process.execPath, ['--import', 'tsx', GEN, FIXTURE, profile, String(seed), out], { encoding: 'utf8', cwd: ROOT })
      const m = (res.stdout ?? '').match(/@@SHA@@(.*?)@@END@@/)
      assert.ok(m, `generation failed: ${res.stderr?.slice(0, 500)}`)
      assert.ok(existsSync(out), 'artifact not written')
      return m![1]
    }
  } finally {
    setImmediate(() => rmSync(dir, { recursive: true, force: true }))
  }
}

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) walk(full, out)
    else if (full.endsWith('.ts')) out.push(full)
  }
  return out
}

test('Same seed yields byte-identical output across separate child processes', { skip: !existsSync(FIXTURE) }, () => {
  const hash = sha()
  for (const profile of ['medium', 'max'] as const) {
    const a = hash(profile, 777)
    const b = hash(profile, 777)
    assert.equal(a, b, `${profile}: determinism broken across child processes`)
  }
})

test('Different seeds yield different output', { skip: !existsSync(FIXTURE) }, () => {
  const hash = sha()
  assert.notEqual(hash('medium', 101), hash('medium', 202))
})

test('Generated artifact contains no banned identifier markers', { skip: !existsSync(FIXTURE) }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'centrix-mark-'))
  try {
    const out = join(dir, 'artifact.lua')
    const res = spawnSync(process.execPath, ['--import', 'tsx', GEN, FIXTURE, 'max', '4242', out], { encoding: 'utf8', cwd: ROOT })
    assert.ok(existsSync(out), `generation failed: ${res.stderr?.slice(0, 500)}`)
    const text = readFileSync(out, 'utf8')
    const banned = [
      'LUACENTRIX', 'LuaCentrix', 'CANARY', 'DIGEST', 'GUARD', 'Clyde',
      'bytecode integrity check failed', '_cffs_', 'local function d1',
      'local _vf=', 'local _d1,_d2',
    ]
    for (const marker of banned) {
      assert.ok(!text.includes(marker), `artifact leaked banned token: ${marker}`)
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('Build sources contain no nondeterministic time/random constructors', () => {
  const targets = [
    ...walk(join(ROOT, 'Centrix-Obfuscator', 'src', 'vm')),
    join(ROOT, 'src', 'lib', 'engine-core.ts'),
    join(ROOT, 'src', 'lib', 'engine-presets.ts'),
    join(ROOT, 'src', 'lib', 'engine.ts'),
  ].filter(existsSync)
  const banned = /Math\.random|Date\.now|new Date\s*\(/
  const offenders: string[] = []
  for (const file of targets) {
    const text = readFileSync(file, 'utf8')
    text.split('\n').forEach((line, i) => {
      if (banned.test(line)) offenders.push(`${file}:${i + 1}: ${line.trim()}`)
    })
  }
  assert.deepEqual(offenders, [], `nondeterministic constructors found:\n${offenders.join('\n')}`)
})
