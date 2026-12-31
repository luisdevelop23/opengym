import { describe, it, expect } from 'vitest'
import { stamp, findSet, nextUnit, nextSet, select, defer, beginRest, restMs, addRest, holdRest, releaseRest, restOver, pause, resume, activeMs, logSet, unlogSet, undo, canUndo, allDone, applyTap } from './session.js'

const T0 = 1_800_000_000_000
const at = sec => T0 + sec * 1000
// Bench 4 sets, incline 3, lateral raise 2 — the routine from the band prototype, shortened.
const workout = (plan = [4, 3, 2], sg = []) => stamp({
  id: 's1', start: T0, cur: 0,
  entries: plan.map((n, i) => ({ id: 'ex' + i, ...(sg[i] ? { sg: sg[i] } : {}), sets: Array.from({ length: n }, () => ({ w: 40, r: 10, done: false })) }))
})
const key = (A, i, j) => A.entries[i].sets[j].k
const doneOf = A => A.entries.map(e => e.sets.filter(s => s.done).length)
const REST = { restSec: 90 }
const finish = (A, i, now = T0) => A.entries[i].sets.forEach(s => logSet(A, s.k, now))

describe('keys', () => {
  it('are unique and survive removing and adding sets', () => {
    const A = workout()
    const before = key(A, 0, 3)
    A.entries[0].sets.shift()
    A.entries[0].sets.push({ w: 1, r: 1, done: false })
    stamp(A)
    expect(key(A, 0, 2)).toBe(before)
    const all = A.entries.flatMap(e => [e.k, ...e.sets.map(s => s.k)])
    expect(new Set(all).size).toBe(all.length)
  })
  it('stamping twice changes nothing', () => {
    const A = workout()
    const copy = JSON.stringify(A)
    expect(JSON.stringify(stamp(A))).toBe(copy)
  })
})

describe('leaving an exercise for later', () => {
  it('moves on, keeps the logged sets, and comes back to the next set', () => {
    const A = workout()
    logSet(A, key(A, 0, 0), T0, REST)
    expect(defer(A, 0)).toBe(true)
    expect(A.cur).toBe(1)
    expect(A.entries[0].later).toBe(true)
    expect(doneOf(A)).toEqual([1, 0, 0])
    select(A, 0)
    expect(A.entries[0].later).toBeUndefined()
    expect(nextSet(A).j).toBe(1)
  })
  it('keeps the rest running with the same deadline', () => {
    const A = workout()
    logSet(A, key(A, 0, 0), T0, REST)
    const { endsAt } = A.rest
    defer(A, 0)
    expect(A.rest.endsAt).toBe(endsAt)
  })
  it('a deferred exercise comes round last', () => {
    const A = workout()
    defer(A, 0)
    finish(A, 1)
    expect(nextUnit(A, 1)).toEqual([2])
    finish(A, 2)
    expect(nextUnit(A, 2)).toEqual([0])
  })
  it('does nothing when it is the only one left', () => {
    const A = workout([2, 1])
    finish(A, 1)
    const before = JSON.stringify(A)
    expect(defer(A, 0)).toBe(false)
    expect(JSON.stringify(A)).toBe(before)
  })
  it('with everything deferred it still offers one, without looping', () => {
    const A = workout([1, 1])
    defer(A, 0); defer(A, 1)
    expect(A.cur).toBe(0)
    expect(A.entries.map(e => !!e.later)).toEqual([false, true])
  })
  it('takes the whole superset', () => {
    const A = workout([2, 2, 2], ['a', 'a'])
    defer(A, 1)
    expect(A.cur).toBe(2)
    expect(A.entries.map(e => !!e.later)).toEqual([true, true, false])
  })
})

