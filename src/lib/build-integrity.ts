export const BUILD_MANIFEST_SCHEMA_VERSION = 1

export type BuildManifest = {
  schemaVersion: typeof BUILD_MANIFEST_SCHEMA_VERSION
  inputSourceHash: string
  outputArtifactHash: string
  compilerVersion: string
  buildVersion: string
  buildConfiguration: unknown
  transformationConfiguration: unknown
  buildId: string
  buildTimestamp: string
  hashAlgorithm: 'SHA-256'
}

export type CreateBuildManifestOptions = {
  source: string | Uint8Array
  artifact: string | Uint8Array
  compilerVersion: string
  buildVersion: string
  buildConfiguration: unknown
  transformationConfiguration: unknown
  buildId?: string
  buildTimestamp?: string
}

export type VerificationResult = {
  ok: boolean
  errors: string[]
}

function bytes(value: string | Uint8Array): Uint8Array {
  return typeof value === 'string' ? new TextEncoder().encode(value) : value
}

export async function sha256Hex(value: string | Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes(value).slice())
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
}

export function canonicalize(value: unknown): string {
  if (value === undefined) return 'null'
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null'
  if (Array.isArray(value)) return `[${value.map(item => canonicalize(item)).join(',')}]`
  const record = value as Record<string, unknown>
  const entries = Object.keys(record)
    .filter(key => record[key] !== undefined)
    .sort()
    .map(key => `${JSON.stringify(key)}:${canonicalize(record[key])}`)
  return `{${entries.join(',')}}`
}

function requireText(value: string, field: string): void {
  if (typeof value !== 'string' || value.length === 0) throw new Error(`${field} must be a non-empty string`)
}

export async function createBuildManifest(options: CreateBuildManifestOptions): Promise<BuildManifest> {
  requireText(options.compilerVersion, 'compilerVersion')
  requireText(options.buildVersion, 'buildVersion')
  return {
    schemaVersion: BUILD_MANIFEST_SCHEMA_VERSION,
    inputSourceHash: await sha256Hex(options.source),
    outputArtifactHash: await sha256Hex(options.artifact),
    compilerVersion: options.compilerVersion,
    buildVersion: options.buildVersion,
    buildConfiguration: options.buildConfiguration,
    transformationConfiguration: options.transformationConfiguration,
    buildId: options.buildId ?? crypto.randomUUID(),
    buildTimestamp: options.buildTimestamp ?? new Date().toISOString(),
    hashAlgorithm: 'SHA-256',
  }
}

function checkStringField(manifest: BuildManifest, field: keyof BuildManifest, errors: string[]): void {
  if (typeof manifest[field] !== 'string' || (manifest[field] as string).length === 0) errors.push(`${field} must be a non-empty string`)
}

export async function verifyBuildManifest(
  manifest: BuildManifest,
  artifact: string | Uint8Array,
  source?: string | Uint8Array,
  expected?: Partial<Pick<BuildManifest, 'compilerVersion' | 'buildVersion' | 'buildConfiguration' | 'transformationConfiguration' | 'buildId' | 'buildTimestamp'>>,
): Promise<VerificationResult> {
  const errors: string[] = []
  if (!manifest || typeof manifest !== 'object') return { ok: false, errors: ['manifest must be an object'] }
  if (manifest.schemaVersion !== BUILD_MANIFEST_SCHEMA_VERSION) errors.push(`unsupported schemaVersion: ${String(manifest.schemaVersion)}`)
  if (manifest.hashAlgorithm !== 'SHA-256') errors.push(`unsupported hashAlgorithm: ${String(manifest.hashAlgorithm)}`)
  checkStringField(manifest, 'inputSourceHash', errors)
  checkStringField(manifest, 'outputArtifactHash', errors)
  checkStringField(manifest, 'compilerVersion', errors)
  checkStringField(manifest, 'buildVersion', errors)
  checkStringField(manifest, 'buildId', errors)
  checkStringField(manifest, 'buildTimestamp', errors)

  const outputArtifactHash = await sha256Hex(artifact)
  if (manifest.outputArtifactHash !== outputArtifactHash) errors.push('outputArtifactHash mismatch')
  if (source !== undefined) {
    const inputSourceHash = await sha256Hex(source)
    if (manifest.inputSourceHash !== inputSourceHash) errors.push('inputSourceHash mismatch')
  }
  if (expected?.compilerVersion !== undefined && manifest.compilerVersion !== expected.compilerVersion) errors.push('compilerVersion mismatch')
  if (expected?.buildVersion !== undefined && manifest.buildVersion !== expected.buildVersion) errors.push('buildVersion mismatch')
  if (expected?.buildConfiguration !== undefined && canonicalize(manifest.buildConfiguration) !== canonicalize(expected.buildConfiguration)) errors.push('buildConfiguration mismatch')
  if (expected?.transformationConfiguration !== undefined && canonicalize(manifest.transformationConfiguration) !== canonicalize(expected.transformationConfiguration)) errors.push('transformationConfiguration mismatch')
  if (expected?.buildId !== undefined && manifest.buildId !== expected.buildId) errors.push('buildId mismatch')
  if (expected?.buildTimestamp !== undefined && manifest.buildTimestamp !== expected.buildTimestamp) errors.push('buildTimestamp mismatch')
  return { ok: errors.length === 0, errors }
}

export class IntegrityVerifier {
  verify(manifest: BuildManifest, artifact: string | Uint8Array, source?: string | Uint8Array, expected?: Parameters<typeof verifyBuildManifest>[3]): Promise<VerificationResult> {
    return verifyBuildManifest(manifest, artifact, source, expected)
  }
}

export class BuildManifestWriter {
  create(options: CreateBuildManifestOptions): Promise<BuildManifest> {
    return createBuildManifest(options)
  }
}
