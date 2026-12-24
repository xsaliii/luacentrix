import test from 'node:test'
import assert from 'node:assert/strict'
import { obfuscateSource, obfuscateSourceWithManifest } from './engine'
import { verifyBuildManifest } from './build-integrity'

const source = `
local message="hello"
local function greet(name) return message .. " " .. name end
return greet("world")
`

test('reproducible mode produces byte-identical output and manifests for identical inputs', async () => {
  const options = {
    seed: 123456,
    reproducible: true,
    buildId: 'reproducible-build',
    buildTimestamp: '2026-01-01T00:00:00.000Z',
    compilerVersion: '2.0.0-test',
    buildVersion: 'test-release',
  }
  const first = await obfuscateSourceWithManifest(source, 'medium', options)
  const second = await obfuscateSourceWithManifest(source, 'medium', options)
  assert.equal(first.output, second.output)
  assert.deepEqual(first.manifest, second.manifest)
  const verification = await verifyBuildManifest(first.manifest, first.output, source, {
    compilerVersion: options.compilerVersion,
    buildVersion: options.buildVersion,
    buildConfiguration: first.manifest.buildConfiguration,
    transformationConfiguration: first.manifest.transformationConfiguration,
    buildId: options.buildId,
    buildTimestamp: options.buildTimestamp,
  })
  assert.deepEqual(verification, { ok: true, errors: [] })
})

test('reproducible mode requires an explicit seed and rejects invalid seeds', async () => {
  await assert.rejects(() => obfuscateSourceWithManifest(source, 'low', { reproducible: true }), /explicit seed/)
  for (const seed of [-1, 1.5, 0x100000000, Number.NaN, Number.POSITIVE_INFINITY]) {
    await assert.rejects(() => obfuscateSourceWithManifest(source, 'low', { seed }), /seed must be an integer/)
  }
})

test('existing obfuscateSource API still returns generated Luau only', async () => {
  const output = await obfuscateSource(source, 'low')
  assert.equal(typeof output, 'string')
  assert.ok(output.length > 0)
})
