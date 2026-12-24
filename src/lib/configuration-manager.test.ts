import test from 'node:test'
import assert from 'node:assert/strict'
import {
  CONFIGURATION_SCHEMA_VERSION,
  DEFAULT_CONFIGURATION,
  configurationForPreset,
  migrateConfiguration,
  validateConfiguration,
} from './configuration-manager'

test('applies explicit defaults and validates all configuration areas', () => {
  const config = validateConfiguration({})
  assert.equal(config.schemaVersion, CONFIGURATION_SCHEMA_VERSION)
  assert.equal(config.preset, 'Balanced')
  assert.deepEqual(config.transformations, DEFAULT_CONFIGURATION.transformations)
  assert.deepEqual(config.optimizations, DEFAULT_CONFIGURATION.optimizations)
  assert.equal(config.identifierTransformation, 'seeded-scope-aware')
  assert.equal(config.randomizationMode, 'fresh')
  assert.equal(config.reproducible, false)
  assert.equal(config.vmBackend, 'native-source')
  assert.equal(config.outputFormat, 'luau')
  assert.equal(config.compatibility.target, 'roblox-luau')
  assert.equal(config.compatibility.generatedComments, false)
  assert.equal(config.compatibility.allowUnsupportedConstructs, false)
  assert.ok(config.performanceBudgets.maxRuntimeOverheadMedian <= 0.2)
  assert.ok(config.performanceBudgets.maxRuntimeOverheadP95 <= 1 / 3 + Number.EPSILON)
  assert.equal(config.diagnosticLevel, 'warn')
})

test('rejects unknown root, nested, transformation, and optimization options', () => {
  for (const input of [
    { unknown: true },
    { compatibility: { unknown: true } },
    { performanceBudgets: { unknown: true } },
    { transformations: { unknown: true } },
    { optimizations: { unknown: true } },
  ]) assert.throws(() => validateConfiguration(input), /unknown option/)
})

test('rejects invalid types, unsupported values, versions, and invalid combinations', () => {
  for (const input of [
    null,
    [],
    { schemaVersion: 99 },
    { supportedLuauVersion: '' },
    { preset: 'maximum' },
    { transformations: { identifierRenaming: 'yes' } },
    { optimizations: { cfgSimplification: 1 } },
    { randomizationMode: 'other' },
    { randomizationMode: 'reproducible', seed: 1, reproducible: true, unknown: true },
    { vmBackend: 'other' },
    { outputFormat: 'other' },
    { outputFormat: 'versioned-bytecode' },
    { diagnosticLevel: 'verbose' },
    { performanceBudgets: { maxOutputBytes: -1 } },
    { performanceBudgets: { maxRuntimeOverheadP95: Number.NaN } },
    { compatibility: { generatedComments: true } },
    { compatibility: { allowUnsupportedConstructs: true } },
  ]) assert.throws(() => validateConfiguration(input))
})

test('reproducible and custom randomization modes require valid seeds', () => {
  const reproducible = validateConfiguration({ randomizationMode: 'reproducible', reproducible: true, seed: 123 })
  assert.equal(reproducible.seed, 123)
  assert.throws(() => validateConfiguration({ randomizationMode: 'reproducible', reproducible: true }), /seed/)
  assert.throws(() => validateConfiguration({ randomizationMode: 'reproducible', reproducible: true, seed: -1 }), /seed/)
  assert.throws(() => validateConfiguration({ randomizationMode: 'reproducible', reproducible: true, seed: 1.5 }), /seed/)
  assert.throws(() => validateConfiguration({ randomizationMode: 'reproducible', reproducible: true, seed: 0x100000000 }), /seed/)
  assert.equal(validateConfiguration({ randomizationMode: 'custom', seed: 0 }).seed, 0)
})

test('Balanced, Performance, Maximum presets share correctness requirements and per-transform overrides', () => {
  const balanced = configurationForPreset('Balanced')
  const performance = configurationForPreset('Performance')
  const maximum = configurationForPreset('Maximum')
  for (const config of [balanced, performance, maximum]) {
    assert.equal(config.compatibility.allowUnsupportedConstructs, false)
    assert.equal(config.compatibility.generatedComments, false)
    assert.equal(config.compatibility.requireNoRemoteActivation, true)
  }
  assert.equal(performance.transformations.stringEncoding, false)
  assert.equal(maximum.transformations.safeExpressionSimplification, true)
  const override = configurationForPreset('Maximum', { transformations: { ...maximum.transformations, stringEncoding: false } })
  assert.equal(override.transformations.stringEncoding, false)
  assert.equal(override.transformations.safeExpressionSimplification, true)
})

test('migration accepts legacy version-zero names but rejects unknown keys', () => {
  const migrated = migrateConfiguration({ schemaVersion: 0, renameLocals: false, vmType: 'register' })
  assert.equal(migrated.schemaVersion, CONFIGURATION_SCHEMA_VERSION)
  assert.equal(migrated.transformations.identifierRenaming, false)
  assert.equal(migrated.vmBackend, 'register-vm')
  assert.throws(() => migrateConfiguration({ schemaVersion: 0, unknown: true }), /unknown option/)
})
