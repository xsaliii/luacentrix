import { sha256hex } from './api-core'

type RequestMessage = {
  id: number
  seed: string
  difficulty: number
  ip: string
}

self.onmessage = async (event: MessageEvent<RequestMessage>) => {
  const { id, seed, difficulty, ip } = event.data
  const prefix = '0'.repeat(Math.min(Math.max(difficulty, 1), 24))
  try {
    for (let nonce = 0; nonce <= 10000000; nonce++) {
      const hash = await sha256hex(`${seed}|${nonce}|${ip}`)
      if (hash.startsWith(prefix)) {
        self.postMessage({ id, ok: true, nonce: String(nonce) })
        return
      }
      if (nonce > 0 && nonce % 500 === 0) {
        self.postMessage({ id, progress: nonce })
      }
    }
    self.postMessage({ id, ok: false, error: 'Unable to solve verification challenge' })
  } catch (cause) {
    self.postMessage({ id, ok: false, error: cause instanceof Error ? cause.message : 'Verification failed' })
  }
}
