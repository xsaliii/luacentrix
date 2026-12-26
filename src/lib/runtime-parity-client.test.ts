import test from 'node:test'
import assert from 'node:assert/strict'
import { PARITY_RANDOM_SEED, type ParityAttemptRequest, type ParityCapture } from './runtime-parity'
import { ParityAttemptWorker, ParityTimeoutError, ParityWorkerError } from './runtime-parity-client'

const request: ParityAttemptRequest = { code: 'return 1', harness: '', seed: PARITY_RANDOM_SEED, side: 'original', attempt: 1 }
const capture: ParityCapture = {
  logs: [],
  result: [{ type: 'number', value: '1' }],
  harnessResult: [],
  sourceError: null,
  harnessError: null,
  harnessCompileError: null,
  opaque: false,
  truncated: false,
}

class FakeWorker {
  static instances: FakeWorker[] = []
  onmessage: ((event: { data: unknown }) => void) | null = null
  onerror: ((event: unknown) => void) | null = null
  onmessageerror: (() => void) | null = null
  posted: unknown[] = []
  terminated = false

  constructor() {
    FakeWorker.instances.push(this)
  }

  postMessage(message: unknown): void {
    this.posted.push(message)
  }

  terminate(): void {
    this.terminated = true
  }

  emit(data: unknown): void {
    this.onmessage?.({ data })
  }
}

function withFakeWorker(run: () => Promise<void>): () => Promise<void> {
  return async () => {
    const previous = globalThis.Worker
    FakeWorker.instances = []
    Object.defineProperty(globalThis, 'Worker', { value: FakeWorker, configurable: true, writable: true })
    try {
      await run()
    } finally {
      Object.defineProperty(globalThis, 'Worker', { value: previous, configurable: true, writable: true })
    }
  }
}

function currentWorker(): FakeWorker {
  const worker = FakeWorker.instances.at(-1)
  if (!worker) throw new Error('No fake worker was created')
  return worker
}

test('the worker client reuses its worker and ignores a stale reply id', withFakeWorker(async () => {
  const worker = new ParityAttemptWorker({ timeoutMs: 500 })
  const first = worker.run(request)
  const fake = currentWorker()
  const message = fake.posted[0] as { id: number }
  fake.emit({ id: message.id + 1, ok: true, capture })
  const state = await Promise.race([first.then(() => 'resolved', () => 'resolved'), new Promise(resolve => setTimeout(() => resolve('pending'), 20))])
  assert.equal(state, 'pending')
  fake.emit({ id: message.id, ok: true, capture })
  assert.deepEqual(await first, capture)
  const second = worker.run(request)
  assert.equal(FakeWorker.instances.length, 1)
  const secondMessage = fake.posted[1] as { id: number }
  fake.emit({ id: secondMessage.id, ok: true, capture })
  assert.deepEqual(await second, capture)
  worker.dispose()
}))

test('a timeout rejects, terminates the worker, and the next run gets a fresh worker', withFakeWorker(async () => {
  const worker = new ParityAttemptWorker({ timeoutMs: 20 })
  const timedOut = worker.run(request)
  const fake = currentWorker()
  await assert.rejects(timedOut, ParityTimeoutError)
  assert.equal(fake.terminated, true)
  const next = worker.run(request)
  assert.notEqual(currentWorker(), fake)
  const message = currentWorker().posted[0] as { id: number }
  currentWorker().emit({ id: message.id, ok: true, capture })
  assert.deepEqual(await next, capture)
  worker.dispose()
}))

test('cancellation rejects with AbortError and a worker error is reported', withFakeWorker(async () => {
  const worker = new ParityAttemptWorker({ timeoutMs: 500 })
  const controller = new AbortController()
  const cancelled = worker.run(request, { signal: controller.signal })
  const fake = currentWorker()
  controller.abort()
  await assert.rejects(cancelled, (cause: unknown) => cause instanceof DOMException && cause.name === 'AbortError')
  assert.equal(fake.terminated, true)
  const failed = worker.run(request)
  const next = currentWorker()
  next.onerror?.(new Error('worker crashed'))
  await assert.rejects(failed, ParityWorkerError)
  assert.equal(next.terminated, true)
  worker.dispose()
}))
