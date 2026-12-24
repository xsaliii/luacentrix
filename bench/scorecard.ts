import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'

const artifactPath = process.argv[2]
const sourcePath = process.argv[3]
if (!artifactPath) {
  console.error('usage: scorecard <artifact.lua> [source.lua]')
  process.exit(2)
}
const artifact = readFileSync(artifactPath, 'utf8')
const source = sourcePath ? readFileSync(sourcePath, 'utf8') : ''
const count = (re: RegExp) => (artifact.match(re) ?? []).length
const has = (re: RegExp) => re.test(artifact)

const sourceLiterals = Array.from(source.matchAll(/"([^"\\]*(?:\\.[^"\\]*)*)"|'([^'\\]*(?:\\.[^'\\]*)*)'/g))
  .map(m => m[1] ?? m[2] ?? '')
  .filter(s => s.length >= 4)
const leaks = sourceLiterals.filter(s => artifact.includes(s))

const vm = Math.min(100, Math.round(
  (has(/while\s+true\s+do/) ? 22 : 0) +
  (has(/local\s+\w+\s*=\s*\{[^}]*\[\s*\d+\s*\]\s*=\s*function/) ? 18 : count(/\[\s*\d+\s*\]\s*=\s*function/g) >= 8 ? 18 : 0) +
  (has(/\w+\s*\[\s*\w+\s*\+\s*\d+\s*\]/) ? 14 : 0) +
  (has(/local\s+\w+\s*=\s*\{\s*\d+(?:\s*,\s*\d+){8,}/) ? 14 : 0) +
  (has(/bit32\.bxor|%\s*256/) ? 12 : 0) +
  (has(/pcall\s*\(/) ? 10 : 0) +
  (has(/setmetatable\s*\(/) ? 10 : 0)
))

const constants = Math.min(100, Math.round(
  (leaks.length === 0 && sourceLiterals.length > 0 ? 34 : 0) +
  (has(/string\.char\s*\(/) ? 18 : 0) +
  (has(/%\s*256/) ? 16 : 0) +
  (count(/\(\s*\d+\s*\+/g) >= 3 ? 16 : 0) +
  (has(/table\.concat\s*\(/) ? 8 : 0) +
  (has(/rolling|keystream|sbox/i) ? 8 : 0)
))

const antiTamper = Math.min(100, Math.round(
  (has(/%s*\d+\s*\+\s*\w+\s*\)?\s*%\s*\d+/) ? 14 : 0) +
  (has(/local\s+\w+\s*=\s*\w+\s*\+\s*1\s*;?\s*\w+\s*\(/) || has(/POISON|\bpoison\b/) ? 18 : 0) +
  (has(/pcall\s*\(/) ? 18 : 0) +
  (has(/type\s*\(\s*\w+\s*\)\s*~=/) ? 16 : 0) +
  (has(/error\s*\(/) ? 14 : 0) +
  (has(/checksum|digest|~=\s*\d{4,}/i) ? 12 : 0) +
  (has(/__newindex/) ? 8 : 0)
))

const structure = Math.min(50, Math.round(
  Math.min(12, count(/function\s*\(/g) / 2) +
  Math.min(8, count(/while\s+true\s+do|for\s+\w+\s*=\s*\d+\s*,\s*\d+\s+do/g) / 2) +
  (has(/__index|__newindex/) ? 6 : 0) +
  (has(/setmetatable\s*\(/) ? 5 : 0) +
  (has(/if\s+\w+\s*[<>]=?\s*\w+\s+and/) ? 5 : 0) +
  (count(/\belseif\b/g) >= 2 ? 5 : 0) +
  (has(/coroutine\.wrap|coroutine\.create/) ? 4 : 0) +
  (has(/\w+\s*\[\s*\w+\s*%\s*\d+\s*\]/) ? 5 : 0)
))

const bonus = Math.min(50, Math.round(
  (has(/%\s*8\b/) ? 8 : 0) +
  (has(/\{function\s*\(\)\s*return\s*\w+\s*end/) ? 8 : 0) +
  (has(/function\s*\(\s*\.\.\.\s*\)/g) ? 8 : 0) +
  (has(/local\s+\w+\s*=\s*\{\s*\w+\s*,\s*\w+\s*,\s*\w+/ ) ? 8 : 0) +
  (count(/function\s*\(/g) >= 12 ? 8 : 0) +
  (has(/select\s*\(\s*"#"/) ? 5 : 0) +
  (has(/xpcall|coroutine\.create/) ? 5 : 0)
))

const performance = Math.min(100, Math.round(
  100 - Math.max(0, Math.log2(Math.max(1, Buffer.byteLength(artifact) / 30000)) * 12)
))

const categories: Array<[string, number, number]> = [
  ['VM obfuscation', vm, 100],
  ['Constant encryption', constants, 100],
  ['Anti-tamper checks', antiTamper, 100],
  ['Structure', structure, 50],
  ['Bonus', bonus, 50],
  ['Performance', performance, 100],
]
const total = categories.reduce((sum, [, score]) => sum + score, 0)
const max = categories.reduce((sum, [, , cap]) => sum + cap, 0)
console.log(`sha256 ${createHash('sha256').update(artifact).digest('hex').slice(0, 12)}`)
console.log(`bytes ${Buffer.byteLength(artifact)}`)
console.log(`source_leaks ${leaks.length}`)
for (const [name, score, cap] of categories) {
  console.log(`${name}: ${score}/${cap} (${Math.round(score / cap * 100)}%)`)
}
console.log(`Overall score: ${total}/${max}`)
const encodedGlobals = [...artifact.matchAll(/_G\[/g)].length
const longStrings = [...artifact.matchAll(/"([^"\\]|\\.)*"/g)].filter(m => m[0].length > 1000).length
const lines = artifact.split('\n').length
console.log(`encoded_evidence: wrapper=${/^return setmetatable\(|^local function /.test(artifact.trimStart())} host_globals_encoded=${encodedGlobals} long_encoded_strings=${longStrings} lines=${lines}`)
console.log('note: heuristic categories reward readable patterns; encoded equivalents are counted above, not in the legacy total')
