// The phone and the band, talking to each other over a connection that fails all the time.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { helloMsg, snapMsg, parseBand, isNews, hearBand, bandView, revOf } from './band.js'
import { stamp, logSet, undo, defer, select } from './session.js'
import { finishActive } from './finish.js'
import { fresh, tap, hi, parse, receive, todo, undoKey, restTick, restore } from '../../../wearable/band/src/common/state.js'

const T = 1_800_000_000_000
const wire = m => JSON.stringify(m)
const newPhone = () => ({
  unit: 'kg', restSec: 90, lang: 'es', workouts: [], exWeights: {}, bodyweight: [], band: { on: true },
  active: stamp({ id: 'w1', d: '2027-01-15', name: 'Push', start: T, cur: 0, entries: ['0025', '0043', '0085'].map(id => ({
    id, sets: [1, 2, 3].map(() => ({ w: 60, r: 10, done: false })), target: { mode: 'reps' } })) }),
})
// One visit of the phone, the way band-link.js does it. `lost(n)` says whether message n is lost,
// and a lost message ends the visit. Returns whether both ended in step.
function visit(S, st, now, lost = () => false, extra = {}, skew = 0) {
  let n = 0
  const toBand = m => { if (lost(n++)) return null; receive(st, parse({ data: wire(m) }), now - skew); return hi(st, now - skew) }
  let back = toBand({ ...helloMsg(S, now), now, ...extra })
  for (let i = 0; back && i < 8; i++) {
    if (lost(n++)) return false
    const m = parseBand(wire(back))
    if (isNews(S, m)) hearBand(S, m, now)
    if (m.rev === revOf(bandView(S, now)) && !m.ev.length) return true
    back = toBand(snapMsg(S, now))
  }
  return false
}
const logNext = (st, now) => tap(st, 'log', { k: todo(st.A).set.k }, now)
const doneIn = A => A.entries.flatMap(e => e.sets.filter(s => s.done).map(s => s.k)).sort()

