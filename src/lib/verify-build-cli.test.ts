import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { createBuildManifest } from './build-integrity.js'

const root = resolve(import.meta.dirname, '..', '..')
const cli = join(root, 'src', 'cli', 'verify-build.ts')

test('verify-build CLI verifies matching artifacts and rejects accidental modification', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'luacentrix-verify-build-'))
  try {
    const artifactPath = join(directory, 'artifact.lua')
    const sourcePath = join(directory, 'source.lua')
    const manifestPath = join(directory, 'artifact.lua.manifest.json')
    const artifactText = 'return 1'
    const sourceText = 'return 1'
    writeFileSync(artifactPath, artifactText)
    writeFileSync(sourcePath, sourceText)
    const manifest = await createBuildManifest({
      source: readFileSync(sourcePath),
      artifact: readFileSync(artifactPath),
      compilerVersion: 'test-compiler',
      buildVersion: 'test-build',
      buildConfiguration: { profile: 'low' },
      transformationConfiguration: { schemaVersion: 1 },
      buildId: 'test-build-id',
      buildTimestamp: '2026-01-01T00:00:00.000Z',
    })
    writeFileSync(manifestPath, JSON.stringify(manifest, null, 2))
    const run = () => spawnSync(process.execPath, ['--import', 'tsx', cli, artifactPath, manifestPath, sourcePath], { cwd: root, encoding: 'utf8' })
    const verified = run()
    assert.equal(verified.status, 0, verified.stderr)
    assert.match(verified.stdout, /verified/)
    assert.match(verified.stdout, /artifact sha256/)
    assert.match(verified.stdout, /compiler test-compiler/)
    writeFileSync(artifactPath, `${artifactText} `)
    const rejected = run()
    assert.equal(rejected.status, 1)
    assert.match(rejected.stderr, /outputArtifactHash mismatch/)
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})

test('verify-build CLI rejects missing arguments', () => {
  const result = spawnSync(process.execPath, ['--import', 'tsx', cli], { cwd: root, encoding: 'utf8' })
  assert.equal(result.status, 2)
  assert.match(result.stderr, /Usage:/)
})
