import { readFileSync } from 'node:fs'
import { LuauState } from 'luau-web'

const file = process.argv[2]
if (!file) { console.error('usage: _runner.ts <file.lua>'); process.exit(2) }
const source = readFileSync(file, 'utf8')

const lines: string[] = []
const state = await LuauState.createAsync()
state.env.set('print', (...args: unknown[]) => {
  lines.push(args.map(a => (typeof a === 'string' ? a : String(a))).join('\t'))
}, true)
state.env.set('loadstring', (code: string) => state.loadstring(code, 'bench-dyn', true), true)

let error: string | null = null
const start = performance.now()
try {
  const fn = state.loadstring(source, 'bench-run', true)
  await fn()
} catch (err) {
  error = err instanceof Error ? err.message : String(err)
} finally {
  state.destroy()
}
const elapsed = performance.now() - start

const stdout = lines.join('\n')
process.stdout.write('@@LUABLE@@' + Buffer.from(stdout, 'utf8').toString('base64') + '@@END@@\n')
process.stdout.write('@@MS@@' + elapsed.toFixed(3) + '@@END@@\n')
process.stdout.write('@@ERR@@' + Buffer.from(error ?? '', 'utf8').toString('base64') + '@@END@@\n')
