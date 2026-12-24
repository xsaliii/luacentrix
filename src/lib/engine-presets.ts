export const LEVELS = [
  { value: 1, label: 'Compact', description: 'Renaming and compact output.', available: true },
  { value: 2, label: 'Encoded', description: 'String encoding with compact output.', available: true },
  { value: 3, label: 'Hardened', description: 'Stackable VM virtualization with configurable shuffle passes.', available: true },
  { value: 4, label: 'Layered', description: 'Multiple stacked VM layers with control-flow shuffling.', available: true },
  { value: 5, label: 'Maximum', description: 'Deep stackable VM and shuffle passes within executable safety limits.', available: true },
]

export type ProtectionProfile = 'low' | 'fast' | 'medium' | 'max' | 'hybrid'

export const PROFILES: {
  value: ProtectionProfile
  label: string
  tagline: string
  description: string
  highlights: string[]
}[] = [
  {
    value: 'low',
    label: 'Low',
    tagline: 'Fast and light',
    description: 'Local renaming and per-literal reversible constant encoding. No virtual machine; runtime cost must be measured on the target workload.',
    highlights: ['Scope-aware renaming', 'Reversible per-literal strings', 'No generated-VM runtime'],
  },
  {
    value: 'fast',
    label: 'Fast',
    tagline: 'Lower overhead',
    description: 'Virtualized protection with fewer integrity probes per instruction budget and no nesting. A deliberate speed/protection trade-off; the default profiles are unchanged.',
    highlights: ['Single VM layer', 'Reduced probe cadence', 'Same constant and layout encoding'],
  },
  {
    value: 'medium',
    label: 'Medium',
    tagline: 'Balanced',
    description: 'Evaluation-preserving constants, scope-aware renaming, generated checks, source-layout variation, and external SHA-256 build integrity.',
    highlights: ['Reversible constants', 'Source-layout variation', 'Generated checks', 'External artifact hash'],
  },
  {
    value: 'max',
    label: 'Max',
    tagline: 'Maximum protection',
    description: 'Additional per-build layout and generated-check variation with external SHA-256 integrity. No stronger source-secrecy guarantee is implied.',
    highlights: ['Additional layout variation', 'Additional generated checks', 'Seeded output variation', 'External artifact hash'],
  },
]