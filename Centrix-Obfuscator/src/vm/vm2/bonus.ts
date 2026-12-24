export const BONUS_FEATURES = [
  'stack-constructor-capture-cell',
  'operand-capsule',
  'circular-buffer-transport',
  'multi-stage-wrapper',
  'stateful-selection',
] as const

export type BonusFeature = typeof BONUS_FEATURES[number]

export interface BonusConfig {
  stackConstructor: boolean
  captureCellClosing: boolean
  operandCapsule: boolean
  circularBufferTransport: boolean
  multiStageWrapper: boolean
  statefulSelection: boolean
}

export function shuffledBonus(seed: number): BonusFeature[] {
  let state = seed >>> 0
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 0x100000000
  }
  const out = [...BONUS_FEATURES]
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1))
    const tmp = out[i]!
    out[i] = out[j]!
    out[j] = tmp
  }
  return out
}

export function fullBonus(seed: number): BonusConfig & { order: BonusFeature[] } {
  return {
    stackConstructor: true,
    captureCellClosing: true,
    operandCapsule: true,
    circularBufferTransport: true,
    multiStageWrapper: true,
    statefulSelection: true,
    order: shuffledBonus(seed),
  }
}
