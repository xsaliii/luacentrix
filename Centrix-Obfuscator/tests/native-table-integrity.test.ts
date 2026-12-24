import test from 'node:test'
import assert from 'node:assert/strict'
import { LuauState } from 'luau-web'
import { lex } from '../src/lexer/Lexer.js'
import { parseWithErrors } from '../src/parser/Parser.js'
import { regCompile } from '../src/vm/RegCompiler.js'
import { generateVM2 } from '../src/vm/vm2/generator.js'

function artifact(source: string): string {
  const tokens = lex(source)
  assert.deepEqual(tokens.errors, [])
  const parsed = parseWithErrors(tokens.tokens)
  assert.deepEqual(parsed.errors, [])
  return generateVM2(regCompile(parsed.ast), { level: 'max', seed: 7 })
}

async function exec(source: string): Promise<unknown[]> {
  const state = await LuauState.createAsync()
  try {
    return await state.loadstring(source, 'native-integrity', true)()
  } finally {
    state.destroy()
  }
}

const source = 'local s=0 for i=1,40 do s+=i end return s'

test('tampering with a native table entry fails closed', async () => {
  const original = artifact(source)
  assert.deepEqual(await exec(original), [820])
  const found = original.match(/local (\w+)=\{\[(\d+)\]=\{\[(\d+)\]=function\(st\)/)
  assert.ok(found, 'native table entry not found')
  const [, table, pid, pc] = found!
  const copyLine = new RegExp(`local _sb0T=\\{\\};for (\\w+),(\\w+) in pairs\\(${table}\\) do local (\\w+)=\\{\\};for (\\w+),(\\w+) in pairs\\(\\2\\) do \\3\\[\\4\\]=\\5 end;_sb0T\\[\\1\\]=\\3 end`)
  assert.match(original, copyLine)
  const tamper = `local _orig=${table}[${pid}][${pc}];${table}[${pid}][${pc}]=function(st) _orig(st);st.R[2]=999 end\n`
  const tampered = original.replace(copyLine, match => match + tamper)
  assert.notEqual(tampered, original)
  await assert.rejects(() => exec(tampered))
  const injected = original.replace(copyLine, match => `${match}${table}[${pid}][99999]=function() end\n`)
  assert.notEqual(injected, original)
  await assert.rejects(() => exec(injected))
})
