import { PARITY_TIMEOUT_MS, type ParityAttemptRequest, type ParityCapture } from './runtime-parity'

type WorkerResponse = { id: number; ok: true; capture: ParityCapture } | { id: number; ok: false; error: string }
type Pending = { id: number; resolve: (capture: ParityCapture) => void; reject: (error: unknown) => void; timer: ReturnType<typeof setTimeout>; signal?: AbortSignal; onAbort: () => void }

export class ParityTimeoutError extends Error {
  constructor(timeoutMs = PARITY_TIMEOUT_MS) {
    super(`The sandbox did not finish within ${timeoutMs / 1000} seconds.`)
    this.name = 'ParityTimeoutError'
  }
}

export class ParityWorkerError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ParityWorkerError'
  }
}

export class ParityAttemptWorker {
  private worker: Worker | null = null
  private pending: Pending | null = null
  private sequence = 0
  private timeoutMs: number

  constructor(options: { timeoutMs?: number } = {}) {
    this.timeoutMs = options.timeoutMs ?? PARITY_TIMEOUT_MS
  }

  private ensureWorker(): Worker {
    if (this.worker) return this.worker
    if (typeof Worker === 'undefined') throw new ParityWorkerError('This browser cannot start the isolated sandbox.')
    let worker: Worker
    try {
      worker = new Worker(new URL('./runtime-parity.worker.ts', import.meta.url), { type: 'module' })
    } catch {
      throw new ParityWorkerError('The isolated sandbox could not start.')
    }
    worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
      const pending = this.pending
      if (!pending || event.data.id !== pending.id) return
      if (event.data.ok) this.finish(null, event.data.capture)
      else this.finish(new ParityWorkerError(event.data.error), undefined, true)
    }
    worker.onerror = () => {
      if (this.pending) this.finish(new ParityWorkerError('The isolated sandbox stopped unexpectedly.'), undefined, true)
    }
    worker.onmessageerror = () => {
      if (this.pending) this.finish(new ParityWorkerError('The isolated sandbox returned an unreadable result.'), undefined, true)
    }
    this.worker = worker
    return worker
  }

  private stopWorker(): void {
    this.worker?.terminate()
    this.worker = null
  }

  private finish(error: unknown, capture?: ParityCapture, stop = false): void {
    const pending = this.pending
    if (!pending) return
    this.pending = null
    clearTimeout(pending.timer)
    pending.signal?.removeEventListener('abort', pending.onAbort)
    if (stop) this.stopWorker()
    if (error) pending.reject(error)
    else pending.resolve(capture!)
  }

  run(request: ParityAttemptRequest, options: { signal?: AbortSignal } = {}): Promise<ParityCapture> {
    if (this.pending) return Promise.reject(new ParityWorkerError('A sandbox check is already running.'))
    if (options.signal?.aborted) return Promise.reject(new DOMException('Cancelled', 'AbortError'))
    let worker: Worker
    try {
      worker = this.ensureWorker()
    } catch (cause) {
      return Promise.reject(cause)
    }
    const id = ++this.sequence
    return new Promise((resolve, reject) => {
      const onAbort = () => {
        if (!this.pending || this.pending.id !== id) return
        this.finish(new DOMException('Cancelled', 'AbortError'), undefined, true)
      }
      const timer = setTimeout(() => {
        if (!this.pending || this.pending.id !== id) return
        this.finish(new ParityTimeoutError(this.timeoutMs), undefined, true)
      }, this.timeoutMs)
      this.pending = { id, resolve, reject, timer, signal: options.signal, onAbort }
      options.signal?.addEventListener('abort', onAbort, { once: true })
      try {
        worker.postMessage({ id, code: request.code, harness: request.harness, seed: request.seed })
      } catch {
        this.finish(new ParityWorkerError('The isolated sandbox could not accept this source.'), undefined, true)
      }
    })
  }

  dispose(): void {
    if (this.pending) this.finish(new DOMException('Cancelled', 'AbortError'), undefined, true)
    else this.stopWorker()
  }
}
