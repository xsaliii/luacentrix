import test from 'node:test'
import assert from 'node:assert/strict'
import { LuauState } from 'luau-web'
import { transformProtected } from './engine-core'

const scripts = [
  'local key=getgenv().LuaCentrixKey if key~="abc" then error("bad key") end return key',
  'local ws=game:GetService("Workspace") local p=Instance.new("Part") return p.Name, ws.Name',
  'local v=Vector3.new(1,2,3) local x=v.X+v.Y+v.Z return x',
  'local t={} for i=1,12 do t[i]=i*i end local s=0 for i=1,#t do s+=t[i] end return s',
  'local function f(a,b) return a>b and a or b end return f(3,9),f(8,2)',
]

function setup(state: LuauState) {
  state.env.set('game', { GetService: () => ({ Name: 'Workspace' }) }, true)
  state.env.set('workspace', { Name: 'Workspace' }, true)
  state.env.set('Instance', { new: () => ({ Name: 'Part' }) }, true)
  state.env.set('Vector3', { new: (x: number, y: number, z: number) => ({ X: x, Y: y, Z: z }) }, true)
  state.env.set('getgenv', () => ({ LuaCentrixKey: 'abc' }), true)
}

async function run(code: string): Promise<unknown[]> {
  const state = await LuauState.createAsync()
  state.env.set('print', () => {}, true)
  state.env.set('loadstring', (value: string) => state.loadstring(value, 'inner', true), true)
  setup(state)
  try { return await state.loadstring(code, 'fixture', true)() } finally { state.destroy() }
}

for (let index = 0; index < scripts.length; index++) {
  for (const profile of ['low', 'medium', 'max'] as const) {
    for (const seed of [5, 91]) {
      test(`roblox matrix ${index + 1} ${profile} seed ${seed}`, async () => {
        const expected = await run(scripts[index]!)
        const output = await transformProtected(scripts[index]!, profile, seed, () => {})
        assert.deepEqual(await run(output), expected)
      })
    }
  }
}
