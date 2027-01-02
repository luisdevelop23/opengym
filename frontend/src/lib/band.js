// What openGym and the wristband say to each other during a workout. Pure functions: how the
// messages travel is band-link.js, and what a tap means is session.js, which the band runs too.
//
// The phone holds the workout. The band shows the last snapshot it got plus its own taps, and
// keeps every tap until the phone has confirmed it, so either side can disappear at any moment:
//
//   phone → band  { k: 'hey',  b, ack, rev, now, over? }      are we in step? `over`: that rest ended
//   band → phone  { k: 'hi',   b, rev, now, ev: [tap…], more? }
//   phone → band  { k: 'snap', b, ack, rev, now, s, end?, l } the workout, or how it ended
//
// b    which band memory the taps come from; a reinstalled mini app starts a new one
// ack  every tap up to this number is in openGym
// rev  fingerprint of a snapshot; the band repeats the one it has
// now  the sender's clock, to translate times between the two
import { modeOf, setLabel, setsDone, workoutMs } from './history.js'
import { exOr } from './exercises.js'
import { nameFor } from './i18n.js'
import { applyTap, stamp } from './session.js'
import { finishActive, addLateSet } from './finish.js'

export const BAND_V = 1
const short = s => String(s || '').slice(0, 40)

// Only what the wrist needs. Sets are [key, weight, reps, done, label?]; a label means the set
// is not weight × reps, and the band can tick it off but not edit it.
export function bandView(S, now) {
  const A = S.active
  if (A) return {
    s: {
      id: A.id, nm: short(A.name), st: A.start, pm: A.pausedMs || 0, pa: A.pausedAt || 0,
      cur: A.cur, rs: A.restSec != null ? A.restSec : S.restSec, u: S.unit, log: A.log || [],
      rest: A.rest && (A.rest.left != null || A.rest.endsAt > now) ? A.rest : null,
      ents: A.entries.map(e => {
        const cfg = { ...(e.target || {}), id: e.id }
        const reps = modeOf(cfg) === 'reps'
        const o = { k: e.k, id: e.id, n: short(nameFor(exOr(e.id))), s: e.sets.map(s => reps
          ? [s.k, s.w || 0, s.r || 0, s.done ? 1 : 0]
          : [s.k, 0, 0, s.done ? 1 : 0, setLabel(e.id, s, cfg)]) }
        if (e.sg) o.sg = e.sg
        if (e.later) o.later = 1
        return o
      })
    }
  }
  const w = S.band && S.band.s && S.workouts[S.workouts.length - 1]
  if (!w || w.id !== S.band.s) return { s: null }
  return { s: null, end: { id: w.id, nm: short(w.name), ms: workoutMs(w), sets: setsDone(w), vol: Math.round(w.vol || 0), prs: (w.prs || []).length, u: S.unit } }
}

export function revOf(view) {
  const s = JSON.stringify(view)
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0
  return h.toString(36)
}
const ends = S => ({ b: (S.band && S.band.b) || '', ack: (S.band && S.band.q) || 0 })
export const helloMsg = (S, now) => ({ v: BAND_V, k: 'hey', ...ends(S), rev: revOf(bandView(S, now)) })
export function snapMsg(S, now) {
  const view = bandView(S, now)
  return { v: BAND_V, k: 'snap', ...ends(S), rev: revOf(view), now, l: S.lang || 'en', ...view }
}

export function parseBand(text) {
  try {
    const m = JSON.parse(text)
    return m && m.k === 'hi' && m.v === BAND_V && typeof m.b === 'string' && m.b && Array.isArray(m.ev) ? m : null
  } catch (e) { return null }
}
// Is there anything in it openGym has not seen?
export const isNews = (S, m) => !S.band || S.band.b !== m.b || (S.active && S.band.s !== S.active.id) || m.ev.some(e => e && e.q > (S.band.q || 0))

// Applies the band's taps to S (a draft) exactly once each. Returns { finished } when one of
// them ended the workout.
export function hearBand(S, m, now) {
  const B = S.band = { ...S.band }
  if (B.b !== m.b) { B.b = m.b; B.q = 0 }
  const skew = Number.isFinite(m.now) ? now - m.now : 0
  let finished = null
  m.ev.filter(e => e && Number.isInteger(e.q) && e.q > (B.q || 0)).sort((x, y) => x.q - y.q).forEach(e => {
    B.q = e.q
    const A = S.active
    const at = Math.min(now, Number.isFinite(e.at) ? e.at + skew : now)
    if (!A || e.s !== A.id) {
      // Done before the phone finished this workout, told only now.
      if (e.t === 'log') addLateSet(S, e.s, e)
      return
    }
    B.s = A.id
    const when = Math.max(A.start, at)
    if (e.t === 'finish') { finished = finishActive(S, when); return }
    // The exercise was taken out on the phone meanwhile. The set was done all the same.
    if (e.t === 'log' && e.x && !A.entries.some(x => x.k === e.e)) {
      A.entries.push({ k: e.e, id: e.x, sets: [], topW: null, target: null })
    }
    applyTap(A, e, when, { restSec: S.restSec })
    stamp(A)
  })
  if (S.active) B.s = S.active.id
  return { finished }
}

// How long to go without asking the band. A set logged on the wrist starts a rest there, and we
// have to hear of it before that rest is over: by then only the phone can make the band vibrate.
export function pollMs(S, visible) {
  const A = S.active
  if (!A) return 5000
  if (A.pausedAt) return 90000
  if (A.rest) return visible ? 20000 : 60000
  const rest = A.restSec != null ? A.restSec : S.restSec
  return visible ? 12000 : Math.min(40000, Math.max(10000, (rest || 0) * 500))
}
