export const CONFIGURATION_SCHEMA_VERSION = 1

export type LuaCentrixPreset = 'Balanced' | 'Performance' | 'Maximum'
export type RandomizationMode = 'fresh' | 'reproducible' | 'custom'
export type DiagnosticLevel = 'error' | 'warn' | 'info' | 'debug'

export type LuaCentrixConfiguration = {
  schemaVersion: typeof CONFIGURATION_SCHEMA_VERSION
  supportedLuauVersion: string
  preset: LuaCentrixPreset
  transformations: {
    identifierRenaming: boolean
    stringEncoding: boolean
    numericNormalization: boolean
    safeExpressionSimplification: boolean
    sourceLayoutVariation: boolean
    evaluationOrderPreservingConstants: boolean
  }
  optimizations: {
    scopeAnalysis: boolean
    constantPoolReuse: boolean
    temporaryMinimization: boolean
    cfgSimplification: boolean
    deadCodeElimination: boolean
  }
  identifierTransformation: 'seeded-scope-aware'
  randomizationMode: RandomizationMode
  reproducible: boolean
  seed?: number
  vmBackend: 'register-vm' | 'native-source' | 'legacy-stack' | 'legacy-register'
  outputFormat: 'luau' | 'versioned-bytecode' | 'luau+versioned-bytecode'
  compatibility: {
    target: 'roblox-luau'
    preserveGlobals: boolean
    preserveRobloxAPIs: boolean
    generatedComments: false
    requireNoRemoteActivation: boolean
    allowUnsupportedConstructs: false
  }
  performanceBudgets: {
    maxCompilationMs: number
    maxOutputBytes: number
    maxRuntimeOverheadMedian: number
    maxRuntimeOverheadP95: number
    maxMemoryOverhead: number
    maxArtifactSize: number
  }
  diagnosticLevel: DiagnosticLevel
}

export const DEFAULT_CONFIGURATION: LuaCentrixConfiguration = {
  schemaVersion: CONFIGURATION_SCHEMA_VERSION,
  supportedLuauVersion: 'luau-web@1.5.1',
  preset: 'Balanced',
  transformations: {
    identifierRenaming: true,
    stringEncoding: true,
    numericNormalization: true,
    safeExpressionSimplification: false,
    sourceLayoutVariation: true,
    evaluationOrderPreservingConstants: true,
  },
  optimizations: {
    scopeAnalysis: true,
    constantPoolReuse: false,
    temporaryMinimization: false,
    cfgSimplification: false,
    deadCodeElimination: false,
  },
  identifierTransformation: 'seeded-scope-aware',
  randomizationMode: 'fresh',
  reproducible: false,
  vmBackend: 'native-source',
  outputFormat: 'luau',
  compatibility: {
    target: 'roblox-luau',
    preserveGlobals: true,
    preserveRobloxAPIs: true,
    generatedComments: false,
    requireNoRemoteActivation: true,
    allowUnsupportedConstructs: false,
  },
  performanceBudgets: {
    maxCompilationMs: 30_000,
    maxOutputBytes: 9 * 1024 * 1024,
    maxRuntimeOverheadMedian: 0.2,
    maxRuntimeOverheadP95: 1 / 3,
    maxMemoryOverhead: 0.25,
    maxArtifactSize: 9 * 1024 * 1024,
  },
  diagnosticLevel: 'warn',
}

