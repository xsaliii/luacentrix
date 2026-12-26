const workerScope = globalThis as unknown as Record<string, unknown>
Object.defineProperty(workerScope, 'window', { value: globalThis, configurable: true })
Object.defineProperty(workerScope, 'WorkerGlobalScope', { value: undefined, configurable: true })
const parityRuntime = import('./runtime-parity')

type RequestMessage = { id: number; code: string; harness: string; seed: number }

self.onmessage = async (event: MessageEvent<RequestMessage>) => {
  const { id, code, harness, seed } = event.data
  try {
    const { runParityAttempt } = await parityRuntime
    const capture = await runParityAttempt({ code, harness, seed })
    self.postMessage({ id, ok: true, capture })
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : 'The sandbox could not run this source.'
    self.postMessage({ id, ok: false, error: message })
  }
}
