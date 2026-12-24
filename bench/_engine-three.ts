import { readFileSync, writeFileSync } from 'node:fs'
import { obfuscateSourceWithManifest } from '../src/lib/engine.ts'

const source = readFileSync(process.argv[2], 'utf8')
const out = await obfuscateSourceWithManifest(source, 'max', { engine: 'three-layer', seed: Number(process.argv[4] ?? 1) }, undefined, m => console.error(m))
writeFileSync(process.argv[3], out.output)
console.log('bytes', Buffer.byteLength(out.output))
console.log('sha', (await import('node:crypto')).createHash('sha256').update(out.output).digest('hex').slice(0, 16))
