import { describe, it, expect, beforeEach } from 'vitest'
import { bandView, revOf, helloMsg, snapMsg, parseBand, isNews, hearBand, pollMs } from './band.js'
import { stamp, logSet } from './session.js'

const T = 1_800_000_000_000
const set = (w, r) => ({ w, r, done: false })
let S
const ev = (q, t, o = {}) => ({ q, s: 'w1', at: T + q * 1000, t, ...o })
const hi = (evs, o = {}) => ({ v: 1, k: 'hi', b: 'mem1', rev: '', now: T + 60_000, ev: evs, ...o })
const hear = (evs, o) => hearBand(S, hi(evs, o), T + 60_000)

beforeEach(() => {
  S = {
    unit: 'kg', restSec: 90, lang: 'es', workouts: [], exWeights: {}, bodyweight: [], band: { on: true },
    active: stamp({ id: 'w1', d: '2027-01-15', name: 'Push', start: T, cur: 0, entries: [
      { id: '0025', sets: [set(60, 10), set(60, 10)], target: { mode: 'reps' } },
      { id: '0043', sets: [set(80, 5)], target: { mode: 'reps' } },
      { id: '0001', sets: [{ sec: 45, w: 0, done: false }], target: { mode: 'time', sec: 45 } },
    ] }),
  }
})
const A = () => S.active
const key = (i, j) => A().entries[i].sets[j].k

describe('what the band is shown', () => {
  it('has names, sets and labels, and no more', () => {
    const { s } = bandView(S, T)
    expect(s.nm).toBe('Push')
    expect(s.ents[0].n.length).toBeGreaterThan(3)
    expect(s.ents[0].s[0]).toEqual([key(0, 0), 60, 10, 0])
    expect(s.ents[2].s[0][4]).toBe('0:45')
    expect(JSON.stringify(s)).not.toContain('target')
  })
  it('changes its fingerprint with the workout, not with the clock', () => {
    const a = revOf(bandView(S, T))
    expect(revOf(bandView(S, T + 99_000))).toBe(a)
    A().entries[0].sets[0].w = 62.5
    expect(revOf(bandView(S, T))).not.toBe(a)
    expect(helloMsg(S, T).rev).toBe(snapMsg(S, T).rev)
  })
  it('leaves out a rest that is over', () => {
    logSet(A(), key(0, 0), T, { restSec: 90 })
    expect(bandView(S, T + 1000).s.rest.total).toBe(90)
    expect(bandView(S, T + 91_000).s.rest).toBe(null)
  })
  it('stays small for a long workout', () => {
    for (let i = 0; i < 9; i++) A().entries.push({ id: '0025', sets: [1, 2, 3, 4, 5].map(() => set(100, 12)), target: { mode: 'reps' } })
    stamp(A())
    expect(JSON.stringify(snapMsg(S, T)).length).toBeLessThan(3500)
  })
})

