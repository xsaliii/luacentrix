import type { ProtectionProfile } from './engine-presets'
import { canonicalize, createBuildManifest, sha256Hex, type BuildManifest } from './build-integrity'

export { LEVELS, PROFILES, type ProtectionProfile } from './engine-presets'

export type ObfuscationRandomizationMode = 'fresh' | 'reproducible' | 'custom'

export type ObfuscateSourceOptions = {
  seed?: number
  reproducible?: boolean
  buildId?: string
  buildTimestamp?: string
  buildVersion?: string
  compilerVersion?: string
  engine?: 'vm3' | 'three-layer'
}

export type ProtectedBuild = {
  output: string
  manifest: BuildManifest
}

function randomUint32(): number {
  return crypto.getRandomValues(new Uint32Array(1))[0]!
}

function validateSeed(seed: number | undefined): void {
  if (seed === undefined) return
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) throw new Error('seed must be an integer between 0 and 4294967295')
}

function transformationConfiguration(profile: ProtectionProfile, seed: number, mode: ObfuscationRandomizationMode): Record<string, unknown> {
  return {
    schemaVersion: 1,
    profile,
    seed,
    randomizationMode: mode,
    engine: profile === 'low'
      ? 'rename-locals+string-encoder'
      : profile === 'max'
        ? 'vm2-register-hardened-nested'
        : 'vm2-register-balanced',
    outputFormat: 'luau',
    generatedComments: false,
    evaluationOrderPreservingConstants: profile !== 'low',
  }
}

export async function obfuscateSourceWithManifest(
  source: string,
  profile: ProtectionProfile,
  options: ObfuscateSourceOptions = {},
  signal?: AbortSignal,
  onProgress?: (message: string) => void,
): Promise<ProtectedBuild> {
  if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError')
  validateSeed(options.seed)
  if (options.reproducible && options.seed === undefined) throw new Error('reproducible builds require an explicit seed')
  const { transformProtected, transformThreeLayerVm } = await import('./engine-core')
  const seed = options.seed ?? randomUint32()
  const mode: ObfuscationRandomizationMode = options.reproducible ? 'reproducible' : options.seed === undefined ? 'fresh' : 'custom'
  const output = options.engine === 'three-layer'
    ? await transformThreeLayerVm(source, seed, message => onProgress?.(message), signal)
    : await transformProtected(source, profile, seed, message => onProgress?.(message), signal)
  const compilerVersion = options.compilerVersion ?? '1.1.0'
  const buildVersion = options.buildVersion ?? compilerVersion
  const transformation = transformationConfiguration(profile, seed, mode)
  const buildConfiguration = {
    schemaVersion: 1,
    profile,
    outputFormat: 'luau',
    compatibilityTarget: 'roblox-luau',
    generatedComments: false,
    randomizationMode: mode,
  }
  const sourceHash = await sha256Hex(source)
  const derivedBuildId = `build-${(await sha256Hex(canonicalize({ sourceHash, compilerVersion, buildConfiguration, transformation, buildVersion }))).slice(0, 32)}`
  const buildId = options.buildId ?? (mode === 'reproducible' ? derivedBuildId : crypto.randomUUID())
  const buildTimestamp = options.buildTimestamp ?? '1970-01-01T00:00:00.000Z'
  const manifest = await createBuildManifest({
    source,
    artifact: output,
    compilerVersion,
    buildVersion,
    buildConfiguration,
    transformationConfiguration: transformation,
    buildId,
    buildTimestamp,
  })
  return { output, manifest }
}

export async function obfuscateSource(source: string, profile: ProtectionProfile, signal?: AbortSignal, onProgress?: (message: string) => void): Promise<string> {
  return (await obfuscateSourceWithManifest(source, profile, {}, signal, onProgress)).output
}
