export interface Rng {
  readonly seed: number
  next(): number
  int(n: number): number
  pick<T>(arr: readonly T[]): T
  shuffle<T>(arr: readonly T[]): T[]
  bool(p?: number): boolean
  bytes(n: number): number[]
  fork(label: string): Rng
}

const FNV_OFFSET = 0x811c9dc5
const FNV_PRIME = 0x01000193

export function fnv1a(text: string): number {
  let h = FNV_OFFSET
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, FNV_PRIME)
  }
  return h >>> 0
}

export function mix32(value: number): number {
  let x = value >>> 0
  x = Math.imul(x ^ (x >>> 16), 0x7feb352d)
  x = Math.imul(x ^ (x >>> 15), 0x846ca68b)
  return (x ^ (x >>> 16)) >>> 0
}

export function makeRng(seed: number): Rng {
  let state = seed >>> 0
  const next = (): number => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 0x100000000
  }
  return {
    seed: seed >>> 0,
    next,
    int: (n: number) => Math.floor(next() * n),
    pick: <T>(arr: readonly T[]): T => arr[Math.floor(next() * arr.length)]!,
    shuffle: <T>(arr: readonly T[]): T[] => {
      const out = [...arr]
      for (let i = out.length - 1; i > 0; i--) {
        const j = Math.floor(next() * (i + 1))
        const tmp = out[i]!
        out[i] = out[j]!
        out[j] = tmp
      }
      return out
    },
    bool: (p = 0.5) => next() < p,
    bytes: (n: number) => Array.from({ length: n }, () => Math.floor(next() * 256)),
    fork: (label: string) => makeRng(mix32((seed ^ fnv1a(label) ^ 0x9e3779b9) >>> 0)),
  }
}

let fallbackCounter = 0

export function randomUint32(): number {
  const crypto = globalThis.crypto as Crypto | undefined
  if (crypto && typeof crypto.getRandomValues === 'function') {
    return crypto.getRandomValues(new Uint32Array(1))[0]!
  }
  fallbackCounter = (fallbackCounter + 1) >>> 0
  const clock = typeof performance !== 'undefined' ? performance.now() : 0
  return mix32((fallbackCounter ^ Math.floor(clock * 1000)) >>> 0)
}

export function seededMessage(rng: Rng, min = 8, max = 16): string {
  const alphabet = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'
  const length = min + rng.int(max - min + 1)
  let out = ''
  for (let i = 0; i < length; i++) out += alphabet[rng.int(alphabet.length)]
  return out
}
