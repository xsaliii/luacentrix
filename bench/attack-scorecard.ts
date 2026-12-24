import { LuauState } from 'luau-web'
import { transformProtected } from '../src/lib/engine-core'

const source = `
local secret = "ZQX_SECRET_ALPHA"
local other = "ZQX_SECRET_BETA"
local acc = 0
for i = 1, 20 do acc += i * 3 end
local t = { secret, other, acc }
return t[1], t[2], t[3]
`

const artifact = await transformProtected(source, 'medium', 1234, () => {})

async function run(code: string): Promise<{ ok: boolean; result?: unknown; error?: string }> {
  const state = await LuauState.createAsync()
  state.env.set('loadstring', (c: string) => state.loadstring(c, 'dyn', true), true)
  try {
    return { ok: true, result: await state.loadstring(code, 'score', true)() }
  } catch (error) {
    return { ok: false, error: String(error).slice(0, 120) }
  } finally {
    state.destroy()
  }
}

interface Check { name: string; category: string; pass: boolean; detail: string }
const checks: Check[] = []
const add = (name: string, category: string, pass: boolean, detail: string) => checks.push({ name, category, pass, detail })

add('source constants hidden', 'constants', !artifact.includes('ZQX_SECRET_ALPHA') && !artifact.includes('ZQX_SECRET_BETA'), 'secrets absent from artifact')
add('constant pool permuted', 'constants', /_k2o=\{/.test(artifact) && /_k2q=\{/.test(artifact), '_k2o/_k2q share maps present')
add('shares split across tables', 'constants', /_k2u=\{/.test(artifact) && /_k2t=\{/.test(artifact), '_k2t/_k2u split present')
add('constant decode keyed by digest', 'constants', /_kmrg\([^;]{0,400}?_hproto\(/.test(artifact), '_hproto inside pool decode')
add('bounded constant cache', 'constants', /_vdrop=function/.test(artifact), '_vdrop eviction present')
const dispatchSnippet = artifact.match(/_rev\[[^\]]{0,80}_pm1[^\]]{0,20}\]/)?.[0] ?? (artifact.includes('_pm1') ? 'pm1 present, pattern not matched' : 'pm1 missing')
add('per-proto opcode mask', 'vm', dispatchSnippet.includes('_pm1') && dispatchSnippet.includes('_rev['), dispatchSnippet)
add('mode tables shuffled', 'vm', /_arithP=\{/.test(artifact) && /_cmpP=\{/.test(artifact), '_arithP/_cmpP present')
add('family tables shuffled', 'vm', /_setmP=\{/.test(artifact) && /_brmP=\{/.test(artifact), '_setmP/_brmP present')
add('multi-channel poison', 'anti-tamper', artifact.includes('POISON.m') && artifact.includes('POISON.q'), 'n/m/q channels present')
add('entry probe unconditional', 'anti-tamper', /_eprobe=function/.test(artifact) && /_pf=function/.test(artifact), '_eprobe/_pf emitted')
add('decoy router present', 'bonus', /local _PMa=\{/.test(artifact) && /\(\(\w+%2\)\*\(\(\w+\+1\)%2\)\)==1/.test(artifact), '_PMa selection + router predicate')
add('flat proto staging', 'structure', /local _PF0=\{/.test(artifact) && /for _qi1=1,#_PF0 do _PF1\[_qi1\]=_PF0\[_po1\[_qi1\]\] end/.test(artifact), '_PF0 -> _po1 -> _PF1')
const maskKey = artifact.match(/_pm1=1\+\(\((\w+)\*131\+(\w+)\[1\]\)%251\)/)
add('opcode mask keyed by proto state', 'vm', maskKey !== null && maskKey[1] !== maskKey[2], maskKey?.[0] ?? 'mask formula not found')
const vdi = artifact.match(/_vdiX=\{([^}]*)\}/)
const protoIds = vdi ? [...vdi[1]!.matchAll(/\[(\d+)\]/g)].map(m => Number(m[1])).sort((a, b) => a - b) : []
const hasGap = protoIds.some((id, i) => i > 0 && id - protoIds[i - 1]! > 1)
add('proto ids non-sequential', 'structure', protoIds.length >= 2 && hasGap, `${protoIds.length} ids, gap ${hasGap}`)
add('no nested proto tree anchor', 'structure', !/=\{\[\w+\]=\{\[\w+\]=\{\[\w+\]=\{/.test(artifact), 'no 3-level descriptor nesting')
const secrets = ['ZQX_SECRET_ALPHA', 'ZQX_SECRET_BETA']
const forms = (s: string): string[] => [s, [...s].reverse().join(''), Buffer.from(s).toString('base64'), Buffer.from(s).toString('hex')]
add('secrets survive common transforms', 'constants', secrets.every(secret => forms(secret).every(form => !artifact.includes(form))), 'raw/reverse/base64/hex absent')

const clean = await run(artifact)
const match = artifact.match(/"[^"]{200,}"/)
let patchPass = false
let patchDetail = 'no encoded code string found'
if (match) {
  let offset = -1
  for (let i = 1; i < match[0].length; i++) if (/\d/.test(match[0][i]!)) { offset = i; break }
  if (offset > 0) {
    const at = match.index! + offset
    const tampered = artifact.slice(0, at) + (artifact[at] === '0' ? '1' : '0') + artifact.slice(at + 1)
    const neutralized = '_noop=function() end\n' + tampered.split('_scrm(').join('_noop(').split('POISON.n=1;_pn=1;').join('')
    const attacked = await run(neutralized)
    patchPass = !attacked.ok || JSON.stringify(attacked.result) !== JSON.stringify(clean.result)
    patchDetail = attacked.ok ? `result ${JSON.stringify(attacked.result)}` : 'rejected'
  }
}
add('patch survives poison removal', 'anti-tamper', patchPass, patchDetail)

const tamperedMeta = artifact.replace(/(\[\d+\]=\{\d+,\d+,\w+,\d+,\d+,\d+,)(\d+)/g, (_m, head: string, vd: string) => `${head}${Number(vd) + 1}`)
let vdPass = false
let vdDetail = 'no _metaT entry'
if (tamperedMeta !== artifact) {
  const neutralized = '_noop=function() end\n' + tamperedMeta.split('_scrm(').join('_noop(').split('POISON.n=1;_pn=1;').join('')
  const attacked = await run(neutralized)
  vdPass = !attacked.ok || JSON.stringify(attacked.result) !== JSON.stringify(clean.result)
  vdDetail = attacked.ok ? `result ${JSON.stringify(attacked.result)}` : 'rejected'
}
add('vd patch survives poison removal', 'anti-tamper', vdPass, vdDetail)

const categories = [...new Set(checks.map(check => check.category))]
console.log(`artifact bytes ${artifact.length}`)
for (const category of categories) {
  const items = checks.filter(check => check.category === category)
  const passed = items.filter(check => check.pass).length
  console.log(`${category}: ${passed}/${items.length} (${Math.round(passed / items.length * 100)}%)`)
  for (const item of items) console.log(`  ${item.pass ? 'PASS' : 'FAIL'} ${item.name} - ${item.detail}`)
}