describe('phone and band', () => {
  it('runs the same rules on both sides', () => {
    const read = p => readFileSync(new URL(p, import.meta.url), 'utf8').replace(/\r\n/g, '\n')
    const copy = read('../../../wearable/band/src/common/session.js')
    expect(copy.slice(copy.indexOf('\n') + 1)).toBe(read('./session.js'))   // npm run shared, in wearable/band
  })

  it('carries a whole workout done on the wrist', () => {
    const S = newPhone(), st = fresh('m1')
    let now = T
    expect(visit(S, st, now)).toBe(true)
    expect(st.A.entries[0].name).toBeTruthy()
    for (let i = 0; i < 9; i++) {
      now += 60_000
      expect(logNext(st, now)).toBe(true)
      expect(st.q).toHaveLength(1)
      expect(visit(S, st, now + 5000)).toBe(true)
      expect(st.q).toHaveLength(0)
      expect(doneIn(st.A)).toEqual(doneIn(S.active))
      expect(st.A.cur).toBe(S.active.cur)
    }
    tap(st, 'finish', {}, now + 9000)
    expect(st.end).toMatchObject({ sets: 9, of: 9, vol: 5400, wait: true })
    visit(S, st, now + 9500)
    expect(S.active).toBe(null)
    expect(S.workouts).toHaveLength(1)
    expect(S.workouts[0].vol).toBe(5400)
    expect(st.end).toMatchObject({ sets: 9, of: 9, vol: 5400 })
    expect(st.end.wait).toBeUndefined()
  })

  it('keeps a workout done entirely away from the phone', () => {
    const S = newPhone()
    let st = fresh('m1'), now = T
    visit(S, st, now)
    for (let i = 0; i < 9; i++) { logNext(st, now += 60_000); st = restore(JSON.stringify(st), 'other') }
    tap(st, 'finish', {}, now += 5000)
    expect(st.q).toHaveLength(10)
    visit(S, st, now + 3_600_000)
    expect(S.workouts[0].entries.flatMap(e => e.sets)).toHaveLength(9)
    expect(S.workouts[0].end).toBe(now)
    expect(st.q).toHaveLength(0)
  })

  it('agrees on the rest although the clocks differ', () => {
    const S = newPhone(), st = fresh('m1'), slow = 40_000
    visit(S, st, T, undefined, {}, slow)
    logNext(st, T + 10_000 - slow)
    visit(S, st, T + 12_000, undefined, {}, slow)
    expect(S.active.rest.endsAt).toBe(T + 100_000)
    expect(st.A.rest.endsAt).toBe(T + 100_000)
  })

  it('vibrates once for each rest, whoever notices first', () => {
    const S = newPhone(), st = fresh('m1')
    visit(S, st, T)
    logNext(st, T)
    visit(S, st, T + 1000)
    const id = S.active.rest.id
    const over = now => receive(st, parse(wire({ ...helloMsg(S, now), now, over: id })), now).buzz
    expect(over(T + 60_000)).toBe(false)      // far too early
    expect(over(T + 90_000)).toBe(true)
    expect(over(T + 91_000)).toBe(false)      // the same notice again
    logNext(st, T + 120_000)
    expect(restTick(st, T + 200_000)).toBe(null)
    expect(restTick(st, T + 210_500)).toBe('buzz')   // on screen: it needs nobody
    visit(S, st, T + 211_000)
    const again = 'b' + st.seq
    expect(receive(st, parse(wire({ ...helloMsg(S, T + 211_000), now: T + 211_000, over: again })), T + 211_000).buzz).toBe(false)
  })
  it('does not vibrate for a rest skipped on the wrist', () => {
    const S = newPhone(), st = fresh('m1')
    visit(S, st, T); logNext(st, T); visit(S, st, T + 1000)
    const id = S.active.rest.id
    tap(st, 'rskip', {}, T + 20_000)
    expect(receive(st, parse(wire({ ...helloMsg(S, T + 90_000), now: T + 90_000, over: id })), T + 90_000).buzz).toBe(false)
  })
  it('vibrates for a rest begun on the phone that the band had not heard of', () => {
    const S = newPhone(), st = fresh('m1')
    visit(S, st, T)
    logSet(S.active, S.active.entries[0].sets[0].k, T, { restSec: 30 })
    expect(receive(st, parse(wire({ ...helloMsg(S, T + 30_000), now: T + 30_000, over: S.active.rest.id })), T + 30_000).buzz).toBe(true)
  })

  it('returns to waiting when the workout is discarded, and forgets a dismissed summary', () => {
    const S = newPhone(), st = fresh('m1')
    visit(S, st, T)
    logNext(st, T + 1000)
    S.active = null
    visit(S, st, T + 2000)
    expect(st.A).toBe(null)
    expect(st.end).toBe(null)
    expect(st.q).toHaveLength(0)
  })

  // Hundreds of made-up workouts: both sides tapping, and a third of the messages lost.
  it('always ends in step, with no set lost or repeated', () => {
    let seed = 7
    const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff
    for (let run = 0; run < 300; run++) {
      const S = newPhone()
      let st = fresh('m' + run), now = T, onBand = 0, undone = 0
      visit(S, st, now)
      for (let i = 0; i < 40; i++) {
        now += 1000 + Math.floor(rnd() * 40_000)
        const r = rnd(), A = st.A
        if (r < 0.3 && A && todo(A)) { if (logNext(st, now)) onBand++ }
        else if (r < 0.36 && A && undoKey(A) != null) { if (tap(st, 'undo', { k: undoKey(A) }, now)) undone++ }
        else if (r < 0.42 && A && todo(A)) tap(st, 'defer', { e: todo(A).entry.k }, now)
        else if (r < 0.46 && A) tap(st, A.pausedAt ? 'resume' : 'pause', {}, now)
        else if (r < 0.5 && A && todo(A)) tap(st, 'edit', { k: todo(A).set.k, w: 70, r: 8, rest: 60 }, now)
        else if (r < 0.53) tap(st, 'radd', { sec: 15 }, now)
        else if (r < 0.58 && S.active) { const s = S.active.entries.flatMap(e => e.sets).find(x => !x.done); if (s) logSet(S.active, s.k, now, { restSec: 90 }) }
        else if (r < 0.6 && S.active) undo(S.active)
        else if (r < 0.62 && S.active) defer(S.active, S.active.cur)
        else if (r < 0.64 && S.active) select(S.active, Math.floor(rnd() * 3))
        else if (r < 0.65) st = restore(JSON.stringify(st), 'never')
        else visit(S, st, now, () => rnd() < 0.33)
      }
      for (let i = 0; i < 4 && !visit(S, st, now += 1000); i++);
      expect(st.q).toHaveLength(0)
      expect(doneIn(st.A)).toEqual(doneIn(S.active))
      expect(st.A.cur).toBe(S.active.cur)
      expect(st.A.entries.map(e => !!e.later)).toEqual(S.active.entries.map(e => !!e.later))
      const done = finishActive(S, now)
      expect(done.w.entries.every(e => e.sets.length === 3)).toBe(true)
    }
  })
})
