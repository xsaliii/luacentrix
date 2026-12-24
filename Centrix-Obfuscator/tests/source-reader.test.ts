import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { readSourceFile, readSourceText, sourceByteLength } from '../src/SourceReader.js'

test('reads in-memory UTF-8 source with accurate byte length', () => {
  const source = 'local x="😀" return x'
  const document = readSourceText(source, 'memory.luau', 1024)
  assert.equal(document.source, source)
  assert.equal(document.sourceName, 'memory.luau')
  assert.equal(document.byteLength, sourceByteLength(source))
  assert.ok(document.byteLength > source.length)
  assert.throws(() => readSourceText(source, 'memory.luau', 1), /maxBytes/)
  assert.throws(() => readSourceText(source, 'memory.luau', 0), /maxBytes/)
})

test('reads UTF-8 files and rejects oversized or invalid UTF-8 input', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'luacentrix-source-'))
  try {
    const validPath = join(directory, 'valid.luau')
    writeFileSync(validPath, 'return "é😀"', 'utf8')
    const document = await readSourceFile(validPath)
    assert.ok(document.source.includes('😀'))
    assert.equal(document.sourceName, validPath)
    await assert.rejects(() => readSourceFile(validPath, { maxBytes: 1 }), /maxBytes/)
    const invalidPath = join(directory, 'invalid.luau')
    writeFileSync(invalidPath, new Uint8Array([0xff, 0xfe, 0x61]))
    await assert.rejects(() => readSourceFile(invalidPath), /UTF-8/)
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})
