import test from 'node:test'
import assert from 'node:assert/strict'
import { transformProtected } from './engine-core'

const source = `
local x="--" 
local y="a long string with spaces"
if false then local z="untaken" end
return x,y
`

for (const profile of ['low', 'medium', 'max', 'hybrid'] as const) {
  test(`${profile} generated output contains no code comments`, async () => {
    const output = await transformProtected(source, profile, 42, () => {})
    assert.ok(!output.includes('--'))
    assert.ok(!output.includes('a source comment'))
  })
}
