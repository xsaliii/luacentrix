import { readdirSync, readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'

const assetsDir = join(process.cwd(), 'dist', 'assets')
if (!existsSync(assetsDir)) {
  console.error('dist/assets not found — run npm run build first')
  process.exit(1)
}
const files = readdirSync(assetsDir)
const gz = name => {
  const found = files.find(file => file.startsWith(name) && file.endsWith('.js'))
  return found ? gzipSync(readFileSync(join(assetsDir, found))).length : 0
}
const budgets = [
  ['index-', 90000],
  ['ui-', 60000],
  ['index-', 45000],
]
const indexJs = gz('index-')
const uiJs = gz('ui-')
const css = files.filter(file => file.endsWith('.css')).reduce((sum, file) => sum + gzipSync(readFileSync(join(assetsDir, file))).length, 0)
const initialTotal = indexJs + uiJs + css
console.log(`initial JS gzip: index ${indexJs}B + ui ${uiJs}B, css ${css}B, total ${initialTotal}B`)
for (const prefix of ['Docs-', 'Luau.Web.JSPI-', 'Luau.Web.Asyncify-', 'engine-core-']) {
  const found = files.find(file => file.startsWith(prefix))
  if (found) console.log(`lazy chunk ${found}: ${gzipSync(readFileSync(join(assetsDir, found))).length}B gzip (loaded only on demand, never on first paint)`)
}
let failed = false
if (indexJs > budgets[0][1]) { console.error(`index chunk over budget: ${indexJs} > ${budgets[0][1]}`); failed = true }
if (uiJs > budgets[1][1]) { console.error(`ui chunk over budget: ${uiJs} > ${budgets[1][1]}`); failed = true }
if (css > budgets[2][1]) { console.error(`css over budget: ${css} > ${budgets[2][1]}`); failed = true }
if (initialTotal > 175000) { console.error(`initial total over budget: ${initialTotal} > 175000`); failed = true }
if (failed) process.exit(1)
console.log('bundle budgets OK')
