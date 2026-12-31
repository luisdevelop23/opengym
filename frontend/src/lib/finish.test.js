import { describe, it, expect } from 'vitest'
import { finishActive, addLateSet } from './finish.js'
import { stamp, logSet, pause } from './session.js'
import { workoutMs } from './history.js'

const T0 = 1_800_000_000_000
const state = () => {
  const S = {
    unit: 'kg', exWeights: { '0025': { w: 60, d: '2026-12-01' } },
    workouts: [{ id: 'old', d: '2026-12-01', start: 1, end: 2, entries: [{ id: '0025', sets: [{ w: 60, r: 5, done: true }] }], prs: [] }],
    active: stamp({ id: 'a1', d: '2026-12-31', start: T0, routineId: 'r', name: 'Push', bw: 80, cur: 0, entries: [
      { id: '0025', target: { id: '0025', reps: 5 }, sets: [{ w: 62.5, r: 5, done: false }, { w: 62.5, r: 5, done: false }] },
      { id: '0047', target: { id: '0047', reps: 8 }, sets: [{ w: 20, r: 8, done: false }] }
    ] })
  }
  return S
}

describe('finishActive', () => {
  it('logs what was done, drops what was not started, and keeps the working weight', () => {
    const S = state()
    logSet(S.active, S.active.entries[0].sets[0].k, T0 + 60_000)
    const { w, prs } = finishActive(S, T0 + 600_000)
    expect(S.active).toBeNull()
    expect(S.workouts).toHaveLength(2)
    expect(prs).toEqual(['0025'])
    expect(w.entries).toHaveLength(1)
    expect(w.entries[0].sets).toEqual([{ w: 62.5, r: 5, done: true }, { w: 62.5, r: 5, done: false }])
    expect(w.vol).toBe(312.5)
    expect(S.exWeights['0025']).toEqual({ w: 62.5, d: '2026-12-31' })
    expect(finishActive(S, T0)).toBeNull()
  })
  it('does not count paused time, even when finished while paused', () => {
    const S = state()
    logSet(S.active, S.active.entries[0].sets[0].k, T0)
    pause(S.active, T0 + 300_000)
    const { w } = finishActive(S, T0 + 900_000)
    expect(w.end).toBe(T0 + 900_000)
    expect(workoutMs(w)).toBe(300_000)
    expect(workoutMs(S.workouts[0])).toBe(1)
  })
})

describe('addLateSet', () => {
  it('fills the unchecked set, then adds, and updates the volume', () => {
    const S = state()
    logSet(S.active, S.active.entries[0].sets[0].k, T0)
    finishActive(S, T0 + 1000)
    expect(addLateSet(S, 'a1', { x: '0025', w: 65, r: 4 })).toBe(true)
    expect(addLateSet(S, 'a1', { x: '0047', w: 20, r: 8 })).toBe(true)
    const w = S.workouts[1]
    expect(w.entries.map(e => e.sets.length)).toEqual([2, 1])
    expect(w.vol).toBe(312.5 + 260 + 160)
    expect(S.exWeights['0025'].w).toBe(65)
    expect(addLateSet(S, 'nope', { x: '0025', w: 1, r: 1 })).toBe(false)
  })
})
