import { api } from './api'
import { sha256hex } from './api-core'

async function solveProofMainThread(seed: string, difficulty: number, ip: string, signal?: AbortSignal): Promise<string> {
  const prefix = '0'.repeat(Math.min(Math.max(difficulty, 1), 24))
  for (let nonce = 0; nonce <= 10000000; nonce++) {
    if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError')
    const hash = await sha256hex(`${seed}|${nonce}|${ip}`)
    if (hash.startsWith(prefix)) return String(nonce)
    if (nonce % 250 === 0) await new Promise(resolve => setTimeout(resolve, 0))
  }
  throw new Error('Unable to solve verification challenge')
}

export async function solveProof(seed: string, difficulty: number, ip: string, signal?: AbortSignal): Promise<string> {
  if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError')
  if (typeof Worker === 'undefined') return solveProofMainThread(seed, difficulty, ip, signal)
  return new Promise<string>((resolve, reject) => {
    const worker = new Worker(new URL('./verify.worker.ts', import.meta.url), { type: 'module' })
    const requestId = Date.now()
    const cleanup = () => {
      signal?.removeEventListener('abort', onAbort)
      worker.terminate()
    }
    const onAbort = () => {
      cleanup()
      reject(new DOMException('Cancelled', 'AbortError'))
    }
    signal?.addEventListener('abort', onAbort, { once: true })
    worker.onmessage = (event: MessageEvent<{ id: number; ok?: boolean; nonce?: string; error?: string }>) => {
      if (event.data.id !== requestId) return
      if (event.data.ok === true && typeof event.data.nonce === 'string') {
        cleanup()
        resolve(event.data.nonce)
      } else if (event.data.ok === false) {
        cleanup()
        reject(new Error(event.data.error || 'Unable to solve verification challenge'))
      }
    }
    worker.onerror = () => {
      cleanup()
      solveProofMainThread(seed, difficulty, ip, signal).then(resolve, reject)
    }
    worker.postMessage({ id: requestId, seed, difficulty, ip })
  })
}

export async function getVerifyToken(signal?: AbortSignal): Promise<string> {
  const challenge = await api.verifyChallenge()
  const nonce = await solveProof(challenge.seed, challenge.difficulty, challenge.ip, signal)
  return (await api.verifySubmit(challenge.id, nonce)).token
}