describe('logging', () => {
  it('rests between sets but not after the last one of an exercise', () => {
    const A = workout([2, 1])
    logSet(A, key(A, 0, 0), T0, REST)
    expect(restMs(A, at(30))).toBe(60_000)
    expect(logSet(A, key(A, 0, 1), at(100), REST)).toMatchObject({ exDone: true, unitDone: true, workoutDone: false })
    expect(A.rest).toBeNull()
    expect(A.cur).toBe(0)
  })
  it('on its own (the band) it moves on and rests on the way', () => {
    const A = workout([1, 1])
    logSet(A, key(A, 0, 0), T0, { ...REST, auto: true })
    expect(A.cur).toBe(1)
    expect(restMs(A, T0)).toBe(90_000)
    expect(logSet(A, key(A, 1, 0), at(100), { ...REST, auto: true }).workoutDone).toBe(true)
    expect(A.rest).toBeNull()
  })
  it('is finished only when every exercise is, not when the last one is', () => {
    const A = workout([1, 1])
    select(A, 1)
    expect(logSet(A, key(A, 1, 0), T0, REST).workoutDone).toBe(false)
    expect(allDone(A)).toBe(false)
  })
  it('the same set cannot be logged twice', () => {
    const A = workout()
    logSet(A, key(A, 0, 0), T0, REST)
    const before = JSON.stringify(A)
    expect(logSet(A, key(A, 0, 0), at(5), REST)).toBeNull()
    expect(JSON.stringify(A)).toBe(before)
  })
  it('alternates a superset and rests only after the round', () => {
    const A = workout([2, 2], ['a', 'a'])
    expect(nextSet(A)).toMatchObject({ i: 0, j: 0 })
    logSet(A, nextSet(A).set.k, T0, REST)
    expect(A.rest).toBeFalsy()
    expect(nextSet(A)).toMatchObject({ i: 1, j: 0 })
    logSet(A, nextSet(A).set.k, T0, REST)
    expect(restMs(A, T0)).toBe(90_000)
    expect(nextSet(A)).toMatchObject({ i: 0, j: 1 })
  })
})

describe('undo', () => {
  it('takes back the last set only, wherever it was, with its rest', () => {
    const A = workout()
    logSet(A, key(A, 0, 0), T0, REST)
    select(A, 1)
    logSet(A, key(A, 1, 0), at(100), REST)
    select(A, 2)
    expect(undo(A)).toBe(key(A, 1, 0))
    expect(doneOf(A)).toEqual([1, 0, 0])
    expect(A.cur).toBe(1)
    expect(A.rest).toBeNull()
    undo(A)
    expect(doneOf(A)).toEqual([0, 0, 0])
    expect(canUndo(A)).toBe(false)
    expect(undo(A)).toBeNull()
  })
  it('keeps a rest that another set started', () => {
    const A = workout()
    logSet(A, key(A, 0, 0), T0, REST)
    logSet(A, key(A, 0, 1), at(1), REST)
    unlogSet(A, key(A, 0, 0))
    expect(A.rest.src).toBe(key(A, 0, 1))
  })
  it('skips sets that were removed since', () => {
    const A = workout()
    logSet(A, key(A, 0, 0), T0, REST)
    logSet(A, key(A, 0, 3), at(1), REST)
    A.entries[0].sets.pop()
    expect(undo(A)).toBe(key(A, 0, 0))
  })
})

describe('rest', () => {
  it('+15 s, hold and release keep the exact remainder', () => {
    const A = workout()
    beginRest(A, 90, T0)
    addRest(A, 15, at(30))
    expect(restMs(A, at(30))).toBe(75_000)
    holdRest(A, at(40))
    addRest(A, 15, at(300))
    expect(restMs(A, at(400))).toBe(80_000)
    releaseRest(A, at(500))
    expect(restMs(A, at(510))).toBe(70_000)
    expect(restOver(A, at(579))).toBe(false)
    expect(restOver(A, at(580))).toBe(true)
  })
  it('taking off more than is left ends it; no rest configured starts none', () => {
    const A = workout()
    beginRest(A, 10, T0)
    addRest(A, -15, at(1))
    expect(A.rest).toBeNull()
    beginRest(A, 0, T0)
    expect(A.rest).toBeNull()
  })
})

