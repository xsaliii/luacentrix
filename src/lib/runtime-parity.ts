import { LuauState } from 'luau-web'
import { sha256Hex, type BuildManifest } from './build-integrity'

export const PARITY_HARNESS_CHAR_LIMIT = 64 * 1024
export const PARITY_TIMEOUT_MS = 10_000
export const PARITY_RANDOM_SEED = 0x6c634869
export const PARITY_SNAPSHOT_NODE_LIMIT = 20_000
export const PARITY_SNAPSHOT_CHAR_LIMIT = 250_000
export const PARITY_SANDBOX_VERSION = 'luau-web@1.5.1'

export type ParityValue =
  | { type: 'nil' }
  | { type: 'boolean'; value: boolean }
  | { type: 'number'; value: string }
  | { type: 'string'; value: string }
  | { type: 'table'; id: number; entries: Array<[ParityValue, ParityValue]> }
  | { type: 'reference'; id: number }
  | { type: 'opaque'; kind: string }
  | { type: 'truncated' }

export type ParityLog = { channel: 'print' | 'warn'; values: ParityValue[] }

export type ParityCapture = {
  logs: ParityLog[]
  result: ParityValue[]
  harnessResult: ParityValue[]
  sourceError: string | null
  harnessError: string | null
  harnessCompileError: string | null
  opaque: boolean
  truncated: boolean
}

export type ParityDifference = { path: string; original: string; protected: string }

export type ParityOutcome =
  | { status: 'passed'; message: string; limited?: boolean }
  | { status: 'mismatch'; message: string; difference: ParityDifference }
  | { status: 'inconclusive'; message: string; reason: string; difference?: ParityDifference }

export type ParityProgress = { index: number; total: number; side: 'original' | 'protected'; attempt: number; label: string }
export type ParityAttemptRequest = { code: string; harness: string; seed: number; side: 'original' | 'protected'; attempt: number }
export type ParityAttemptRunner = (request: ParityAttemptRequest, options: { signal?: AbortSignal }) => Promise<ParityCapture>

export type ParityRunInput = { source: string; output: string; harness: string }

export type ParityReport = {
  schemaVersion: 1
  kind: 'luacentrix.runtime-parity-report'
  generatedAt: string
  profile: string
  buildId: string
  sourceHash: string
  artifactHash: string
  harnessHash: string | null
  sandbox: {
    engine: string
    randomSeed: number
    timeoutMs: number
    attemptsPerSide: number
    snapshotNodeLimit: number
    snapshotCharLimit: number
  }
  outcome: ParityOutcome
  notice: string
}

type SnapshotContext = { seen: WeakMap<object, number>; nextId: number; nodes: number; chars: number; opaque: boolean; truncated: boolean }
type TableLike = { keys: () => Iterable<unknown>; get: (key: unknown) => unknown }
type RawLog = { channel: 'print' | 'warn'; values: unknown[] }

function createSnapshotContext(): SnapshotContext {
  return { seen: new WeakMap(), nextId: 1, nodes: 0, chars: 0, opaque: false, truncated: false }
}

function takeSnapshotBudget(context: SnapshotContext, characters = 0): boolean {
  context.nodes += 1
  context.chars += characters
  if (context.nodes > PARITY_SNAPSHOT_NODE_LIMIT || context.chars > PARITY_SNAPSHOT_CHAR_LIMIT) {
    context.truncated = true
    return false
  }
  return true
}

function numberText(value: number): string {
  if (Number.isNaN(value)) return 'NaN'
  if (value === Number.POSITIVE_INFINITY) return 'Infinity'
  if (value === Number.NEGATIVE_INFINITY) return '-Infinity'
  if (Object.is(value, -0)) return '-0'
  return String(value)
}

function isTableLike(value: object): value is TableLike {
  const candidate = value as Partial<TableLike>
  return typeof candidate.keys === 'function' && typeof candidate.get === 'function'
}

function opaqueKind(value: unknown): string {
  if (typeof value === 'function') return 'function'
  if (typeof value === 'symbol') return 'symbol'
  if (typeof value === 'bigint') return 'bigint'
  if (typeof value === 'object' && value !== null) {
    try {
      const tag = String(value)
      if (tag.includes('luserdata')) return 'userdata'
      if (tag.includes('lthread')) return 'thread'
    } catch {}
  }
  return typeof value
}

