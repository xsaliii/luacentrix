import { readFile } from 'node:fs/promises'
import { verifyBuildManifest, type BuildManifest } from '../lib/build-integrity.js'

const [artifactPath, manifestPath, sourcePath] = process.argv.slice(2)

if (!artifactPath || !manifestPath) {
  console.error('Usage: npm run verify-build -- <artifact> <artifact.manifest.json> [source]')
  process.exit(2)
}

const artifact = await readFile(artifactPath)
const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as BuildManifest
const source = sourcePath ? await readFile(sourcePath) : undefined
const result = await verifyBuildManifest(manifest, artifact, source)

if (!result.ok) {
  for (const error of result.errors) console.error(error)
  process.exit(1)
}

console.log(`verified ${artifactPath}`)
console.log(`artifact sha256 ${manifest.outputArtifactHash}`)
if (sourcePath) console.log(`source sha256 ${manifest.inputSourceHash}`)
console.log(`compiler ${manifest.compilerVersion}`)
console.log(`build ${manifest.buildVersion}`)
console.log(`buildId ${manifest.buildId}`)
