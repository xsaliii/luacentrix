import test from 'node:test'
import assert from 'node:assert/strict'
import { LuauState } from 'luau-web'
import { lex } from '../src/lexer/Lexer.js'
import { parseWithErrors } from '../src/parser/Parser.js'
import { regCompile } from '../src/vm/RegCompiler.js'
import { generateVM2 } from '../src/vm/vm2/generator.js'
import { serializeRegChunk, deserializeRegChunk, REG_BYTECODE_FORMAT_VERSION } from '../src/vm/BytecodeSerializer.js'
function ast(source: string) {
  const tokens = lex(source)
  assert.deepEqual(tokens.errors, [])
  const parsed = parseWithErrors(tokens.tokens)
  assert.deepEqual(parsed.errors, [])
  return parsed.ast
}

async function execute(source: string): Promise<unknown[]> {
  const state = await LuauState.createAsync()
  try { return await state.loadstring(source, 'bytecode-serializer', true)() } finally { state.destroy() }
}

test('versioned serialization round trips every constant type and nested protos', () => {
  const chunk = regCompile(ast('local function f(x) return x end return f(1)'))
  chunk.K.push(null, true, false, Number.NaN, Infinity, -Infinity, -0, Number.MAX_VALUE, Number.MIN_VALUE, '\0', '\xff', 'hello')
  const restored = deserializeRegChunk(serializeRegChunk(chunk))
  assert.equal(restored.K.length, chunk.K.length)
  for (let i = 0; i < chunk.K.length; i++) {
    const original = chunk.K[i]
    const copy = restored.K[i]
    if (typeof original === 'number' && Number.isNaN(original)) assert.ok(Number.isNaN(copy))
    else if (Object.is(original, -0)) assert.ok(Object.is(copy, -0))
    else assert.equal(copy, original)
  }
  assert.deepEqual(restored.code, chunk.code)
  assert.equal(restored.protos?.length, chunk.protos?.length)
  assert.deepEqual(restored.protos?.[0]?.K, chunk.protos?.[0]?.K)
  assert.deepEqual(restored.protos?.[0]?.code, chunk.protos?.[0]?.code)
})

test('serialized bytecode can generate a working VM', async () => {
  const source = 'local function f(x) return x+1 end local a,b=f(1),2 return a,b,a+b'
  const expected = await execute(source)
  const chunk = regCompile(ast(source))
  const restored = deserializeRegChunk(serializeRegChunk(chunk))
  const output = generateVM2(restored, { level: 'normal', seed: 7 })
  assert.deepEqual(await execute(output), expected)
})

test('rejects truncation, corruption, invalid magic, and unsupported versions', () => {
  const serialized = serializeRegChunk(regCompile(ast('return "hello",1,true')))
  assert.throws(() => deserializeRegChunk(serialized.slice(0, serialized.length - 1)))
  const text = new TextDecoder().decode(serialized)
  const replaceAt = text.indexOf('hello')
  assert.ok(replaceAt >= 0)
  const changed = new TextEncoder().encode(`${text.slice(0, replaceAt)}hellp${text.slice(replaceAt + 5)}`)
  assert.throws(() => deserializeRegChunk(changed), /checksum mismatch/)
  const invalidMagic = JSON.parse(text) as { magic: string }
  invalidMagic.magic = 'other'
  assert.throws(() => deserializeRegChunk(new TextEncoder().encode(JSON.stringify(invalidMagic))), /magic/)
  const invalidVersion = JSON.parse(text) as { formatVersion: number }
  invalidVersion.formatVersion = REG_BYTECODE_FORMAT_VERSION + 1
  assert.throws(() => deserializeRegChunk(new TextEncoder().encode(JSON.stringify(invalidVersion))), /formatVersion/)
})

test('rejects invalid operands and references before serialization', () => {
  const chunk = regCompile(ast('return 1'))
  chunk.code[2] = 999
  assert.throws(() => serializeRegChunk(chunk))
  const invalidCode = regCompile(ast('return 1'))
  invalidCode.code[0] = Number.NaN
  assert.throws(() => serializeRegChunk(invalidCode))
  const invalidProto = regCompile(ast('local function f() return 1 end return f'))
  assert.ok(invalidProto.protos)
  invalidProto.protos[0]!.nInstructions = 99
  assert.throws(() => serializeRegChunk(invalidProto))
})
