import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { ApiError } from './api'
import { ownerQueue } from './ownerQueue'

function clearQueue() {
  for (const item of ownerQueue.getSnapshot()) ownerQueue.dismiss(item.id)
}

describe('ownerQueue', () => {
  it('keeps a network failure pending and removes it after a successful retry', async () => {
    let offline = true
    ownerQueue.enqueue('Assign plan', async () => {
      if (offline) throw new ApiError('Network request failed', 'network')
      return true
    })
    await ownerQueue.flush()
    const pending = ownerQueue.getSnapshot()
    assert.equal(pending.length, 1)
    assert.equal(pending[0]!.status, 'pending')
    assert.equal(pending[0]!.attempts, 1)
    offline = false
    await ownerQueue.flush()
    assert.equal(ownerQueue.getSnapshot().length, 0)
    clearQueue()
  })

  it('marks a rejected action failed and keeps it until dismissed', async () => {
    ownerQueue.enqueue('Suspend store', async () => { throw new ApiError('Owner access required', 'http', 403) })
    await ownerQueue.flush()
    const failed = ownerQueue.getSnapshot()
    assert.equal(failed.length, 1)
    assert.equal(failed[0]!.status, 'failed')
    assert.equal(failed[0]!.error, 'Owner access required')
    ownerQueue.dismiss(failed[0]!.id)
    assert.equal(ownerQueue.getSnapshot().length, 0)
  })

  it('notifies subscribers on every state change', async () => {
    let calls = 0
    const unsubscribe = ownerQueue.subscribe(() => { calls += 1 })
    ownerQueue.enqueue('Maintenance mode', async () => true)
    await ownerQueue.flush()
    unsubscribe()
    assert.ok(calls >= 3)
    assert.equal(ownerQueue.getSnapshot().length, 0)
  })
})
