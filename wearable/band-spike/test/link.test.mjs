import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

// The band toolchain needs plain .js files; load the module's source as ESM.
const src = readFileSync(new URL('../src/common/link.js', import.meta.url), 'utf8')
const L = await import('data:text/javascript,' + encodeURIComponent(src))

test('taps are kept, in order and with unique ids, until acknowledged', () => {
  let s = L.fresh()
  s = L.tap(s, 1000); s = L.tap(s, 2000)
  assert.deepEqual(s.outbox.map(e => e.count), [1, 2])
  assert.notEqual(s.outbox[0].id, s.outbox[1].id)
  const first = s.outbox[0].id
  s = L.acked(s, first)
  assert.deepEqual(s.outbox.map(e => e.count), [2])
  assert.deepEqual(L.acked(s, first), s, 'a repeated ack changes nothing')
})

test('closing and reopening keeps the counter, the outbox and the rest', () => {
  const s = L.startRest(L.tap(L.fresh(), 1000), 30, 2000)
  const back = L.restore(JSON.stringify(s))
  assert.deepEqual(back, s)
  assert.notEqual(L.tap(back, 3000).outbox[1].id, back.outbox[0].id)
  assert.deepEqual(L.restore(''), L.fresh())
  assert.deepEqual(L.restore('{broken'), L.fresh())
})

test('rest is measured from its deadline and ends once', () => {
  let s = L.startRest(L.fresh(), 30, 10_000)
  assert.equal(L.restLeft(s, 10_000), 30)
  assert.equal(L.finishRest(s, 39_999), null)
  s = L.finishRest(s, 52_500)
  assert.equal(s.outbox[0].lateMs, 12_500)
  assert.equal(L.finishRest(s, 60_000), null)
  assert.equal(L.restLeft(s, 60_000), 0)
})

test('messages are read in every shape the bridge may use', () => {
  const m = { v: 1, k: 'ack', id: 'a-1' }
  for (const raw of [m, JSON.stringify(m), { data: m }, { data: JSON.stringify(m) }]) assert.deepEqual(L.parse(raw), m)
  for (const bad of [null, undefined, '', 'x', 5, {}, { v: 2, k: 'ack' }, { data: null }]) assert.equal(L.parse(bad), null)
})
