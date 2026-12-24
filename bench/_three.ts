import { readFileSync, writeFileSync } from 'node:fs'
import { transformThreeLayerVm } from '../src/lib/engine-core.ts'

const source = readFileSync(process.argv[2], 'utf8')
const out = await transformThreeLayerVm(source, 1, m => console.error(m))
writeFileSync(process.argv[3], out)
console.log('bytes', Buffer.byteLength(out))
