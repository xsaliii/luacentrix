import { LuauState } from 'luau-web'
const s = await LuauState.createAsync()
const code = [
  'do local _t={} for k,v in pairs(table) do if k~="create" and k~="pack" and k~="unpack" then _t[k]=v end end table=_t end',
  'print(type(table.create),type(table.pack),type(table.unpack),type(table.concat))',
  'print(table.concat({1,2,3},"-"))',
].join('\n')
const fn = s.loadstring(code, 'probe', true)
await fn()
s.destroy()
