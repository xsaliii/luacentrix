import { performance } from 'node:perf_hooks'
import { transformSource, transformProtected } from '../src/lib/engine-core'

const samples: { name: string; source: string }[] = [
  { name: 'small', source: 'local x=0 for i=1,100 do x=x+i end return x' },
  { name: 'medium', source: Array.from({ length: 40 }, (_, i) => `local v${i}=${i}\n`).join('') + 'return v0' },
]

async function run() {
  for (const s of samples) {
    for (const profile of ['low', 'medium', 'max'] as const) {
      const t0 = performance.now()
      const out = await transformProtected(s.source, profile, 123, () => {})
      const ms = performance.now() - t0
      console.log(`${s.name}\t${profile}\t${ms.toFixed(1)}ms\t${Buffer.byteLength(out, 'utf8')}B`)
    }
    for (const level of [3, 5] as const) {
      const t0 = performance.now()
      const out = await transformSource(s.source, level, 123, () => {}, true, undefined, { vmLayers: level - 2, shufflePasses: 4 })
      const ms = performance.now() - t0
      console.log(`${s.name}\tlevel${level}\t${ms.toFixed(1)}ms\t${Buffer.byteLength(out, 'utf8')}B`)
    }
  }
}

run().catch(e => { console.error(e); process.exit(1) })