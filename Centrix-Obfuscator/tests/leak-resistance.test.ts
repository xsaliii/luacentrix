import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { generateVM2, nestedVM2 } from '../src/vm/vm2/generator'
import { regCompile } from '../src/vm/RegCompiler'
import { lex } from '../src/lexer/Lexer'
import { parseWithErrors } from '../src/parser/Parser'
import { LuauState } from 'luau-web'

function ast(source: string) {
  const { tokens } = lex(source)
  const { ast, errors } = parseWithErrors(tokens)
  if (errors.length > 0) throw new Error(errors[0]!.message)
  return ast
}

async function exec(source: string): Promise<unknown[]> {
  const state = await LuauState.createAsync()
  try {
    return await state.loadstring(source, 't', true)()
  } finally {
    state.destroy()
  }
}

async function execQuiet(source: string): Promise<unknown[]> {
  const state = await LuauState.createAsync()
  state.env.set('print', () => {}, true)
  try {
    return await state.loadstring(source, 't', true)()
  } finally {
    state.destroy()
  }
}

const source = `
local function outer(n)
  local s = 0
  local function helper(x)
    return x * 3 + 1
  end
  for i = 1, n do
    s += helper(i)
  end
  return s
end
return outer(100)
`

test('large-token constant pools survive cache eviction', async () => {
  const fixture = readFileSync(new URL('../../bench/fixtures/prometheus-benchmark.lua', import.meta.url), 'utf8')
  const chunk = regCompile(ast(fixture))
  for (const seed of [1234, 4242, 9999]) {
    const artifact = generateVM2(chunk, { level: 'normal', seed })
    await execQuiet(artifact)
  }
})

test('vm2 secure output does not emit plaintext hybrid functions or superblocks', async () => {
  const chunk = regCompile(ast(source))
  for (const level of ['normal', 'max'] as const) {
    const artifact = generateVM2(chunk, { level, seed: 4242, hybridNative: true, hybridThreshold: 1, superblockMax: 32 })
    assert.deepEqual(await exec(artifact), [15250])
    assert.ok(!/\b_hf\d+\s*=/.test(artifact))
    assert.ok(!artifact.includes('local _sbT='))
  }
})

test('nested vm2 output does not emit plaintext hybrid functions or superblocks', async () => {
  const chunk = regCompile(ast(source))
  const artifact = nestedVM2(chunk, 1, 2, 3, { hybridNative: true, hybridThreshold: 1, superblockMax: 32 })
  assert.deepEqual(await exec(artifact), [15250])
  assert.ok(!/\b_hf\d+\s*=/.test(artifact))
  assert.ok(!artifact.includes('local _sbT='))
})

test('vm2 output does not expose fixed fold constants from report', async () => {
  const chunk = regCompile(ast(source))
  for (const seed of [1, 4242, 99999]) {
    const artifact = generateVM2(chunk, { level: 'max', seed })
    assert.deepEqual(await exec(artifact), [15250])
    assert.ok(!artifact.includes('40503'))
    assert.ok(!artifact.includes('*97)%65536'))
    assert.ok(!/local function _A\(/.test(artifact))
  }
})

test('tampered proto metadata still fails closed', async () => {
  const chunk = regCompile(ast(source))
  const artifact = generateVM2(chunk, { level: 'max', seed: 7 })
  assert.deepEqual(await exec(artifact), [15250])
  const marker = artifact.indexOf('_metaT={')
  assert.ok(marker >= 0)
  const record = artifact.slice(marker).match(/\[(\d+)\]=\{(\d+),(\d+),(\w+),(\d+),(\d+),(\d+)/)
  assert.ok(record)
  const j = marker + record!.index! + record![0].length - record![2]!.length
  const rep = String((Number(record![2]!) + 1) % 10)
  const tampered = artifact.slice(0, j) + rep + artifact.slice(j + 1)
  let result: unknown[] | null = null
  let threw = false
  try { result = await exec(tampered) } catch { threw = true }
  assert.ok(threw || JSON.stringify(result) !== JSON.stringify([15250]))
})

test('neutralizing poison flag assignments does not restore tampered metadata', async () => {
  const chunk = regCompile(ast(source))
  const artifact = generateVM2(chunk, { level: 'max', seed: 7 })
  assert.deepEqual(await exec(artifact), [15250])
  const marker = artifact.indexOf('_metaT={')
  assert.ok(marker >= 0)
  const record = artifact.slice(marker).match(/\[(\d+)\]=\{(\d+),(\d+),(\w+),(\d+),(\d+),(\d+)/)
  assert.ok(record)
  const j = marker + record!.index! + record![0].length - record![2]!.length
  const rep = String((Number(record![2]!) + 1) % 10)
  const tampered = artifact.slice(0, j) + rep + artifact.slice(j + 1)
  const neutralized = tampered.split('POISON.n=1;_pn=1;').join('POISON.n=POISON.n;_pn=_pn;')
  let result: unknown[] | null = null
  let threw = false
  try { result = await exec(neutralized) } catch { threw = true }
  assert.ok(threw || JSON.stringify(result) !== JSON.stringify([15250]))
})

test('code tampering breaks constant decryption even with poison neutralized', async () => {
  const chunk = regCompile(ast(source))
  const artifact = generateVM2(chunk, { level: 'normal', seed: 7 })
  assert.deepEqual(await exec(artifact), [15250])
  const match = artifact.match(/"[^"]{200,}"/)
  assert.ok(match)
  let offset = -1
  for (let i = 1; i < match![0].length; i++) if (/\d/.test(match![0][i]!)) { offset = i; break }
  assert.ok(offset > 0)
  const at = match!.index! + offset
  const tampered = artifact.slice(0, at) + (artifact[at] === '0' ? '1' : '0') + artifact.slice(at + 1)
  const neutralized = '_noop=function() end\n' + tampered.split('_scrm(').join('_noop(').split('POISON.n=1;_pn=1;').join('')
  await assert.rejects(() => exec(neutralized))
})

test('report-style static anchors are absent', async () => {  const chunk = regCompile(ast(source))
  const artifact = generateVM2(chunk, { level: 'max', seed: 11 })
  assert.deepEqual(await exec(artifact), [15250])
  assert.ok(!/\b_hf\d+\b/.test(artifact))
  assert.ok(!artifact.includes('local _sbT='))
  assert.ok(!/local function _A\(/.test(artifact))
  assert.ok(!artifact.includes('40503'))
  assert.ok(!artifact.includes('*97)%65536'))
  assert.ok(!artifact.includes('_vinit*31+pid*7919'))
})
