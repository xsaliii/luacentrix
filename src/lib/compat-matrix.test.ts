import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { transformProtected } from './engine-core'

test('compatibility matrix passes every sandbox shape', async () => {
  const root = resolve(import.meta.dirname, '..', '..')
  const source = readFileSync(resolve(root, 'bench', 'fixtures', 'arith-hot.lua'), 'utf8')
  const artifact = await transformProtected(source, 'medium', 4242, () => {})
  const dir = mkdtempSync(join(tmpdir(), 'lc-compat-'))
  try {
    const artifactFile = join(dir, 'artifact.lua')
    const nativeFile = join(dir, 'native.lua')
    writeFileSync(artifactFile, artifact)
    writeFileSync(nativeFile, source)
    const res = spawnSync(process.execPath, ['--import', 'tsx', resolve(root, 'bench', 'compat.ts'), artifactFile, nativeFile], { cwd: root, encoding: 'utf8' })
    const output = `${res.stdout ?? ''}${res.stderr ?? ''}`
    assert.equal(res.status, 0, output)
    for (const shape of ['full', 'luau-stripped', 'executor', 'empty-g']) assert.match(output, new RegExp(`${shape}\\s+PASS`))
    assert.match(output, /lua51\s+(PASS|SKIP \((Luau-only syntax|no lua interpreter)\))/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
