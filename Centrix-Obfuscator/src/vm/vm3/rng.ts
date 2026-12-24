export class Rng {
  private state: number

  constructor(seed: number) {
    this.state = (seed >>> 0) || 0x9e3779b9
  }

  next(): number {
    this.state = (this.state + 0x6d2b79f5) >>> 0
    let t = this.state
    t = Math.imul(t ^ (t >>> 15), 1 | t)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 0x100000000
  }

  int(n: number): number {
    return Math.floor(this.next() * n)
  }

  range(lo: number, hi: number): number {
    return lo + this.int(hi - lo + 1)
  }

  pick<T>(items: readonly T[]): T {
    return items[this.int(items.length)]!
  }

  shuffle<T>(items: T[]): T[] {
    const out = [...items]
    for (let i = out.length - 1; i > 0; i--) {
      const j = this.int(i + 1)
      const tmp = out[i]!
      out[i] = out[j]!
      out[j] = tmp
    }
    return out
  }
}

export function domainSeed(seed: number, domain: string): number {
  let h = (seed >>> 0) ^ 0x811c9dc5
  for (let i = 0; i < domain.length; i++) {
    h ^= domain.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h >>> 0
}

export function mbaNumber(value: number, rng: Rng): string {
  if (!Number.isFinite(value)) return value > 0 ? '(1/0)' : value < 0 ? '(-1/0)' : '(0/0)'
  if (Object.is(value, -0)) return '(-0.0)'
  const k = rng.range(3, 997)
  if (Number.isSafeInteger(value) && ((value + k) - k) === value) return `((${value}+${k})-(${k}))`
  return String(value)
}
