import test from 'node:test'
import assert from 'node:assert/strict'
import { LuauState } from 'luau-web'
import { lex } from '../src/lexer/Lexer'
import { parseWithErrors } from '../src/parser/Parser'
import { regCompile } from '../src/vm/RegCompiler'
import { generateVM2 } from '../src/vm/vm2/generator'

function ast(source: string) {
  const { tokens, errors } = lex(source)
  assert.deepEqual(errors, [])
  const parsed = parseWithErrors(tokens)
  assert.deepEqual(parsed.errors, [])
  return parsed.ast
}

async function exec(source: string): Promise<unknown[]> {
  const state = await LuauState.createAsync()
  try {
    return await state.loadstring(source, 'router', true)()
  } finally {
    state.destroy()
  }
}

test('decoy router keeps the real path and embeds an alternate descriptor', async () => {
  const artifact = generateVM2(regCompile(ast('return 7')), { level: 'normal', seed: 4242 })
  assert.deepEqual(await exec(artifact), [7])
  assert.match(artifact, /if \(\(\w+%2\)\*\(\(\w+\+1\)%2\)\)==1 then \w+=\w+\[\d+\] end/)
  assert.match(artifact, /local _PMa=\{.*?\};local _PM1=_PMa\[\(\(\w+%2\)\*\(\(\w+\+1\)%2\)\)\*\d+\+\d+\]/)
})

test('flat proto array integrity check trips on tampering', async () => {
  const artifact = generateVM2(regCompile(ast('return 7')), { level: 'normal', seed: 4242 })
  assert.deepEqual(await exec(artifact), [7])
  const tampered = artifact.replace(/if _pfs~=(\d+)/, (_m, d: string) => `if _pfs~=${Number(d) + 1}`)
  assert.notEqual(tampered, artifact)
  await assert.rejects(() => exec(tampered))
})

test('frame base and padding tables are integrity checked', async () => {
  const artifact = generateVM2(regCompile(ast('return 7')), { level: 'normal', seed: 4242 })
  assert.deepEqual(await exec(artifact), [7])
  const at = artifact.indexOf('local _metaT=')
  const seg = artifact.slice(at, artifact.indexOf('}', at) + 1)
  const patched = seg.replace(/\{(\d+),/, (_m, d: string) => `{${Number(d) + 1},`)
  const tampered = artifact.slice(0, at) + patched + artifact.slice(at + seg.length)
  assert.notEqual(tampered, artifact)
  await assert.rejects(() => exec(tampered))
})

test('decoy router keeps normal semantics across levels', async () => {
  const source = 'local t={} for i=1,5 do t[i]=i*i end return t[2]+t[5]'
  for (const level of ['normal', 'max'] as const) {
    const artifact = generateVM2(regCompile(ast(source)), { level, seed: 99 })
    assert.deepEqual(await exec(artifact), await exec(source))
  }
})
