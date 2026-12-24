import test from 'node:test'
import assert from 'node:assert/strict'
import {
  canonicalize,
  createBuildManifest,
  sha256Hex,
  verifyBuildManifest,
} from './build-integrity'

const options = {
  source: 'local x=1 return x',
  artifact: 'local a=1 return a',
  compilerVersion: '2.0.0',
  buildVersion: 'test-build',
  buildConfiguration: { profile: 'medium', randomization: { mode: 'reproducible', seed: 7 } },
  transformationConfiguration: { identifierRenaming: true, constantPool: true },
  buildId: 'build-1',
  buildTimestamp: '2026-01-01T00:00:00.000Z',
}

test('SHA-256 hashes exact source and artifact bytes', async () => {
  assert.equal(await sha256Hex(''), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855')
  assert.equal(await sha256Hex(new Uint8Array([0, 1, 2, 255])), await sha256Hex(new Uint8Array([0, 1, 2, 255])))
  assert.notEqual(await sha256Hex('a'), await sha256Hex('b'))
})

test('creates and verifies a complete external build manifest', async () => {
  const manifest = await createBuildManifest(options)
  assert.equal(manifest.schemaVersion, 1)
  assert.equal(manifest.hashAlgorithm, 'SHA-256')
  assert.equal(manifest.inputSourceHash, await sha256Hex(options.source))
  assert.equal(manifest.outputArtifactHash, await sha256Hex(options.artifact))
  assert.deepEqual(manifest.buildConfiguration, options.buildConfiguration)
  assert.deepEqual(manifest.transformationConfiguration, options.transformationConfiguration)
  const result = await verifyBuildManifest(manifest, options.artifact, options.source, {
    compilerVersion: options.compilerVersion,
    buildVersion: options.buildVersion,
    buildConfiguration: options.buildConfiguration,
    transformationConfiguration: options.transformationConfiguration,
    buildId: options.buildId,
    buildTimestamp: options.buildTimestamp,
  })
  assert.deepEqual(result, { ok: true, errors: [] })
})

test('detects accidental artifact modification', async () => {
  const manifest = await createBuildManifest(options)
  const result = await verifyBuildManifest(manifest, `${options.artifact} `)
  assert.equal(result.ok, false)
  assert.ok(result.errors.includes('outputArtifactHash mismatch'))
})

test('detects source modification when source verification is requested', async () => {
  const manifest = await createBuildManifest(options)
  const result = await verifyBuildManifest(manifest, options.artifact, `${options.source} `)
  assert.equal(result.ok, false)
  assert.ok(result.errors.includes('inputSourceHash mismatch'))
})

test('rejects version, configuration, transformation, build id, and timestamp mismatches', async () => {
  const manifest = await createBuildManifest(options)
  const result = await verifyBuildManifest(manifest, options.artifact, undefined, {
    compilerVersion: '1.1.0',
    buildVersion: 'other',
    buildConfiguration: { profile: 'max' },
    transformationConfiguration: { identifierRenaming: false },
    buildId: 'build-2',
    buildTimestamp: '2026-01-02T00:00:00.000Z',
  })
  assert.equal(result.ok, false)
  for (const error of [
    'compilerVersion mismatch',
    'buildVersion mismatch',
    'buildConfiguration mismatch',
    'transformationConfiguration mismatch',
    'buildId mismatch',
    'buildTimestamp mismatch',
  ]) assert.ok(result.errors.includes(error), error)
})

test('rejects corrupted or unsupported manifests', async () => {
  const manifest = await createBuildManifest(options)
  const corrupted = { ...manifest, schemaVersion: 99, hashAlgorithm: 'SHA-1', outputArtifactHash: 'bad' }
  const result = await verifyBuildManifest(corrupted as never, options.artifact)
  assert.equal(result.ok, false)
  assert.ok(result.errors.some(error => error.includes('unsupported schemaVersion')))
  assert.ok(result.errors.some(error => error.includes('unsupported hashAlgorithm')))
  assert.ok(result.errors.includes('outputArtifactHash mismatch'))
})

test('canonicalization is stable across object key insertion order', () => {
  assert.equal(canonicalize({ b: 1, a: { d: 2, c: 3 } }), canonicalize({ a: { c: 3, d: 2 }, b: 1 }))
})