describe('pausing the workout', () => {
  it('stops the clock and the rest, and both go on where they were', () => {
    const A = workout()
    logSet(A, key(A, 0, 0), at(60), REST)
    pause(A, at(90))
    expect(activeMs(A, at(5000))).toBe(90_000)
    expect(restMs(A, at(5000))).toBe(60_000)
    resume(A, at(5000))
    expect(activeMs(A, at(5010))).toBe(100_000)
    expect(restMs(A, at(5010))).toBe(50_000)
    expect(pause(A, at(5020)) && pause(A, at(5030))).toBe(false)
  })
  it('does not release a rest that was held by hand', () => {
    const A = workout()
    beginRest(A, 90, T0)
    holdRest(A, at(10)); pause(A, at(20)); resume(A, at(30))
    expect(A.rest.left).toBe(80_000)
  })
  it('logging a set ends the pause', () => {
    const A = workout()
    pause(A, at(10))
    logSet(A, key(A, 0, 0), at(70), REST)
    expect(A.pausedAt).toBeUndefined()
    expect(A.pausedMs).toBe(60_000)
  })
})

describe('taps from the band', () => {
  const tap = (A, ev, sec = 0) => applyTap(A, ev, at(sec), REST)
  it('logs with the values from the wrist, moves on, and uses the session rest', () => {
    const A = workout([1, 2])
    tap(A, { t: 'edit', k: key(A, 0, 0), rest: 45 })
    expect(tap(A, { t: 'log', k: key(A, 0, 0), e: A.entries[0].k, w: 42.5, r: 9, rid: 'b7' })).toBe(true)
    expect(A.entries[0].sets[0]).toMatchObject({ w: 42.5, r: 9, done: true })
    expect(A.rest).toMatchObject({ id: 'b7', total: 45 })
    expect(A.cur).toBe(1)
  })
  it('editing one set leaves the others alone', () => {
    const A = workout()
    tap(A, { t: 'edit', k: key(A, 0, 1), w: 50, r: 8 })
    expect(A.entries[0].sets.map(s => s.w)).toEqual([40, 50, 40, 40])
  })
  it('a set logged on both sides counts once and keeps the first values', () => {
    const A = workout()
    logSet(A, key(A, 0, 0), T0, REST)
    expect(tap(A, { t: 'log', k: key(A, 0, 0), e: A.entries[0].k, w: 99, r: 1 })).toBe(false)
    expect(doneOf(A)).toEqual([1, 0, 0])
    expect(A.entries[0].sets[0].w).toBe(40)
  })
  it('a set removed on the phone but done on the wrist still counts', () => {
    const A = workout()
    const k = key(A, 0, 3)
    A.entries[0].sets.pop()
    expect(tap(A, { t: 'log', k, e: A.entries[0].k, w: 40, r: 10 })).toBe(true)
    expect(findSet(A, k).set.done).toBe(true)
    expect(doneOf(A)).toEqual([1, 0, 0])
  })
  it('ignores nonsense without touching anything', () => {
    const A = workout()
    const before = JSON.stringify(A)
    for (const ev of [{ t: 'log', k: 999, e: 999 }, { t: 'nope' }, { t: 'sel', e: 999 }, { t: 'undo', k: 1 }, { t: 'radd', sec: 15 }, { t: 'rskip' }, { t: 'rgo' }, { t: 'resume' }])
      expect(tap(A, ev)).toBe(false)
    expect(JSON.stringify(A)).toBe(before)
    tap(A, { t: 'edit', k: key(A, 0, 0), w: -5, r: 'x' })
    expect(A.entries[0].sets[0]).toMatchObject({ w: 40, r: 10 })
  })
})
