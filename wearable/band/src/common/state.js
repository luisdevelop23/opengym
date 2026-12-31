// What the band knows and how it changes. Pure functions over one object that is saved whole
// after every change, so closing the app or running out of battery loses nothing. The messages
// are described in frontend/src/lib/band.js.
import { applyTap, restMs, activeMs, canUndo, findSet, nextSet, nextUnit } from './session.js'

const EVENTS_PER_MESSAGE = 10

// A: the workout as the phone last sent it plus our own taps. q: the taps it has not confirmed.
// skew: phone clock minus ours; every time inside A is the phone's.
export function fresh(boot) {
  return { v: 1, boot, seq: 0, q: [], rev: '', skew: 0, A: null, end: null, buzzed: null, lang: 'en', vib: true }
}
export function restore(text, boot) {
  try {
    const s = JSON.parse(text)
    if (s && s.v === 1 && s.boot && Array.isArray(s.q)) return Object.assign(fresh(s.boot), s)
  } catch (e) { /* first run, or a half-written file */ }
  return fresh(boot)
}
export const phoneNow = (st, now) => now + st.skew

/* ---------- snapshots ---------- */
export function fromView(s) {
  return {
    id: s.id, name: s.nm, start: s.st, pausedMs: s.pm || 0, pausedAt: s.pa || undefined, cur: s.cur || 0,
    restSec: s.rs, unit: s.u || 'kg', log: s.log || [], rest: s.rest || null,
    entries: s.ents.map(e => ({
      k: e.k, id: e.id, name: e.n, sg: e.sg, later: e.later ? true : undefined,
      sets: e.s.map(x => ({ k: x[0], w: x[1], r: x[2], done: !!x[3], label: x[4] }))
    }))
  }
}
const setsOf = A => A.entries.reduce((n, e) => n + e.sets.length, 0)
export const doneOf = A => A.entries.reduce((n, e) => n + e.sets.filter(s => s.done).length, 0)
export const totalOf = setsOf

function summary(A, at) {
  const vol = A.entries.reduce((n, e) => n + e.sets.reduce((m, s) => m + (s.done ? (s.w || 0) * (s.r || 0) : 0), 0), 0)
  return { id: A.id, nm: A.name, ms: activeMs(A, at), sets: doneOf(A), of: setsOf(A), vol: Math.round(vol), u: A.unit, wait: true }
}
function apply(st, ev, at) {
  if (ev.t !== 'finish') return applyTap(st.A, ev, at, { restSec: st.A.restSec })
  st.end = summary(st.A, at)
  st.A = null
  return true
}

/* ---------- taps ---------- */
// Mutates st. False when the tap means nothing any more, and then nothing is sent either.
export function tap(st, t, data, now) {
  if (!st.A) return false
  const ev = Object.assign({ q: st.seq + 1, s: st.A.id, at: now, t }, data)
  if (t === 'log') {
    const at = findSet(st.A, ev.k)
    if (!at) return false
    ev.e = at.entry.k
    ev.x = at.entry.id
    ev.w = at.set.w
    ev.r = at.set.r
    ev.rid = 'b' + ev.q
  }
  if (!apply(st, ev, phoneNow(st, now))) return false
  st.seq = ev.q
  st.q.push(ev)
  return true
}

/* ---------- messages ---------- */
export function hi(st, now) {
  return {
    v: 1, k: 'hi', b: st.boot, rev: st.rev, now,
    ev: st.q.slice(0, EVENTS_PER_MESSAGE), more: st.q.length > EVENTS_PER_MESSAGE ? 1 : 0
  }
}
export function parse(raw) {
  try {
    let m = raw && raw.data !== undefined ? raw.data : raw
    if (typeof m === 'string') m = JSON.parse(m)
    return m && m.v === 1 && (m.k === 'hey' || m.k === 'snap') ? m : null
  } catch (e) { return null }
}

// Mutates st. Returns { buzz } when the phone says the rest is over and the wearer does not know yet.
export function receive(st, m, now) {
  // Small differences are the time the message took: no reason to write to memory again.
  if (typeof m.now === 'number' && Math.abs(m.now - now - st.skew) > 500) st.skew = m.now - now
  if (m.b === st.boot) st.q = st.q.filter(e => e.q > m.ack)
  if (m.k === 'snap') {
    st.rev = m.rev
    st.lang = m.l || st.lang
    const mine = st.end
    st.A = m.s ? fromView(m.s) : null
    st.end = null
    if (m.end) st.end = Object.assign({ of: mine && mine.id === m.end.id ? mine.of : 0 }, m.end)
    // A summary already dismissed does not come back.
    if (st.end && st.seen === st.end.id) st.end = null
    for (const e of st.q) if (st.A && e.s === st.A.id) apply(st, e, e.at + st.skew)
    return { buzz: false }
  }
  return { buzz: !!m.over && ringFor(st, m, now) }
}
function ringFor(st, m, now) {
  if (st.buzzed === m.over || !st.A) return false
  const r = st.A.rest
  const ours = r && r.id === m.over
  // Not ours: skipped here, or a rest begun on the phone that we have not heard of.
  if (!ours && (m.rev === st.rev || st.q.length)) return false
  if (ours && restMs(st.A, phoneNow(st, now)) > 3000) return false   // stretched here meanwhile
  endRest(st, m.over)
  return true
}
function endRest(st, id) {
  st.buzzed = id
  if (st.A && st.A.rest && st.A.rest.id === id) st.A.rest = null
}

// Called while the screen is on. 'buzz' when the rest ends in front of the wearer, 'quiet' when it
// ended a while ago with the screen off, and null while there is nothing to do.
export function restTick(st, now) {
  const r = st.A && st.A.rest
  if (!r || r.left != null || r.endsAt > phoneNow(st, now)) return null
  const late = phoneNow(st, now) - r.endsAt
  const heard = st.buzzed === r.id
  endRest(st, r.id)
  return !heard && late < 5000 ? 'buzz' : 'quiet'
}

export function dismissEnd(st) {
  if (st.end) st.seen = st.end.id
  st.end = null
}
export const undoKey = A => {
  if (!A || !canUndo(A)) return null
  return A.log.filter(k => { const at = findSet(A, k); return at && at.set.done }).pop()
}
// The set to do now. The phone may have left you on an exercise that is finished: then the next one.
export function todo(A) {
  const at = nextSet(A)
  if (at || !A.entries.length) return at
  const unit = nextUnit(A, Math.min(A.cur, A.entries.length - 1))
  return unit && nextSet(Object.assign({}, A, { cur: unit[0] }))
}
