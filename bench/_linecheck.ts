import { readFileSync } from 'node:fs'
import { LuauState } from 'luau-web'

const line = readFileSync('C:/Users/Saliii/AppData/Local/Temp/opencode/vm3-medium.lua', 'utf8').split('\n')[90]!
const parts = line.split(';')
for (let i = 0; i < parts.length; i++) {
  const state = await LuauState.createAsync()
  try { state.loadstring(parts[i]!, 'probe', true) }
  catch (e) {
    const msg = e instanceof Error ? e.message.slice(0, 160) : String(e)
    if (msg.includes('Malformed number')) console.log('malformed part', i, JSON.stringify(parts[i]!.slice(0, 200)))
  }
  state.destroy()
}