function keySortToken(value: unknown, context: SnapshotContext): string {
  if (value === null || value === undefined) return '0:nil'
  if (typeof value === 'boolean') return `1:${value ? '1' : '0'}`
  if (typeof value === 'number') return `2:${numberText(value)}`
  if (typeof value === 'string') return `3:${value}`
  context.opaque = true
  return `9:${opaqueKind(value)}`
}

function snapshotValue(value: unknown, context: SnapshotContext): ParityValue {
  if (value === null || value === undefined) {
    if (!takeSnapshotBudget(context)) return { type: 'truncated' }
    return { type: 'nil' }
  }
  if (typeof value === 'boolean') {
    if (!takeSnapshotBudget(context)) return { type: 'truncated' }
    return { type: 'boolean', value }
  }
  if (typeof value === 'number') {
    if (!takeSnapshotBudget(context)) return { type: 'truncated' }
    return { type: 'number', value: numberText(value) }
  }
  if (typeof value === 'string') {
    if (!takeSnapshotBudget(context, value.length)) return { type: 'truncated' }
    return { type: 'string', value }
  }
  if (typeof value !== 'object') {
    if (!takeSnapshotBudget(context)) return { type: 'truncated' }
    context.opaque = true
    return { type: 'opaque', kind: opaqueKind(value) }
  }
  if (!takeSnapshotBudget(context)) return { type: 'truncated' }
  const known = context.seen.get(value)
  if (known !== undefined) return { type: 'reference', id: known }
  if (!isTableLike(value)) {
    context.opaque = true
    return { type: 'opaque', kind: opaqueKind(value) }
  }
  const id = context.nextId++
  context.seen.set(value, id)
  let keys: unknown[]
  try {
    keys = Array.from(value.keys())
  } catch {
    context.opaque = true
    return { type: 'opaque', kind: 'table' }
  }
  try {
    keys.sort((left, right) => {
      const a = keySortToken(left, context)
      const b = keySortToken(right, context)
      return a < b ? -1 : a > b ? 1 : 0
    })
  } catch {
    context.opaque = true
  }
  const entries: Array<[ParityValue, ParityValue]> = []
  for (const key of keys) {
    if (context.truncated) break
    let entryValue: unknown
    try {
      entryValue = value.get(key)
    } catch {
      context.opaque = true
      entries.push([snapshotValue(key, context), { type: 'opaque', kind: 'error' }])
      continue
    }
    entries.push([snapshotValue(key, context), snapshotValue(entryValue, context)])
  }
  return { type: 'table', id, entries }
}

function snapshotValues(values: unknown[], context: SnapshotContext): ParityValue[] {
  return values.map(value => snapshotValue(value, context))
}

function errorMessage(error: unknown): string {
  let detail = 'Unknown sandbox error'
  if (error instanceof Error) detail = error.message || error.name
  else if (typeof error === 'string') detail = error
  else {
    try {
      detail = String(error)
    } catch {}
  }
  const firstLine = detail.split(/\r?\n/)[0]?.trim() || 'Unknown sandbox error'
  return firstLine.slice(0, 800)
}

async function executeChunk(chunk: (...args: unknown[]) => unknown, args: unknown[] = []): Promise<unknown[]> {
  const result = await chunk(...args)
  return Array.isArray(result) ? result : []
}

