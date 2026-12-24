import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { LuauState } from 'luau-web'
import { transformProtected } from './engine-core'

const fixture = resolve(import.meta.dirname, '..', '..', 'bench', 'fixtures', 'luable-example.lua')

async function captureDecoded(output: string): Promise<string> {
  const state = await LuauState.createAsync()
  let decoded = ''
  state.env.set('loadstring', (code: string) => {
    if (typeof code === 'string' && code.length > decoded.length) decoded = code
    return () => {}
  }, true)
  try { await state.loadstring(output, 'fixture-loader', true)() } finally { state.destroy() }
  return decoded
}

async function run(code: string): Promise<unknown[]> {
  const state = await LuauState.createAsync()
  state.env.set('print', () => {}, true)
  state.env.set('loadstring', (c: string) => state.loadstring(c, 'fixture-decoded', true), true)
  try { return await state.loadstring(code, 'fixture', true)() } finally { state.destroy() }
}

for (const profile of ['low', 'medium', 'max'] as const) {
  for (const seed of [1, 7, 12345]) {
    test(`${profile} seed ${seed} attached fixture compiles and matches source`, { skip: !existsSync(fixture) }, async () => {
      const source = readFileSync(fixture, 'utf8')
      const output = await transformProtected(source, profile, seed, () => {})
      assert.deepEqual(await run(output), await run(source))
      if (profile !== 'low') {
        const decoded = await captureDecoded(output)
        if (decoded.length > 0) {
          await run(decoded)
          assert.ok(!decoded.includes('string.unpack'), 'decoded payload must not require string.unpack')
          assert.ok(!decoded.includes('string.pack'), 'decoded payload must not require string.pack')
        }
      }
    })
  }
}

test('max and medium artifacts use a single-return wrapper with no plaintext tokens', { skip: !existsSync(fixture) }, async () => {
  const source = readFileSync(fixture, 'utf8')
  for (const profile of ['medium', 'max'] as const) {
    const output = await transformProtected(source, profile, 4242, () => {})
    assert.ok(output.trimStart().startsWith('local ') || output.trimStart().startsWith('return setmetatable('), `${profile} must define its environment/decoder first or enter through the wrapper`)
    assert.ok(output.includes('return setmetatable('), `${profile} must enter through a single-return setmetatable wrapper`)
    assert.ok(!output.includes('_OUTER_TOKEN'), `${profile} must not leak _OUTER_TOKEN`)
    assert.ok(!output.includes('_INNER_TOKEN'), `${profile} must not leak _INNER_TOKEN`)
    assert.ok(!/_?\w*Token=\d/.test(output), `${profile} must not contain a plaintext token assignment`)
    assert.ok(output.split('\n').length <= 4, `${profile} artifact must be a single-line return expression after the decoder`)
    assert.ok(/local \w+=\w+\[\d+\]/.test(output), `${profile} must resolve host bindings through the wrapper table`)
    assert.ok(!/local \w+=table\.unpack/.test(output), `${profile} must not bind host functions as readable locals`)
    assert.ok(!/local \w+=\{(\d+,){500,}\d+\}/.test(output), `${profile} must not contain a numeric code table`)
  }
})

test('artifacts run in executor-style environments with an empty _G table', { skip: !existsSync(fixture) }, async () => {
  const source = readFileSync(fixture, 'utf8')
  const runEmptyG = async (code: string): Promise<unknown[]> => {
    const state = await LuauState.createAsync()
    state.env.set('print', () => {}, true)
    state.env.set('loadstring', (c: string) => state.loadstring(c, 'fixture-decoded', true), true)
    state.env.set('_G', {}, true)
    try { return await state.loadstring(code, 'main', true)() } finally { state.destroy() }
  }
  const expected = await runEmptyG(source)
  for (const profile of ['medium', 'max'] as const) {
    const output = await transformProtected(source, profile, 4242, () => {})
    assert.deepEqual(await runEmptyG(output), expected, `${profile} empty-_G mismatch`)
  }
})

test('coroutine yield across obfuscated frames matches source', async () => {
  const source = 'local co = coroutine.create(function() local function inner() coroutine.yield(41) return 1 end local a = inner() return a + 1 end) local ok1, v1 = coroutine.resume(co) local ok2, v2 = coroutine.resume(co) return ok1, v1, ok2, v2'
  for (const profile of ['medium', 'max'] as const) {
    const output = await transformProtected(source, profile, 4242, () => {})
    assert.deepEqual(await run(output), await run(source), `${profile} coroutine yield mismatch`)
  }
})

test('dynamic loadstring code still executes after obfuscation', async () => {
  const source = 'local f = loadstring("return 40 + 2") return f()'
  for (const profile of ['medium', 'max'] as const) {
    const output = await transformProtected(source, profile, 4242, () => {})
    assert.deepEqual(await run(output), await run(source), `${profile} loadstring mismatch`)
  }
})

