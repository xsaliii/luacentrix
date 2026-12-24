import test from 'node:test'
import assert from 'node:assert/strict'
import { LuauState } from 'luau-web'
import { transformSource, transformProtected } from './engine-core'

function rng(seed: number) {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6D2B79F5) >>> 0
    let t = Math.imul(s ^ (s >>> 15), 1 | s)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function genProgram(r: () => number): string {
  const vars = ['a', 'b', 'c', 'd']
  const lines: string[] = []
  for (const v of vars) lines.push(`local ${v}=${Math.floor(r() * 10)}`)
  const n = 3 + Math.floor(r() * 6)
  for (let i = 0; i < n; i++) {
    const v = vars[Math.floor(r() * vars.length)]!
    const op = ['+', '-', '*', '%'][Math.floor(r() * 4)]!
    const rhs = Math.floor(r() * 9) + 1
    if (op === '%') lines.push(`${v}=(${v}${op}${rhs})`)
    else lines.push(`${v}=${v}${op}${rhs}`)
  }
  lines.push(`return ${vars.join(',')}`)
  return lines.join('\n')
}

async function exec(source: string): Promise<unknown[]> {
  const state = await LuauState.createAsync()
  state.env.set('loadstring', (code: string) => state.loadstring(code, 'dynamic', true), true)
  try {
    return await state.loadstring(source, 'test', true)()
  } finally {
    state.destroy()
  }
}

test('fuzz smoke stack and protected', async () => {
  const r = rng(123456)
  for (let i = 0; i < 12; i++) {
    const src = genProgram(r)
    const expected = await exec(src)
    const s1 = await transformSource(src, 3, i + 1, () => {}, true, undefined, { vmLayers: 1, shufflePasses: 2 })
    assert.deepEqual(await exec(s1), expected)
    const p = await transformProtected(src, 'medium', i + 11, () => {})
    assert.deepEqual(await exec(p), expected)
  }
})