export async function runParityAttempt(input: { code: string; harness: string; seed: number }): Promise<ParityCapture> {
  const state = await LuauState.createAsync()
  const rawLogs: RawLog[] = []
  const sourceErrorParts: string[] = []
  const harnessErrorParts: string[] = []
  let harnessCompileError: string | null = null
  let rawResult: unknown[] = []
  let rawHarnessResult: unknown[] = []
  try {
    state.env.set('print', (...values: unknown[]) => {
      rawLogs.push({ channel: 'print', values })
    }, true)
    state.env.set('warn', (...values: unknown[]) => {
      rawLogs.push({ channel: 'warn', values })
    }, true)
    state.env.set('loadstring', (code: unknown, chunkName?: unknown) => {
      if (typeof code !== 'string') throw new Error('loadstring expects source text')
      return state.loadstring(code, typeof chunkName === 'string' && chunkName ? chunkName : 'parity-dynamic', true)
    }, true)
    await executeChunk(state.loadstring(`math.randomseed(${input.seed >>> 0})`, 'parity-random-seed', true))
    let sourceChunk
    try {
      sourceChunk = state.loadstring(input.code, 'parity-source', true)
    } catch (cause) {
      sourceErrorParts.push(`compile: ${errorMessage(cause)}`)
    }
    let harnessChunk
    if (input.harness.trim()) {
      try {
        harnessChunk = state.loadstring(input.harness, 'parity-harness', true)
      } catch (cause) {
        harnessCompileError = errorMessage(cause)
      }
    }
    if (sourceChunk) {
      try {
        rawResult = await executeChunk(sourceChunk as (...args: unknown[]) => unknown)
      } catch (cause) {
        sourceErrorParts.push(`runtime: ${errorMessage(cause)}`)
      }
    }
    if (sourceChunk && sourceErrorParts.length === 0 && harnessChunk && !harnessCompileError) {
      try {
        rawHarnessResult = await executeChunk(harnessChunk as (...args: unknown[]) => unknown, rawResult)
      } catch (cause) {
        harnessErrorParts.push(errorMessage(cause))
      }
    }
    const context = createSnapshotContext()
    const result = snapshotValues(rawResult, context)
    const harnessResult = snapshotValues(rawHarnessResult, context)
    const logs = rawLogs.map(log => ({ channel: log.channel, values: snapshotValues(log.values, context) }))
    return {
      logs,
      result,
      harnessResult,
      sourceError: sourceErrorParts.length ? sourceErrorParts.join(' | ') : null,
      harnessError: harnessErrorParts.length ? harnessErrorParts.join(' | ') : null,
      harnessCompileError,
      opaque: context.opaque,
      truncated: context.truncated,
    }
  } finally {
    if (!state.destroyed) state.destroy()
  }
}

function describeValue(value: ParityValue | null | undefined): string {
  if (!value) return 'missing'
  let text: string
  try {
    text = JSON.stringify(value)
  } catch {
    text = String(value)
  }
  return text.length > 600 ? `${text.slice(0, 597)}...` : text
}

function compareValue(original: ParityValue | null | undefined, protectedValue: ParityValue | null | undefined, path: string): ParityDifference | null {
  if (!original || !protectedValue) {
    if (!original && !protectedValue) return null
    return { path, original: describeValue(original), protected: describeValue(protectedValue) }
  }
  if (original.type !== protectedValue.type) return { path, original: describeValue(original), protected: describeValue(protectedValue) }
  if (original.type === 'nil' || original.type === 'truncated') return null
  if (original.type === 'boolean' && protectedValue.type === 'boolean' && original.value !== protectedValue.value) return { path, original: describeValue(original), protected: describeValue(protectedValue) }
  if (original.type === 'number' && protectedValue.type === 'number' && original.value !== protectedValue.value) return { path, original: describeValue(original), protected: describeValue(protectedValue) }
  if (original.type === 'string' && protectedValue.type === 'string' && original.value !== protectedValue.value) return { path, original: describeValue(original), protected: describeValue(protectedValue) }
  if (original.type === 'opaque' && protectedValue.type === 'opaque' && original.kind !== protectedValue.kind) return { path, original: describeValue(original), protected: describeValue(protectedValue) }
  if (original.type === 'reference' && protectedValue.type === 'reference' && original.id !== protectedValue.id) return { path, original: describeValue(original), protected: describeValue(protectedValue) }
  if (original.type === 'table' && protectedValue.type === 'table') {
    if (original.entries.length !== protectedValue.entries.length) {
      return { path, original: `table with ${original.entries.length} entries`, protected: `table with ${protectedValue.entries.length} entries` }
    }
    for (let index = 0; index < original.entries.length; index++) {
      const left = original.entries[index]!
      const right = protectedValue.entries[index]!
      const keyDifference = compareValue(left[0], right[0], `${path} key[${index + 1}]`)
      if (keyDifference) return keyDifference
      const valueDifference = compareValue(left[1], right[1], `${path}[${index + 1}]`)
      if (valueDifference) return valueDifference
    }
  }
  return null
}

function compareValueLists(original: ParityValue[], protectedValues: ParityValue[], path: string): ParityDifference | null {
  if (original.length !== protectedValues.length) {
    return { path, original: `${original.length} values`, protected: `${protectedValues.length} values` }
  }
  for (let index = 0; index < original.length; index++) {
    const difference = compareValue(original[index], protectedValues[index], `${path}[${index + 1}]`)
    if (difference) return difference
  }
  return null
}

