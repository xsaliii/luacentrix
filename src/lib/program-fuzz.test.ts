import test from 'node:test'
import assert from 'node:assert/strict'
import { LuauState } from 'luau-web'
import { transformProtected } from './engine-core'

let state = 20261219
const next = (): number => { state = (state * 1103515245 + 12345) & 0x7fffffff; return state / 0x80000000 }
const pick = <T>(items: T[]): T => items[Math.floor(next() * items.length)]!

const statements = [
  'a = a + b',
  'b = b - a',
  'a = a * 2 + 1',
  'if a > b then a = a - 1 else b = b + 1 end',
  'for i = 1, 4 do a = a + i end',
  'local function g(x) return x + a end a = g(b)',
  'local h = function(y) b = b + y return b end b = h(a)',
  'do local c = a a = b b = c end',
  't[1] = a t[2] = b',
  'a = t[1] + t[2]',
  'local ok, v = pcall(function() if a > 100 then error("x", 0) end return a end) a = ok and v or a',
  'while a > 50 do a = a - 7 end',
  'repeat b = b + 1 until b > 5',
  'a = #t + select("#", a, b)',
  'local s = 0 for k, v in pairs(t) do s = s + v end a = a + s',
  'a = (function(q) return q * 2 end)(b)',
  'local u = {a, b, sum = a + b} a = u[1] + u.sum',
  'b = math.floor(a / 3) + a % 3',
]

function makeProgram(): string {
  const count = 4 + Math.floor(next() * 8)
  const body: string[] = [`local a = ${1 + Math.floor(next() * 9)}`, `local b = ${1 + Math.floor(next() * 9)}`, 'local t = {a, b}']
  for (let i = 0; i < count; i++) body.push(pick(statements))
  body.push('return a + b')
  return body.join('\n')
}

async function run(code: string): Promise<unknown[]> {
  const luau = await LuauState.createAsync()
  luau.env.set('print', () => {}, true)
  luau.env.set('loadstring', (c: string) => luau.loadstring(c, 'fuzz-dyn', true), true)
  try { return await luau.loadstring(code, 'fuzz', true)() } finally { luau.destroy() }
}

test('random programs match native across profiles', async () => {
  for (let i = 0; i < 8; i++) {
    const source = makeProgram()
    const expected = await run(source)
    for (const profile of ['medium', 'max'] as const) {
      const output = await transformProtected(source, profile, 4242, () => {})
      assert.deepEqual(await run(output), expected, `${profile} mismatch for program ${i}:\n${source}`)
    }
  }
})