test('roblox-style globals record identical call sequences', async () => {
  const source = [
    'local players = game:GetService("Players")',
    'local v = Vector3.new(1, 2, 3)',
    'local waited = task.wait(0.5)',
    'players:Kick("test")',
    'return v.x + v.y + v.z, waited',
  ].join('\n')
  const runWithStubs = async (code: string): Promise<{ result: unknown[]; calls: string[] }> => {
    const state = await LuauState.createAsync()
    const calls: string[] = []
    state.env.set('print', () => {}, true)
    state.env.set('loadstring', (c: string) => state.loadstring(c, 'fixture-decoded', true), true)
    state.env.set('game', {
      GetService: (name: string) => { calls.push('GetService:' + name); return { Kick: (reason: string) => { calls.push('Kick:' + reason) } } },
    }, true)
    state.env.set('task', { wait: (n: number) => { calls.push('wait:' + n); return 0 } }, true)
    state.env.set('Vector3', { new: (x: number, y: number, z: number) => { calls.push(`Vector3:${x},${y},${z}`); return { x, y, z } } }, true)
    try {
      const result = await state.loadstring(code, 'fixture', true)()
      return { result: result as unknown[], calls }
    } finally {
      state.destroy()
    }
  }
  const expected = await runWithStubs(source)
  for (const profile of ['medium', 'max'] as const) {
    const output = await transformProtected(source, profile, 4242, () => {})
    const actual = await runWithStubs(output)
    assert.deepEqual(actual.result, expected.result, `${profile} roblox stub result mismatch`)
    assert.deepEqual(actual.calls, expected.calls, `${profile} roblox stub call sequence mismatch`)
  }
})

test('error level 0 messages are preserved exactly', async () => {
  const source = 'local function f() error("boom", 0) end local ok, err = pcall(f) return ok, err'
  for (const profile of ['medium', 'max'] as const) {
    const output = await transformProtected(source, profile, 4242, () => {})
    assert.deepEqual(await run(output), await run(source), `${profile} level-0 error mismatch`)
  }
})

test('potaw fixture compiles and matches source at medium and max', async () => {
  const potaw = resolve(import.meta.dirname, '..', '..', 'bench', 'fixtures', 'luable-example-potaw0006kq8.lua')
  const source = readFileSync(potaw, 'utf8')
  for (const profile of ['medium', 'max'] as const) {
    const output = await transformProtected(source, profile, 4242, () => {})
    assert.deepEqual(await run(output), await run(source), `${profile} potaw fixture mismatch`)
  }
})

test('interpolated strings keep Luau semantics through the pipeline', async () => {
  const source = 'local x = 5 local t = setmetatable({}, {__tostring = function() return "T" end}) local tostring = function() return "shadow" end return `val={x} {true} {nil} {t}`'
  for (const profile of ['medium', 'max'] as const) {
    const output = await transformProtected(source, profile, 4242, () => {})
    assert.deepEqual(await run(output), await run(source), `${profile} interpolation mismatch`)
  }
})

test('tampering with the encoded code string fails the integrity guard', { skip: !existsSync(fixture) }, async () => {
  const source = readFileSync(fixture, 'utf8')
  const output = await transformProtected(source, 'medium', 4242, () => {})
  const match = output.match(/"[^"]{1000,}"/)
  assert.ok(match, 'expected a long encoded code string')
  const at = match.index! + 500
  const flipped = output.slice(0, at) + (output[at] === '0' ? '1' : '0') + output.slice(at + 1)
  await assert.rejects(run(flipped))
})

test('tampering with max token halves stops the runner', { skip: !existsSync(fixture) }, async () => {
  const source = readFileSync(fixture, 'utf8')
  const output = await transformProtected(source, 'max', 4242, () => {})
  const tampered = output.replace(/(\w+)\*65536\+/, '($1+1)*65536+')
  assert.notEqual(tampered, output, 'expected a token-half comparison to patch')
  const result = await run(tampered)
  assert.deepEqual(result, [], 'tampered token halves must yield no results')
})

test('many-function scripts compile through the size ladder and match source', async () => {
  const parts: string[] = ['local total = 0']
  for (let i = 0; i < 120; i++) {
    parts.push(`local function f${i}(x) local y = x * ${i + 2} + ${i * 7 + 1} if y > 100 then y = y % 97 end return y end`)
    parts.push(`total = total + f${i}(${i + 3})`)
  }
  parts.push('print(total)')
  const source = parts.join('\n')
  for (const profile of ['medium', 'max'] as const) {
    const output = await transformProtected(source, profile, 4242, () => {})
    assert.deepEqual(await run(output), await run(source))
  }
})

test('different seeds produce different protected output', { skip: !existsSync(fixture) }, async () => {
  const source = readFileSync(fixture, 'utf8')
  const a = await transformProtected(source, 'max', 101, () => {})
  const b = await transformProtected(source, 'max', 202, () => {})
  assert.notEqual(a, b)
})

test('generated identifiers are derived from the seed', { skip: !existsSync(fixture) }, async () => {
  const source = readFileSync(fixture, 'utf8')
  for (const seed of [11, 29, 57]) {
    const output = await transformProtected(source, 'max', seed, () => {})
    for (const marker of ['_cffs_', 'local function d1', 'local _vf=', 'local _d1,_d2']) {
      assert.ok(!output.includes(marker), `fixed marker appeared: ${marker}`)
    }
  }
})
