import { LuauState } from 'luau-web'
import { readFileSync } from 'node:fs'
const code = readFileSync('C:/Users/Saliii/AppData/Local/Temp/opencode/vm3-body.lua', 'utf8')
const probe = `print("V",_d39u(_s3e4o2x4,53),_d39u(_s3g9j1cx,166),_d39u(_s3i41elw,77),_d39u(_s3kl4dn,7),_d39u(_s13ta3w,97))\n`
const marker = '\nlocal _c05i5kb'
const idx = code.indexOf(marker)
const patched = code.slice(0, idx) + probe + code.slice(idx)
const state = await LuauState.createAsync()
const lines: string[] = []
state.env.set('print', (...args: unknown[]) => { lines.push(args.map(a => JSON.stringify(a)).join(' ')) }, true)
try { await state.loadstring(patched, 'body', true)() }
catch (e) { console.log('error', e instanceof Error ? e.message : e) }
console.log(lines.slice(0, 5).join('\n'))
state.destroy()
