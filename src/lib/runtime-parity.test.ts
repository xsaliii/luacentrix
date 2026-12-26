import test from 'node:test'
import assert from 'node:assert/strict'
import type { BuildManifest } from './build-integrity'
import { obfuscateSource } from './engine'
import {
  buildParityReport,
  classifyParity,
  compareParityCaptures,
  PARITY_HARNESS_CHAR_LIMIT,
  PARITY_RANDOM_SEED,
  runParityAttempt,
  runParityCheck,
  type ParityAttemptRunner,
  type ParityCapture,
  type ParityValue,
} from './runtime-parity'

const numberValue = (value: string): ParityValue => ({ type: 'number', value })

function capture(overrides: Partial<ParityCapture> = {}): ParityCapture {
  return {
    logs: [],
    result: [numberValue('1')],
    harnessResult: [],
    sourceError: null,
    harnessError: null,
    harnessCompileError: null,
    opaque: false,
    truncated: false,
    ...overrides,
  }
}

function localRunner(): ParityAttemptRunner {
  return request => runParityAttempt(request)
}

const apiSource = 'function add(a, b) return a + b end; print("sum", add(20, 22)); local api = { add = add, answer = add(20, 22), ok = true }; api.self = api; return api'
const apiHarness = 'local api = ...; return { check = api.add(2, 3), truth = api.ok, same = api.self == api }'

test('sandbox captures logs, returns, harness data, and table references without opaque values', async () => {
  const first = await runParityAttempt({ code: apiSource, harness: apiHarness, seed: PARITY_RANDOM_SEED })
  const second = await runParityAttempt({ code: apiSource, harness: apiHarness, seed: PARITY_RANDOM_SEED })
  assert.equal(first.sourceError, null)
  assert.equal(first.harnessError, null)
  assert.equal(first.opaque, true)
  assert.equal(first.truncated, false)
  assert.deepEqual(first.logs[0]?.values, [{ type: 'string', value: 'sum' }, numberValue('42')])
  assert.equal(first.result[0]?.type, 'table')
  assert.equal(first.harnessResult[0]?.type, 'table')
  assert.equal(compareParityCaptures(first, second), null)
})

for (const profile of ['low', 'medium', 'max'] as const) {
  test(`generated ${profile} output matches the original with a returned API harness`, async () => {
    const output = await obfuscateSource(apiSource, profile)
    const outcome = await runParityCheck({ source: apiSource, output, harness: apiHarness }, localRunner())
    assert.equal(outcome.status, 'passed')
  })
}

test('a changed return value is located as a mismatch', async () => {
  const outcome = await runParityCheck({ source: 'return 20 + 22', output: 'return 20 + 23', harness: '' }, localRunner())
  assert.equal(outcome.status, 'mismatch')
  if (outcome.status === 'mismatch') {
    assert.equal(outcome.difference.path, 'source return[1]')
    assert.match(outcome.difference.original, /"value":"42"/)
    assert.match(outcome.difference.protected, /"value":"43"/)
  }
})

test('opaque source values need a comparable harness result', async () => {
  const source = 'return function(a, b) return a + b end'
  const withoutHarness = await runParityCheck({ source, output: source, harness: '' }, localRunner())
  assert.equal(withoutHarness.status, 'inconclusive')
  if (withoutHarness.status === 'inconclusive') assert.equal(withoutHarness.reason, 'snapshot-opaque')
  const withHarness = await runParityCheck({ source, output: source, harness: 'local add = ...; return { answer = add(20, 22) }' }, localRunner())
  assert.equal(withHarness.status, 'passed')
  if (withHarness.status === 'passed') assert.equal(withHarness.limited, true)
})

test('a harness without a returned value is not a pass', async () => {
  const outcome = await runParityCheck({ source: 'return 5', output: 'return 5', harness: 'local value = ...; print(value)' }, localRunner())
  assert.equal(outcome.status, 'inconclusive')
  if (outcome.status === 'inconclusive') assert.equal(outcome.reason, 'harness-no-result')
})

test('no observation, source errors, and harness errors are never passes', async () => {
  const noObservation = await runParityCheck({ source: 'local value = 1', output: 'local value = 1', harness: '' }, localRunner())
  assert.equal(noObservation.status, 'inconclusive')
  if (noObservation.status === 'inconclusive') assert.equal(noObservation.reason, 'no-observation')
  const sourceError = await runParityCheck({ source: 'error("broken")', output: 'error("broken")', harness: '' }, localRunner())
  assert.equal(sourceError.status, 'inconclusive')
  if (sourceError.status === 'inconclusive') assert.equal(sourceError.reason, 'original-source-error')
  const harnessError = await runParityCheck({ source: 'return 5', output: 'return 5', harness: 'error("harness failed")' }, localRunner())
  assert.equal(harnessError.status, 'inconclusive')
  if (harnessError.status === 'inconclusive') assert.equal(harnessError.reason, 'original-harness-error')
  const compileError = await runParityCheck({ source: 'return 5', output: 'return 5', harness: 'return +' }, localRunner())
  assert.equal(compileError.status, 'inconclusive')
  if (compileError.status === 'inconclusive') assert.equal(compileError.reason, 'harness-compile')
})

