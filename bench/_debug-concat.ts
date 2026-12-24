import { LuauState } from 'luau-web'
import { readFileSync } from 'node:fs'
import { lex } from '../Centrix-Obfuscator/src/lexer/Lexer'
import { parseWithErrors } from '../Centrix-Obfuscator/src/parser/Parser'
import { printChunkOneLine, printExpression } from '../Centrix-Obfuscator/src/obfuscator/Printer'
import { hoistConstants } from '../Centrix-Obfuscator/src/vm/vm3/constants'

const src = readFileSync('luable-example-rhyp9zk4r9c2.lua', 'utf8')
const ast = parseWithErrors(lex(src).tokens).ast
const result = hoistConstants(ast, 4242)
const ids: string[] = []
function walk(value: unknown): void {
  if (Array.isArray(value)) { value.forEach(walk); return }
  if (value === null || typeof value !== 'object') return
  const node = value as Record<string, unknown>
  if (node.type === 'CompoundAssignmentStatement' && String(node.operator).startsWith('..')) {
    ids.push(`compound ${printExpression(node.var as never)} ${printExpression(node.value as never)}`)
  }
  if (node.type === 'BinaryExpression' && node.operator === '..') {
    const id = ids.length
    ids.push(`${printExpression(node.left as never)} .. ${printExpression(node.right as never)}`)
    const loc = node.loc!
    const replacement: Record<string, unknown> = {
      type: 'CallExpression',
      loc,
      callee: { type: 'Identifier', loc, name: '_ccheck' },
      args: [node.left, node.right, { type: 'NumberLiteral', loc, value: String(id) }],
    }
    for (const key of Object.keys(node)) delete node[key]
    Object.assign(node, replacement)
    return
  }
  for (const [key, child] of Object.entries(node)) {
    if (key === 'loc') continue
    walk(child)
  }
}
walk(result.ast.body)
const helper = `local function _ccheck(a,b,i)if a==nil or b==nil then error("NIL "..i,0)end return a..b end`
const code = [result.decoder, ...result.arrays.map(a => `local ${a.name}={${a.bytes.join(',')}}`), helper, printChunkOneLine(result.ast)].join('\n')
const state = await LuauState.createAsync()
state.env.set('print', () => {}, true)
try { await state.loadstring(code, 'body', true)(); console.log('ok') }
catch (e) {
  const msg = e instanceof Error ? e.message : String(e)
  console.log('error', msg)
  const id = Number(msg.match(/NIL (\d+)/)?.[1] ?? -1)
  console.log('expression', ids[id])
}
state.destroy()