export function compareParityCaptures(original: ParityCapture, protectedCapture: ParityCapture): ParityDifference | null {
  if (original.harnessCompileError !== protectedCapture.harnessCompileError) {
    return { path: 'harness compile error', original: original.harnessCompileError ?? 'none', protected: protectedCapture.harnessCompileError ?? 'none' }
  }
  if (original.sourceError !== protectedCapture.sourceError) {
    return { path: 'source error', original: original.sourceError ?? 'none', protected: protectedCapture.sourceError ?? 'none' }
  }
  if (original.harnessError !== protectedCapture.harnessError) {
    return { path: 'harness error', original: original.harnessError ?? 'none', protected: protectedCapture.harnessError ?? 'none' }
  }
  const results = compareValueLists(original.result, protectedCapture.result, 'source return')
  if (results) return results
  const harnessResults = compareValueLists(original.harnessResult, protectedCapture.harnessResult, 'harness return')
  if (harnessResults) return harnessResults
  if (original.logs.length !== protectedCapture.logs.length) {
    return { path: 'output log', original: `${original.logs.length} entries`, protected: `${protectedCapture.logs.length} entries` }
  }
  for (let index = 0; index < original.logs.length; index++) {
    const left = original.logs[index]!
    const right = protectedCapture.logs[index]!
    if (left.channel !== right.channel) {
      return { path: `output log[${index + 1}]`, original: left.channel, protected: right.channel }
    }
    const values = compareValueLists(left.values, right.values, `${left.channel}[${index + 1}]`)
    if (values) return values
  }
  return null
}

function hasSourceObservation(capture: ParityCapture): boolean {
  return capture.logs.length > 0 || capture.result.some(value => value.type !== 'nil')
}

function comparableValue(value: ParityValue): boolean {
  if (value.type === 'opaque' || value.type === 'truncated') return false
  if (value.type === 'table') {
    for (const [key, entry] of value.entries) {
      if (!comparableValue(key) || !comparableValue(entry)) return false
    }
  }
  return true
}

function comparableValues(values: ParityValue[]): boolean {
  return values.every(comparableValue)
}

export function classifyParity(original: [ParityCapture, ParityCapture], protectedRuns: [ParityCapture, ParityCapture], harnessProvided = false): ParityOutcome {
  const all = [...original, ...protectedRuns]
  const compileFailure = all.find(capture => capture.harnessCompileError)
  if (compileFailure?.harnessCompileError) {
    return { status: 'inconclusive', reason: 'harness-compile', message: `The harness did not compile: ${compileFailure.harnessCompileError}` }
  }
  const originalSourceError = original.find(capture => capture.sourceError)
  if (originalSourceError?.sourceError) {
    return { status: 'inconclusive', reason: 'original-source-error', message: `The original source failed in the sandbox: ${originalSourceError.sourceError}` }
  }
  const originalHarnessError = original.find(capture => capture.harnessError)
  if (originalHarnessError?.harnessError) {
    return { status: 'inconclusive', reason: 'original-harness-error', message: `The harness failed against the original source: ${originalHarnessError.harnessError}` }
  }
  const originalInstability = compareParityCaptures(original[0], original[1])
  if (originalInstability) {
    return { status: 'inconclusive', reason: 'original-unstable', message: 'The original source produced different snapshots in two fresh runs. It needs deterministic inputs for a parity result.', difference: originalInstability }
  }
  const protectedSourceError = protectedRuns.find(capture => capture.sourceError)
  if (protectedSourceError?.sourceError) {
    return { status: 'mismatch', message: 'The protected output failed to complete, while the original source succeeded.', difference: { path: 'protected source error', original: 'completed', protected: protectedSourceError.sourceError } }
  }
  const protectedHarnessError = protectedRuns.find(capture => capture.harnessError)
  if (protectedHarnessError?.harnessError) {
    return { status: 'mismatch', message: 'The harness failed against the protected output, while it succeeded against the original.', difference: { path: 'protected harness error', original: 'completed', protected: protectedHarnessError.harnessError } }
  }
  const protectedInstability = compareParityCaptures(protectedRuns[0], protectedRuns[1])
  if (protectedInstability) {
    return { status: 'mismatch', message: 'The protected output produced different snapshots in two fresh runs.', difference: protectedInstability }
  }
  const difference = compareParityCaptures(original[0], protectedRuns[0])
  if (difference) return { status: 'mismatch', message: 'The protected output produced a different snapshot from the original.', difference }
  if (!hasSourceObservation(original[0])) {
    return { status: 'inconclusive', reason: 'no-observation', message: 'The source returned no useful value and printed nothing. Return data so the sandbox has something to observe.' }
  }
  if (harnessProvided) {
    const harnessResult = original[0].harnessResult
    if (harnessResult.every(value => value.type === 'nil')) {
      return { status: 'inconclusive', reason: 'harness-no-result', message: 'The harness did not return data. Return a plain value such as true or a table so its result can be compared.' }
    }
    if (!comparableValues(harnessResult)) {
      return { status: 'inconclusive', reason: 'harness-opaque', message: 'The harness returned a function, userdata, thread, or truncated value. Return plain data so its result can be compared.' }
    }
  }
  if (!harnessProvided && all.some(capture => capture.truncated)) {
    return { status: 'inconclusive', reason: 'snapshot-truncated', message: `The snapshot exceeded ${PARITY_SNAPSHOT_NODE_LIMIT.toLocaleString()} nodes or ${PARITY_SNAPSHOT_CHAR_LIMIT.toLocaleString()} characters, so the check was not conclusive.` }
  }
  if (!harnessProvided && !all.every(capture => !capture.opaque && !capture.truncated)) {
    return { status: 'inconclusive', reason: 'snapshot-opaque', message: 'The snapshot contains a function, userdata, thread, or unsupported key. Return plain data so it can be compared.' }
  }
  if (harnessProvided && all.some(capture => capture.opaque || capture.truncated)) {
    return { status: 'passed', limited: true, message: 'The harness returned the same comparable data on both sides in two fresh runs each. Some other captured values were opaque or truncated, so this pass relies on the harness result.' }
  }
  return { status: 'passed', message: 'The original and protected code produced the same snapshot in two fresh runs each.' }
}

