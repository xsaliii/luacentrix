import test from 'node:test'
import assert from 'node:assert/strict'
import { LuauState } from 'luau-web'
import { transformProtected } from './engine-core'

async function execute(source: string): Promise<unknown[]> {
  const state = await LuauState.createAsync()
  try {
    return await state.loadstring(source, 'evaluation-order', true)()
  } finally {
    state.destroy()
  }
}

for (const profile of ['low', 'medium', 'max'] as const) {
  test(`${profile} does not evaluate expressions in untaken branches`, async () => {
    const source = `
local called=false
local function value(x) called=true return x end
if false then local x=value("hello") end
return called
`
    const expected = await execute(source)
    const output = await transformProtected(source, profile, 1, () => {})
    const actual = await execute(output)
    assert.deepEqual(actual, expected)
    assert.deepEqual(actual, [false])
  })

  test(`${profile} preserves original expression evaluation order`, async () => {
    const source = `
local order={}
local function value(x) order[#order+1]=x return x end
local t={[value("a")]=value("b"),value("c"),value("d")}
local x=value("e") or value("f")
local y=value("g") and value("h")
if value("i") then local z=value("j") end
return table.concat(order, ",")
`
    const expected = await execute(source)
    const output = await transformProtected(source, profile, 7, () => {})
    const actual = await execute(output)
    assert.deepEqual(actual, expected)
  })
}