describe('taps from the band', () => {
  it('logs a set with the weight and reps lifted, and rests from when it happened', () => {
    hear([ev(1, 'log', { k: key(0, 0), e: A().entries[0].k, w: 65, r: 8, rid: 'b1' })])
    expect(A().entries[0].sets[0]).toMatchObject({ w: 65, r: 8, done: true })
    expect(A().rest).toMatchObject({ id: 'b1', endsAt: T + 1000 + 90_000 })
    expect(S.band).toEqual({ on: true, b: 'mem1', q: 1, s: 'w1' })
  })
  it('applies each one once, however often it is sent', () => {
    const e = ev(1, 'log', { k: key(0, 0), e: A().entries[0].k, w: 65, r: 8 })
    hear([e])
    const again = hi([e, ev(2, 'undo', { k: key(0, 0) })])
    expect(isNews(S, again)).toBe(true)
    hearBand(S, again, T + 60_000)
    expect(A().entries[0].sets[0].done).toBe(false)
    expect(isNews(S, again)).toBe(false)
    hearBand(S, again, T + 60_000)
    expect(A().entries[0].sets[0].done).toBe(false)
    expect(S.band.q).toBe(2)
  })
  it('starts counting again after the mini app was reinstalled', () => {
    hear([ev(7, 'pause')])
    hear([ev(1, 'resume')], { b: 'mem2' })
    expect(A().pausedAt).toBeUndefined()
    expect(S.band).toMatchObject({ b: 'mem2', q: 1 })
  })
  it('translates the band clock', () => {
    hear([ev(1, 'pause')], { now: T + 50_000 })          // its clock is 10 s behind
    expect(A().pausedAt).toBe(T + 1000 + 10_000)
    hear([{ ...ev(2, 'resume'), at: T + 9_999_999 }])    // and never lands in the future
    expect(A().pausedMs).toBe(60_000 - 11_000)
  })
  it('keeps a set whose exercise was removed on the phone', () => {
    const e = A().entries[1], k = key(1, 0)
    A().entries.splice(1, 1)
    hear([ev(1, 'log', { k, e: e.k, x: '0043', w: 80, r: 5 })])
    const back = A().entries.find(x => x.id === '0043')
    expect(back.sets).toHaveLength(1)
    expect(back.sets[0]).toMatchObject({ w: 80, r: 5, done: true })
  })
  it('finishes the workout and tells the band how it went', () => {
    const { finished } = hear([ev(1, 'log', { k: key(0, 0), w: 60, r: 10 }), ev(2, 'finish')])
    expect(finished.w.id).toBe('w1')
    expect(S.active).toBe(null)
    expect(S.workouts).toHaveLength(1)
    expect(finished.w.end).toBe(T + 2000)
    const m = snapMsg(S, T)
    expect(m.s).toBe(null)
    expect(m.end).toMatchObject({ id: 'w1', sets: 1, vol: 600, ms: 2000 })
  })
  it('adds a set that arrives after the workout was finished on the phone', () => {
    hear([ev(1, 'log', { k: key(0, 0), w: 60, r: 10 }), ev(2, 'finish')])
    hear([ev(3, 'log', { k: 99, x: '0043', w: 80, r: 5 }), ev(4, 'pause')])
    expect(S.workouts[0].entries.map(e => e.id)).toEqual(['0025', '0043'])
    expect(S.workouts[0].vol).toBe(1000)
  })
  it('ignores taps of a workout that was discarded', () => {
    S.active = null
    hear([ev(1, 'log', { k: 5, x: '0043', w: 80, r: 5 }), ev(2, 'finish')])
    expect(S.workouts).toHaveLength(0)
    expect(S.band.q).toBe(2)
    expect(snapMsg(S, T)).toMatchObject({ s: null })
  })
  it('does not take nonsense', () => {
    for (const t of ['', '{', 'null', '{"k":"hi"}', '{"k":"hi","v":1,"b":"","ev":[]}', '{"k":"hi","v":2,"b":"x","ev":[]}']) expect(parseBand(t)).toBe(null)
    const before = JSON.stringify(A())
    hear([null, { q: 'x' }, ev(1, 'explode'), ev(2, 'log', { k: 'zz' }), ev(3, 'edit', { k: key(0, 0), w: -5, r: 1e9 })])
    expect(JSON.stringify(A())).toBe(before)
    expect(S.band.q).toBe(3)
  })
})

describe('how often to ask', () => {
  it('hears of a set before the rest it started is over', () => {
    for (const rest of [20, 30, 60, 90, 180]) { S.restSec = rest; expect(pollMs(S, false)).toBeLessThan(rest * 1000) }
  })
  it('asks less while resting or paused', () => {
    const lifting = pollMs(S, true)
    logSet(A(), key(0, 0), T, { restSec: 90 })
    expect(pollMs(S, true)).toBeGreaterThan(lifting)
    A().pausedAt = T
    expect(pollMs(S, false)).toBeGreaterThan(60_000)
  })
})