function attemptLabel(side: 'original' | 'protected', attempt: number): string {
  return `Checking ${side} run ${attempt} of 2`
}

export async function runParityCheck(input: ParityRunInput, runner: ParityAttemptRunner, options: { signal?: AbortSignal; onProgress?: (progress: ParityProgress) => void } = {}): Promise<ParityOutcome> {
  if (input.harness.length > PARITY_HARNESS_CHAR_LIMIT) throw new RangeError('The test harness exceeds the 64 KiB limit.')
  const signal = options.signal
  const jobs: Array<{ side: 'original' | 'protected'; attempt: number; code: string }> = [
    { side: 'original', attempt: 1, code: input.source },
    { side: 'original', attempt: 2, code: input.source },
    { side: 'protected', attempt: 1, code: input.output },
    { side: 'protected', attempt: 2, code: input.output },
  ]
  const captures: ParityCapture[] = []
  for (const [index, job] of jobs.entries()) {
    if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError')
    options.onProgress?.({ index, total: jobs.length, side: job.side, attempt: job.attempt, label: attemptLabel(job.side, job.attempt) })
    captures.push(await runner({ code: job.code, harness: input.harness, seed: PARITY_RANDOM_SEED, side: job.side, attempt: job.attempt }, { signal }))
  }
  return classifyParity([captures[0]!, captures[1]!], [captures[2]!, captures[3]!], Boolean(input.harness.trim()))
}

export async function buildParityReport(input: { profile: string; manifest: BuildManifest; harness: string; outcome: ParityOutcome; generatedAt?: string }): Promise<ParityReport> {
  return {
    schemaVersion: 1,
    kind: 'luacentrix.runtime-parity-report',
    generatedAt: input.generatedAt ?? new Date().toISOString(),
    profile: input.profile,
    buildId: input.manifest.buildId,
    sourceHash: input.manifest.inputSourceHash,
    artifactHash: input.manifest.outputArtifactHash,
    harnessHash: input.harness.trim() ? await sha256Hex(input.harness) : null,
    sandbox: {
      engine: PARITY_SANDBOX_VERSION,
      randomSeed: PARITY_RANDOM_SEED,
      timeoutMs: PARITY_TIMEOUT_MS,
      attemptsPerSide: 2,
      snapshotNodeLimit: PARITY_SNAPSHOT_NODE_LIMIT,
      snapshotCharLimit: PARITY_SNAPSHOT_CHAR_LIMIT,
    },
    outcome: input.outcome,
    notice: 'Local sandbox evidence only. It is unsigned, not Roblox execution, and does not guarantee correctness or protection.',
  }
}