test('unstable original runs are inconclusive while unstable protected runs mismatch', () => {
  const stable = capture()
  const unstable = capture({ result: [numberValue('2')] })
  const originalOutcome = classifyParity([stable, unstable], [stable, stable])
  assert.equal(originalOutcome.status, 'inconclusive')
  if (originalOutcome.status === 'inconclusive') assert.equal(originalOutcome.reason, 'original-unstable')
  const protectedOutcome = classifyParity([stable, stable], [unstable, stable])
  assert.equal(protectedOutcome.status, 'mismatch')
})

test('snapshots preserve special numbers and table cycles', async () => {
  const special = await runParityAttempt({ code: 'return 0/0, -0, math.huge, -math.huge', harness: '', seed: 1 })
  assert.deepEqual(special.result, [
    { type: 'number', value: 'NaN' },
    { type: 'number', value: '-0' },
    { type: 'number', value: 'Infinity' },
    { type: 'number', value: '-Infinity' },
  ])
  const cyclic = await runParityAttempt({ code: 'local t = { a = 1 }; t.self = t; return t', harness: '', seed: 1 })
  const value = cyclic.result[0]
  assert.equal(value?.type, 'table')
  if (value?.type === 'table') {
    const self = value.entries.find(([key]) => key.type === 'string' && key.value === 'self')
    assert.deepEqual(self?.[1], { type: 'reference', id: value.id })
  }
})

test('oversized snapshots are truncated and cannot pass', async () => {
  const source = 'return string.rep("a", 250001)'
  const captureResult = await runParityAttempt({ code: source, harness: '', seed: 1 })
  assert.equal(captureResult.truncated, true)
  assert.deepEqual(captureResult.result, [{ type: 'truncated' }])
  const outcome = await runParityCheck({ source, output: source, harness: '' }, localRunner())
  assert.equal(outcome.status, 'inconclusive')
  if (outcome.status === 'inconclusive') assert.equal(outcome.reason, 'snapshot-truncated')
})

test('harness length and cancellation stop work', async () => {
  let calls = 0
  const controller = new AbortController()
  const runner: ParityAttemptRunner = async (request, options) => {
    calls += 1
    assert.equal(options.signal, controller.signal)
    controller.abort()
    return runParityAttempt(request)
  }
  await assert.rejects(runParityCheck({ source: 'return 1', output: 'return 1', harness: '' }, runner, { signal: controller.signal }), (cause: unknown) => cause instanceof DOMException && cause.name === 'AbortError')
  assert.equal(calls, 1)
  const oversized = 'x'.repeat(PARITY_HARNESS_CHAR_LIMIT + 1)
  await assert.rejects(runParityCheck({ source: 'return 1', output: 'return 1', harness: oversized }, localRunner()), /64 KiB/)
})

test('reports bind the evidence to hashes and label it as local evidence', async () => {
  const manifest: BuildManifest = {
    schemaVersion: 1,
    inputSourceHash: 'a'.repeat(64),
    outputArtifactHash: 'b'.repeat(64),
    compilerVersion: '1.1.0',
    buildVersion: '1.1.0',
    buildConfiguration: {},
    transformationConfiguration: {},
    buildId: 'build-test',
    buildTimestamp: '2026-01-01T00:00:00.000Z',
    hashAlgorithm: 'SHA-256',
  }
  const report = await buildParityReport({ profile: 'medium', manifest, harness: 'return true', outcome: { status: 'passed', message: 'ok' }, generatedAt: '2026-01-02T00:00:00.000Z' })
  assert.equal(report.kind, 'luacentrix.runtime-parity-report')
  assert.equal(report.profile, 'medium')
  assert.equal(report.buildId, 'build-test')
  assert.equal(report.sourceHash, manifest.inputSourceHash)
  assert.equal(report.artifactHash, manifest.outputArtifactHash)
  assert.match(report.harnessHash ?? '', /^[a-f0-9]{64}$/)
  assert.equal(report.sandbox.attemptsPerSide, 2)
  assert.match(report.notice, /unsigned/)
  const noHarness = await buildParityReport({ profile: 'low', manifest, harness: '   ', outcome: { status: 'passed', message: 'ok' } })
  assert.equal(noHarness.harnessHash, null)
})