const PRESETS: Record<LuaCentrixPreset, Pick<LuaCentrixConfiguration, 'transformations' | 'optimizations'>> = {
  Balanced: DEFAULT_CONFIGURATION,
  Performance: {
    transformations: { ...DEFAULT_CONFIGURATION.transformations, stringEncoding: false, numericNormalization: false, sourceLayoutVariation: false },
    optimizations: { ...DEFAULT_CONFIGURATION.optimizations, temporaryMinimization: true },
  },
  Maximum: {
    transformations: { ...DEFAULT_CONFIGURATION.transformations, safeExpressionSimplification: true, sourceLayoutVariation: true },
    optimizations: { ...DEFAULT_CONFIGURATION.optimizations, constantPoolReuse: true, temporaryMinimization: true, cfgSimplification: true },
  },
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function rejectUnknownKeys(value: Record<string, unknown>, allowed: readonly string[], path: string): void {
  for (const key of Object.keys(value)) if (!allowed.includes(key)) throw new Error(`${path}.${key}: unknown option`)
}

function booleanField(record: Record<string, unknown>, key: string, fallback: boolean, path: string): boolean {
  const value = record[key] === undefined ? fallback : record[key]
  if (typeof value !== 'boolean') throw new Error(`${path}.${key}: expected boolean`)
  return value
}

function numberField(record: Record<string, unknown>, key: string, fallback: number, path: string, minimum = 0): number {
  const value = record[key] === undefined ? fallback : record[key]
  if (typeof value !== 'number' || !Number.isFinite(value) || value < minimum) throw new Error(`${path}.${key}: expected finite number >= ${minimum}`)
  return value
}

function enumField<T extends string>(record: Record<string, unknown>, key: string, fallback: T, values: readonly T[], path: string): T {
  const value = record[key] === undefined ? fallback : record[key]
  if (typeof value !== 'string' || !values.includes(value as T)) throw new Error(`${path}.${key}: unsupported value ${String(value)}; expected ${values.join(', ')}`)
  return value as T
}

function nestedRecord(record: Record<string, unknown>, key: string, path: string): Record<string, unknown> {
  if (record[key] === undefined) return {}
  const value = record[key]
  if (!isRecord(value)) throw new Error(`${path}.${key}: expected object`)
  return value
}

function validateTransformations(value: unknown, fallback: LuaCentrixConfiguration['transformations']): LuaCentrixConfiguration['transformations'] {
  if (value === undefined) return { ...fallback }
  if (!isRecord(value)) throw new Error('transformations: expected object')
  rejectUnknownKeys(value, Object.keys(fallback), 'transformations')
  return {
    identifierRenaming: booleanField(value, 'identifierRenaming', fallback.identifierRenaming, 'transformations'),
    stringEncoding: booleanField(value, 'stringEncoding', fallback.stringEncoding, 'transformations'),
    numericNormalization: booleanField(value, 'numericNormalization', fallback.numericNormalization, 'transformations'),
    safeExpressionSimplification: booleanField(value, 'safeExpressionSimplification', fallback.safeExpressionSimplification, 'transformations'),
    sourceLayoutVariation: booleanField(value, 'sourceLayoutVariation', fallback.sourceLayoutVariation, 'transformations'),
    evaluationOrderPreservingConstants: booleanField(value, 'evaluationOrderPreservingConstants', fallback.evaluationOrderPreservingConstants, 'transformations'),
  }
}

function validateOptimizations(value: unknown, fallback: LuaCentrixConfiguration['optimizations']): LuaCentrixConfiguration['optimizations'] {
  if (value === undefined) return { ...fallback }
  if (!isRecord(value)) throw new Error('optimizations: expected object')
  rejectUnknownKeys(value, Object.keys(fallback), 'optimizations')
  return {
    scopeAnalysis: booleanField(value, 'scopeAnalysis', fallback.scopeAnalysis, 'optimizations'),
    constantPoolReuse: booleanField(value, 'constantPoolReuse', fallback.constantPoolReuse, 'optimizations'),
    temporaryMinimization: booleanField(value, 'temporaryMinimization', fallback.temporaryMinimization, 'optimizations'),
    cfgSimplification: booleanField(value, 'cfgSimplification', fallback.cfgSimplification, 'optimizations'),
    deadCodeElimination: booleanField(value, 'deadCodeElimination', fallback.deadCodeElimination, 'optimizations'),
  }
}

export function validateConfiguration(input: unknown = {}): LuaCentrixConfiguration {
  if (!isRecord(input)) throw new Error('configuration: expected object')
  rejectUnknownKeys(input, [
    'schemaVersion',
    'supportedLuauVersion',
    'preset',
    'transformations',
    'optimizations',
    'identifierTransformation',
    'randomizationMode',
    'reproducible',
    'seed',
    'vmBackend',
    'outputFormat',
    'compatibility',
    'performanceBudgets',
    'diagnosticLevel',
  ], 'configuration')
  const schemaVersion = input.schemaVersion === undefined ? CONFIGURATION_SCHEMA_VERSION : input.schemaVersion
  if (schemaVersion !== CONFIGURATION_SCHEMA_VERSION) throw new Error(`schemaVersion: unsupported version ${String(schemaVersion)}`)
  const preset = enumField(input, 'preset', DEFAULT_CONFIGURATION.preset, ['Balanced', 'Performance', 'Maximum'], 'configuration')
  const presetDefaults = PRESETS[preset]
  const reproducible = booleanField(input, 'reproducible', DEFAULT_CONFIGURATION.reproducible, 'configuration')
  const randomizationMode = enumField(input, 'randomizationMode', reproducible ? 'reproducible' : DEFAULT_CONFIGURATION.randomizationMode, ['fresh', 'reproducible', 'custom'], 'configuration')
  let seed: number | undefined
  if (input.seed !== undefined) {
    if (!Number.isInteger(input.seed) || (input.seed as number) < 0 || (input.seed as number) > 0xffffffff) throw new Error('seed: expected integer between 0 and 4294967295')
    seed = input.seed as number
  }
  if (randomizationMode === 'reproducible' && seed === undefined) throw new Error('seed: required in reproducible randomization mode')
  if (randomizationMode === 'reproducible' && !reproducible) throw new Error('reproducible: must be true in reproducible randomization mode')
  if (reproducible && randomizationMode !== 'reproducible') throw new Error('randomizationMode: reproducible builds require reproducible mode')
  if (reproducible && seed === undefined) throw new Error('seed: required for reproducible builds')
  const supportedLuauVersion = input.supportedLuauVersion === undefined ? DEFAULT_CONFIGURATION.supportedLuauVersion : input.supportedLuauVersion
  if (typeof supportedLuauVersion !== 'string' || supportedLuauVersion.length === 0) throw new Error('supportedLuauVersion: expected non-empty string')
  const identifierTransformation = enumField(input, 'identifierTransformation', DEFAULT_CONFIGURATION.identifierTransformation, ['seeded-scope-aware'], 'configuration')
  const vmBackend = enumField(input, 'vmBackend', DEFAULT_CONFIGURATION.vmBackend, ['register-vm', 'native-source', 'legacy-stack', 'legacy-register'], 'configuration')
  const outputFormat = enumField(input, 'outputFormat', DEFAULT_CONFIGURATION.outputFormat, ['luau', 'versioned-bytecode', 'luau+versioned-bytecode'], 'configuration')
  if (outputFormat !== 'luau' && vmBackend !== 'register-vm') throw new Error('outputFormat: bytecode output requires vmBackend=register-vm')

  const compatibilityInput = nestedRecord(input, 'compatibility', 'configuration')
  rejectUnknownKeys(compatibilityInput, Object.keys(DEFAULT_CONFIGURATION.compatibility), 'compatibility')
  const compatibility = {
    target: enumField(compatibilityInput, 'target', DEFAULT_CONFIGURATION.compatibility.target, ['roblox-luau'], 'compatibility'),
    preserveGlobals: booleanField(compatibilityInput, 'preserveGlobals', DEFAULT_CONFIGURATION.compatibility.preserveGlobals, 'compatibility'),
    preserveRobloxAPIs: booleanField(compatibilityInput, 'preserveRobloxAPIs', DEFAULT_CONFIGURATION.compatibility.preserveRobloxAPIs, 'compatibility'),
    generatedComments: false as const,
    requireNoRemoteActivation: booleanField(compatibilityInput, 'requireNoRemoteActivation', DEFAULT_CONFIGURATION.compatibility.requireNoRemoteActivation, 'compatibility'),
    allowUnsupportedConstructs: false as const,
  }
  if (compatibilityInput.generatedComments !== undefined && compatibilityInput.generatedComments !== false) throw new Error('compatibility.generatedComments: generated comments are not supported')
  if (compatibilityInput.allowUnsupportedConstructs !== undefined && compatibilityInput.allowUnsupportedConstructs !== false) throw new Error('compatibility.allowUnsupportedConstructs: unsupported constructs are never accepted silently')

  const performanceInput = nestedRecord(input, 'performanceBudgets', 'configuration')
  rejectUnknownKeys(performanceInput, Object.keys(DEFAULT_CONFIGURATION.performanceBudgets), 'performanceBudgets')
  const performanceBudgets = {
    maxCompilationMs: numberField(performanceInput, 'maxCompilationMs', DEFAULT_CONFIGURATION.performanceBudgets.maxCompilationMs, 'performanceBudgets'),
    maxOutputBytes: numberField(performanceInput, 'maxOutputBytes', DEFAULT_CONFIGURATION.performanceBudgets.maxOutputBytes, 'performanceBudgets'),
    maxRuntimeOverheadMedian: numberField(performanceInput, 'maxRuntimeOverheadMedian', DEFAULT_CONFIGURATION.performanceBudgets.maxRuntimeOverheadMedian, 'performanceBudgets'),
    maxRuntimeOverheadP95: numberField(performanceInput, 'maxRuntimeOverheadP95', DEFAULT_CONFIGURATION.performanceBudgets.maxRuntimeOverheadP95, 'performanceBudgets'),
    maxMemoryOverhead: numberField(performanceInput, 'maxMemoryOverhead', DEFAULT_CONFIGURATION.performanceBudgets.maxMemoryOverhead, 'performanceBudgets'),
    maxArtifactSize: numberField(performanceInput, 'maxArtifactSize', DEFAULT_CONFIGURATION.performanceBudgets.maxArtifactSize, 'performanceBudgets'),
  }

  return {
    schemaVersion: CONFIGURATION_SCHEMA_VERSION,
    supportedLuauVersion,
    preset,
    transformations: validateTransformations(input.transformations, presetDefaults.transformations),
    optimizations: validateOptimizations(input.optimizations, presetDefaults.optimizations),
    identifierTransformation,
    randomizationMode,
    reproducible,
    seed,
    vmBackend,
    outputFormat,
    compatibility,
    performanceBudgets,
    diagnosticLevel: enumField(input, 'diagnosticLevel', DEFAULT_CONFIGURATION.diagnosticLevel, ['error', 'warn', 'info', 'debug'], 'configuration'),
  }
}

export function configurationForPreset(preset: LuaCentrixPreset, overrides: Partial<LuaCentrixConfiguration> = {}): LuaCentrixConfiguration {
  return validateConfiguration({ ...DEFAULT_CONFIGURATION, preset, ...overrides, transformations: { ...PRESETS[preset].transformations, ...overrides.transformations }, optimizations: { ...PRESETS[preset].optimizations, ...overrides.optimizations } })
}

export function migrateConfiguration(input: unknown): LuaCentrixConfiguration {
  if (!isRecord(input)) throw new Error('configuration: expected object')
  if (input.schemaVersion === undefined || input.schemaVersion === 0) {
    const legacy = { ...input }
    delete legacy.schemaVersion
    if (legacy.vmType !== undefined) {
      legacy.vmBackend = legacy.vmType === 'register' ? 'register-vm' : legacy.vmType === 'stack' ? 'legacy-stack' : legacy.vmType
      delete legacy.vmType
    }
    if (legacy.renameLocals !== undefined) {
      legacy.transformations = { ...(isRecord(legacy.transformations) ? legacy.transformations : {}), identifierRenaming: legacy.renameLocals }
      delete legacy.renameLocals
    }
    return validateConfiguration({ ...legacy, schemaVersion: CONFIGURATION_SCHEMA_VERSION })
  }
  return validateConfiguration(input)
}

export class ConfigurationManager {
  validate(input: unknown): LuaCentrixConfiguration {
    return validateConfiguration(input)
  }

  migrate(input: unknown): LuaCentrixConfiguration {
    return migrateConfiguration(input)
  }

  forPreset(preset: LuaCentrixPreset, overrides: Partial<LuaCentrixConfiguration> = {}): LuaCentrixConfiguration {
    return configurationForPreset(preset, overrides)
  }
}
