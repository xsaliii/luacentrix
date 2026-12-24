import { makeRng } from './rng.js'

let _rng: () => number = makeRng(0x9e3779b9).next
let _nameCounter = 0

export function seedRandom(seed: number): void {
  _rng = makeRng(seed).next
}

export function rng(): number { return _rng() }

export function resetNames(): void { _nameCounter = 0 }

export function randomName(len: number = 6): string {
  const chars = "Il1O0_abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ"
  let name = "_"
  const length = Math.max(2, len)
  for (let i = 0; i < length; i++) {
    name += chars[Math.floor(_rng() * chars.length)]
  }
  name += (_nameCounter++).toString(36)
  return name
}

export function seededMsg(): string {
  const chars = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"
  let s = ""
  for (let i = 0; i < 8 + Math.floor(_rng() * 8); i++) s += chars[Math.floor(_rng() * chars.length)]
  return s
}
