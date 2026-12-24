let _rngState = 0
let _nameCounter = 0

export function seedRandom(s: number): void {
  _rngState = s >>> 0
}

export function getRngState(): number { return _rngState }
export function setRngState(s: number): void { _rngState = s >>> 0 }

export function rng(): number {
  _rngState = (_rngState + 0x6D2B79F5) >>> 0
  let t = Math.imul(_rngState ^ (_rngState >>> 15), 1 | _rngState)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 0x100000000
}

export function resetNames(): void { _nameCounter = 0 }

export function randomName(len: number = 6): string {
  const pool1 = "abcdefghijklmnopqrstuvwxyzDEFGHIJKLMNOPQRSTUVWXYZ"
  const pool2 = "_abcdefghijklmnopqrstuvwxyz"
  const id = _nameCounter++
  if (id < pool1.length) {
    return pool1[id]
  }
  const id2 = id - pool1.length
  if (id2 < pool2.length * pool1.length) {
    const c1 = pool2[Math.floor(id2 / pool1.length)]
    const c2 = pool1[id2 % pool1.length]
    return c1 + c2
  }
  let name = "_"
  for (let i = 0; i < Math.min(len, 2); i++) {
    name += pool1[Math.floor(rng() * pool1.length)]
  }
  return name
}

export function seededMsg(): string {
  const chars = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"
  let s = ""
  for (let i = 0; i < 8 + Math.floor(rng() * 8); i++) s += chars[Math.floor(rng() * chars.length)]
  return s
}
