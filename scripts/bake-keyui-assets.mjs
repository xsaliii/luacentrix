import { readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { join, dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const sourceDir = process.argv[2] || process.env.CENTRIX_UI_DIR || 'D:\\Centrix UI'

function bake(sourceName, outputName, constName, versionName) {
  const sourcePath = join(sourceDir, sourceName)
  const source = readFileSync(sourcePath, 'utf8')
  const version = createHash('sha256').update(source).digest('hex').slice(0, 16)
  const outPath = join(root, 'worker', 'src', outputName)
  const body = `export const ${constName} = ${JSON.stringify(source)}\nexport const ${versionName} = ${JSON.stringify(version)}\n`
  writeFileSync(outPath, body)
  const roundTrip = JSON.parse(JSON.stringify(source))
  if (roundTrip !== source) throw new Error(`round-trip mismatch for ${sourceName}`)
  console.log(`${sourceName} -> ${outputName} (${source.length} chars, v=${version})`)
}

bake('CentrixUI.luau', 'centrixui-lib.ts', 'CENTRIXUI_LIB', 'CENTRIXUI_LIB_VERSION')
bake('CentrixUI_KeyUI.luau', 'keyui-template.ts', 'KEYUI_TEMPLATE', 'KEYUI_TEMPLATE_VERSION')
