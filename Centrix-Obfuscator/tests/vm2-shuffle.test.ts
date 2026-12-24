import test from 'node:test'
import assert from 'node:assert/strict'
import { LuauState } from 'luau-web'
import { lex } from '../src/lexer/Lexer.js'
import { parseWithErrors } from '../src/parser/Parser.js'
import { regCompile } from '../src/vm/RegCompiler.js'
import { generateVM2 } from '../src/vm/vm2/generator.js'

function ast(source: string) {
  const tokens = lex(source)
  assert.deepEqual(tokens.errors, [])
  const parsed = parseWithErrors(tokens.tokens)
  assert.deepEqual(parsed.errors, [])
  return parsed.ast
}

function render(seed: number): string {
  return generateVM2(regCompile(ast('local function id(x) return x end local t={id(1)} return id(t[1])')), { level: 'max', seed })
}

test('generated proto slot aliases are per-seed shuffled without hardcoded SLOT names', () => {
  const first = render(1)
  const second = render(2)
  const repeated = render(1)
  assert.equal(first, repeated)
  assert.notEqual(first, second)
  assert.equal(first.includes('SLOT_'), false)
  assert.equal(second.includes('SLOT_'), false)
  assert.equal(first.includes('--'), false)
  assert.equal(second.includes('--'), false)
})

test('generated temporary identifiers are shuffled', () => {
  const artifact = generateVM2(regCompile(ast('local x={} for i=1,4 do x[i]=i end return x')), { level: 'max', seed: 4242 })
  for (const name of ['_i', '_k', '_v', '_t', '_s', '_r', '_n', '_x', '_p', '_b', '_f', '_h', '_sb', '_raw', '_op']) {
    assert.doesNotMatch(artifact, new RegExp(`\\b${name}\\b`), name)
  }
})

test('unseeded builds use fresh per-build randomness', () => {
  const renderUnseeded = () => generateVM2(regCompile(ast('return 7')), { level: 'max' })
  assert.notEqual(renderUnseeded(), renderUnseeded())
})

test('shuffling preserves custom __iter dispatch', async () => {
  const source = `
    local t={}
    local mt={__iter=function(obj)
      local i=0
      return function()
        i=i+1
        if i<=3 then return i end
      end
    end}
    setmetatable(t,mt)
    local out={}
    for x in t do out[#out+1]=x end
    return table.concat(out,",")
  `
  async function exec(code: string): Promise<unknown> {
    const state = await LuauState.createAsync()
    try {
      return await state.loadstring(code, 'custom-iter', true)()
    } finally {
      state.destroy()
    }
  }
  const expected = await exec(source)
  const protectedSource = generateVM2(regCompile(ast(source)), { level: 'max', seed: 4242 })
  assert.deepEqual(await exec(protectedSource), expected)
})
