import test from 'node:test'
import assert from 'node:assert/strict'
import { useStore, type Checkpoint } from './store'

test('mixed provider sequence persists the configured order without issuing keys', () => {
  useStore.getState().enterWorkspace()
  const state = useStore.getState()
  const project = state.projects.find(project => project.ownerId === state.currentUserId)!
  const before = state.keys.length
  const checkpoints: Checkpoint[] = [
    { label: 'Linkvertise first link', providers: ['Linkvertise'], adLinks: { Linkvertise: 'https://example.com/lv1' } },
    { label: 'LootLabs second locker', providers: ['LootLabs'], adLinks: { LootLabs: 'https://example.com/lt2' } },
    { label: 'Multi third link', providers: ['Linkvertise', 'LootLabs'], adLinks: { Linkvertise: 'https://example.com/lv3', LootLabs: 'https://example.com/lt3' } },
    { label: 'Custom final link', providers: ['Custom'], adLinks: { Custom: 'https://example.com/c4' } },
  ]
  state.updateProject(project.id, { checkpoints, rewardHours: 12 })
  const configured = useStore.getState().projects.find(item => item.id === project.id)!
  assert.deepEqual(configured.checkpoints, checkpoints)
  assert.equal(configured.rewardHours, 12)
  assert.equal(useStore.getState().keys.length, before)
  assert.throws(() => state.updateProject(project.id, { checkpoints: [
    { label: 'One', providers: ['Linkvertise'], adLinks: { Linkvertise: 'https://example.com/same' } },
    { label: 'Two', providers: ['Linkvertise'], adLinks: { Linkvertise: 'https://example.com/same' } },
  ] }))
  assert.throws(() => state.updateProject(project.id, { checkpoints: [{ label: 'Invalid', providers: ['Custom'], adLinks: { Custom: 'javascript:alert(1)' } }] }))
  assert.deepEqual(configured.checkpoints.map((_, index) => `${index + 1}/${configured.checkpoints.length}`), ['1/4', '2/4', '3/4', '4/4'])
})
