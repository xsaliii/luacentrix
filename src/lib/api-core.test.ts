import test from 'node:test'
import assert from 'node:assert/strict'
import { DENIED_SOURCE, buildLoader, escapeLuaString, parsePlaceIds, sha1hex, signData } from './api-core'

test('place IDs parse from comma-separated values', () => {
  assert.deepEqual(parsePlaceIds('123456,7891011'), [123456, 7891011])
  assert.deepEqual(parsePlaceIds(' 123456 , ,7891011,'), [123456, 7891011])
  assert.deepEqual(parsePlaceIds(''), [])
  assert.deepEqual(parsePlaceIds('abc,123'), [])
  assert.deepEqual(parsePlaceIds('1,1,2'), [1, 2])
  assert.deepEqual(parsePlaceIds('-5'), [])
  assert.deepEqual(parsePlaceIds('1.5'), [])
  assert.deepEqual(parsePlaceIds('1,' + Array.from({ length: 29 }, (_, index) => index + 2).join(',')), Array.from({ length: 30 }, (_, index) => index + 1))
})

test('lua escaping handles quotes, backslashes, newlines, and bytes', () => {
  assert.equal(escapeLuaString('a"b\\c\nd'), 'a\\"b\\\\c\\nd')
  assert.equal(escapeLuaString('é'), '\\195\\169')
  assert.equal(escapeLuaString(''), '')
})

test('sha1 and signatures are deterministic', async () => {
  const hash = await sha1hex('abc')
  assert.equal(hash, 'a9993e364706816aba3e25717850c26c9cd0d89d')
  assert.equal(await sha1hex('abc'), hash)
  assert.equal(await signData('data', 'secret'), await signData('data', 'secret'))
  assert.equal((await signData('data', 'secret')).length, 64)
  assert.notEqual(await signData('data', 'secret'), await signData('data', 'other-secret'))
  assert.notEqual(await signData('data', 'secret'), await sha1hex('data|secret'))
})

test('loader kicks on place mismatch when place IDs are configured', () => {
  const loader = buildLoader({ base: 'https://api.example.com', scriptIds: ['abc'], placeIds: '123456,7891011' })
  assert.match(loader, /PLACE_IDS=\{123456,7891011\}/)
  assert.match(loader, /Kick\("Game not supported"\)/)
  assert.match(loader, /getgenv\(\)\["LuaCentrixKey"\]/)
  assert.match(loader, /api\/key\/verify/)
  assert.match(loader, /\/p\/"..id.."\?token=/)
  assert.match(loader, /access denied/)
})

test('loader runs anywhere when no place IDs are configured', () => {
  const loader = buildLoader({ base: 'https://api.example.com', scriptIds: ['abc'], placeIds: '' })
  assert.ok(!loader.includes('PLACE_IDS'))
  assert.ok(!loader.includes('Game not supported'))
})

test('loader kicks when a heartbeat re-check is denied', () => {
  const loader = buildLoader({ base: 'https://api.example.com', scriptIds: ['abc'], placeIds: '' })
  assert.match(loader, /api\/key\/heartbeat/)
  assert.match(loader, /LocalPlayer:Kick\("LuaCentrix: access denied"\)/)
})

test('loader fetches entitlements and remote config after verify', () => {
  const loader = buildLoader({ base: 'https://api.example.com', scriptIds: ['abc'], placeIds: '' })
  assert.match(loader, /api\/key\/config\?key=/)
  assert.match(loader, /LuaCentrixFeatures/)
  assert.match(loader, /LuaCentrixConfig/)
})

test('loader supports multiple merged scripts', () => {
  const loader = buildLoader({ base: 'https://api.example.com', scriptIds: ['a', 'b', 'c'], placeIds: '' })
  assert.match(loader, /IDS=\{"a","b","c"\}/)
  assert.match(loader, /ipairs\(IDS\)/)
})

test('loader escapes untrusted values', () => {
  const loader = buildLoader({ base: 'https://a.com/"x', scriptIds: ['a"b'], placeIds: '1' })
  assert.ok(!loader.includes('https://a.com/"x'))
  assert.match(loader, /https:\/\/a\.com\/\\"x/)
})

test('proof-of-work solver produces a nonce that verifies', async () => {
  const seed = 'challenge-seed-123'
  const difficulty = 3
  const prefix = '0'.repeat(difficulty)
  let nonce = ''
  for (let candidate = 0; candidate < 100000; candidate++) {
    if ((await sha1hex(`${seed}|${candidate}`)).startsWith(prefix)) { nonce = String(candidate); break }
  }
  assert.ok(nonce, 'a valid nonce should exist within 100000 attempts')
  assert.ok((await sha1hex(`${seed}|${nonce}`)).startsWith(prefix))
})
