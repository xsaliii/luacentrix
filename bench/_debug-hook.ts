import { readFileSync } from 'node:fs'
import { LuauState } from 'luau-web'

const source = readFileSync(process.argv[2], 'utf8')
const state = await LuauState.createAsync()
const lines: string[] = []
state.env.set('print', (...a: unknown[]) => lines.push(a.map(x => typeof x === 'string' ? x : String(x)).join('\t')), true)
const wrapped = `debug.sethook(function() error("INSTRUCTION_LIMIT",0) end,"",2000000)\nlocal f=function(...) ${source} end\nlocal ok,err=pcall(f)\nprint(ok,tostring(err))`
try {
  const fn = state.loadstring(wrapped, 'debug', true)
  await fn()
} catch (e) {
  lines.push(`outer: ${e instanceof Error ? e.message : String(e)}`)
}
console.log(lines.join('\n'))
state.destroy()
