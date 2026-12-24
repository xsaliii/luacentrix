import test from 'node:test'
import assert from 'node:assert/strict'
import { LuauState } from 'luau-web'
import { transformProtected } from './engine-core'

const source = `
local ws = game:GetService("Workspace")
local part = Instance.new("Part", Vector3.new(1.5, -2.25, 3.75))
local found = ws:FindFirstChild(part.Name)
return found ~= nil, part.Name, part.Position.X, part.Position.Y, part.Position.Z
`

function setup(state: LuauState): void {
  const workspace = {
    FindFirstChild: (name: string) => ({ Name: name }),
  }
  state.env.set('workspace', workspace, true)
  state.env.set('game', { GetService: (_name: string) => workspace }, true)
  state.env.set('Instance', {
    new: (kind: string, position: { X: number; Y: number; Z: number }) => ({
      Name: kind, Position: position, Parent: null,
    }),
  }, true)
  state.env.set('Vector3', { new: (x: number, y: number, z: number) => ({ X: x, Y: y, Z: z }) }, true)
}

async function run(code: string): Promise<unknown[]> {
  const state = await LuauState.createAsync()
  state.env.set('loadstring', (c: string) => state.loadstring(c, 'roblox-decoded', true), true)
  setup(state)
  try { return await state.loadstring(code, 'roblox-fixture', true)() } finally { state.destroy() }
}

for (const profile of ['low', 'medium', 'max'] as const) {
  test(`${profile} preserves Roblox executor globals`, async () => {
    const expected = await run(source)
    const output = await transformProtected(source, profile, 8080, () => {})
    assert.deepEqual(await run(output), expected)
  })
}
