// Copia de frontend/src/lib/session.js (npm run shared). No editar aquí.
// The rules of a running workout, as plain functions over the session object (S.active):
// what logging a set does, where you go next, resting, pausing, leaving an exercise for later
// and undoing. Every function mutates the draft it is given, like the producers in the store.
//
// No imports, on purpose: the wristband mini app (wearable/band) runs this very file, so the
// phone and the wrist cannot disagree about what a tap means.

// Group consecutive items sharing a superset id (sg) into "units" of indices.
// items may be routine exercises ({sg}) or active-workout entries ({sg}).
export function supersetUnits(items) {
  const units = []
  items.forEach((e, i) => {
    const prev = items[i - 1]
    if (i > 0 && e.sg && prev && prev.sg && e.sg === prev.sg) units[units.length - 1].push(i)
    else units.push([i])
  })
  return units
}
export function unitOf(units, idx) { return units.find(u => u.includes(idx)) || [idx] }

/* ---------- identity ---------- */
// Small numeric keys for entries and sets. An index stops meaning the same set as soon as one
// is added or removed on the phone while the band is out of reach; a key does not.
export function stamp(A) {
  const key = () => (A.nk = (A.nk || 0) + 1)
  A.entries.forEach(e => {
    if (!e.k) e.k = key()
    e.sets.forEach(s => { if (!s.k) s.k = key() })
  })
  return A
}
export function findSet(A, k) {
  for (let i = 0; i < A.entries.length; i++) {
    const j = A.entries[i].sets.findIndex(s => s.k === k)
    if (j >= 0) return { i, j, entry: A.entries[i], set: A.entries[i].sets[j] }
  }
  return null
}

/* ---------- where you are ---------- */
export const entryDone = e => e.sets.every(s => s.done)
export const allDone = A => A.entries.length > 0 && A.entries.every(entryDone)
const pending = (A, unit) => unit.some(i => !entryDone(A.entries[i]))
const later = (A, unit) => unit.some(i => A.entries[i].later)

// The unit to go to after the one holding entry `i`: the next unfinished one in order,
// wrapping around. Exercises left for later wait until nothing else is unfinished.
export function nextUnit(A, i) {
  const units = supersetUnits(A.entries)
  const at = units.findIndex(u => u.includes(i))
  const rest = units.slice(at + 1).concat(units.slice(0, Math.max(0, at))).filter(u => pending(A, u))
  return rest.find(u => !later(A, u)) || rest[0] || null
}

// The set to do now in the current unit. A superset alternates its members round by round.
export function nextSet(A) {
  if (!A.entries.length) return null
  const cur = Math.min(A.cur, A.entries.length - 1)
  let best = null
  unitOf(supersetUnits(A.entries), cur).forEach(i => {
    const j = A.entries[i].sets.findIndex(s => !s.done)
    if (j >= 0 && (!best || j < best.j)) best = { i, j, entry: A.entries[i], set: A.entries[i].sets[j] }
  })
  return best
}

// Going to an exercise is what takes it off the "later" list.
export function select(A, i) {
  if (!A.entries[i]) return false
  A.cur = i
  unitOf(supersetUnits(A.entries), i).forEach(x => { delete A.entries[x].later })
  return true
}

// The machine is taken: move on, keeping every set already logged. False when there is
// nowhere else to go.
export function defer(A, i) {
  const next = nextUnit(A, i)
  if (!next) return false
  const unit = unitOf(supersetUnits(A.entries), i)
  if (pending(A, unit)) unit.forEach(x => { A.entries[x].later = true })
  return select(A, next[0])
}

/* ---------- rest ---------- */
// { id, total (s), endsAt (ms), src (set key), left (ms, only while held), held }
// The deadline is the truth, never a counter: the clock keeps going while the app is asleep.
export function beginRest(A, sec, now, src, id) {
  A.rest = sec > 0 ? { id: id || 'p' + now, total: sec, endsAt: now + sec * 1000, src: src || null } : null
}
export const restMs = (A, now) =>
  !A || !A.rest ? 0 : Math.max(0, A.rest.left != null ? A.rest.left : A.rest.endsAt - now)

export function addRest(A, sec, now) {
  const r = A.rest
  if (!r) return
  // taking off more than is left means "I'm ready now" — same as skipping
  if (restMs(A, now) + sec * 1000 <= 0) { A.rest = null; return }
  r.total = Math.max(1, r.total + sec)
  if (r.left != null) r.left += sec * 1000
  else r.endsAt += sec * 1000
}
export function holdRest(A, now) {
  if (!A.rest || A.rest.left != null || restMs(A, now) <= 0) return false
  A.rest.left = restMs(A, now)
  return true
}
export function releaseRest(A, now) {
  if (!A.rest || A.rest.left == null) return false
  A.rest.endsAt = now + A.rest.left
  delete A.rest.left
  delete A.rest.held
  return true
}
export const restOver = (A, now) => !!(A && A.rest) && A.rest.left == null && A.rest.endsAt <= now

/* ---------- pausing the whole workout ---------- */
export function pause(A, now) {
  if (A.pausedAt) return false
  A.pausedAt = now
  // A rest you had already paused by hand stays paused when the workout goes on.
  if (holdRest(A, now)) A.rest.held = true
  return true
}
export function resume(A, now) {
  if (!A.pausedAt) return false
  A.pausedMs = (A.pausedMs || 0) + Math.max(0, now - A.pausedAt)
  delete A.pausedAt
  if (A.rest && A.rest.held) releaseRest(A, now)
  return true
}
export const activeMs = (A, now) => Math.max(0, (A.pausedAt || now) - A.start - (A.pausedMs || 0))

/* ---------- logging ---------- */
// opts.restSec  how long to rest between sets
// opts.auto     move on to the next exercise by itself and rest on the way. The phone asks for
//               your working weight at that point instead, so there it is off.
export function logSet(A, k, now, opts = {}) {
  const at = findSet(A, k)
  if (!at || at.set.done) return null
  resume(A, now)   // whoever is lifting is not on a break
  at.set.done = true
  A.log = (A.log || []).filter(x => x !== k).concat([k])
  const unit = unitOf(supersetUnits(A.entries), at.i)
  unit.forEach(x => { delete A.entries[x].later })
  const unitDone = !pending(A, unit)
  const out = { i: at.i, exDone: entryDone(at.entry), unitDone, workoutDone: allDone(A) }
  if (unitDone) {
    if (opts.auto && !out.workoutDone) {
      beginRest(A, opts.restSec, now, k, opts.restId)
      select(A, nextUnit(A, at.i)[0])
    } else A.rest = null
  } else if (at.i === unit[unit.length - 1]) beginRest(A, opts.restSec, now, k, opts.restId)
  return out
}
export function unlogSet(A, k) {
  const at = findSet(A, k)
  if (!at || !at.set.done) return false
  at.set.done = false
  A.log = (A.log || []).filter(x => x !== k)
  if (A.rest && A.rest.src === k) A.rest = null
  return true
}
export const canUndo = A => (A.log || []).some(k => { const at = findSet(A, k); return !!at && at.set.done })
// Takes back the last set logged, wherever it was, and returns to it.
export function undo(A) {
  const k = (A.log || []).filter(x => { const at = findSet(A, x); return at && at.set.done }).pop()
  if (!k) return null
  const { i } = findSet(A, k)
  unlogSet(A, k)
  select(A, i)
  return k
}

/* ---------- what the band sends ---------- */
const num = (v, max) => typeof v === 'number' && isFinite(v) && v >= 0 && v <= max
const REST_MAX = 3600

// One tap on the wrist: { t: type, … }. Returns false when it no longer makes sense — the set
// was already logged on the phone, the rest is over — and then nothing has changed.
// `now` is when the tap happened, on this device's clock.
export function applyTap(A, ev, now, opts = {}) {
  const restSec = A.restSec != null ? A.restSec : opts.restSec
  switch (ev.t) {
    case 'log': {
      let at = findSet(A, ev.k)
      if (!at) {
        // The set was removed on the phone while the band was out of reach. It was done, so it counts.
        const entry = A.entries.find(e => e.k === ev.e)
        if (!entry) return false
        const last = entry.sets[entry.sets.length - 1] || {}
        entry.sets.push(Object.assign({}, last, { k: ev.k, done: false }))
        at = findSet(A, ev.k)
      }
      if (at.set.done) return false
      if (num(ev.w, 2000)) at.set.w = ev.w
      if (num(ev.r, 1000)) at.set.r = ev.r
      return !!logSet(A, ev.k, now, { restSec, auto: true, restId: ev.rid })
    }
    case 'edit': {
      const at = findSet(A, ev.k)
      if (!at || at.set.done) return false
      if (num(ev.w, 2000)) at.set.w = ev.w
      if (num(ev.r, 1000)) at.set.r = ev.r
      if (num(ev.rest, REST_MAX)) A.restSec = ev.rest
      return true
    }
    case 'sel': case 'defer': {
      const i = A.entries.findIndex(e => e.k === ev.e)
      if (i < 0) return false
      return ev.t === 'sel' ? select(A, i) : defer(A, i)
    }
    case 'undo': {
      // Named, so that a late "undo" cannot take back a different set logged on the phone since.
      const at = findSet(A, ev.k)
      if (!at || !unlogSet(A, ev.k)) return false
      return select(A, at.i)
    }
    case 'pause': return pause(A, now)
    case 'resume': return resume(A, now)
    case 'rhold': return holdRest(A, now)
    case 'rgo': return releaseRest(A, now)
    case 'radd':
      if (!A.rest || !num(ev.sec, 600)) return false
      addRest(A, ev.sec, now)
      return true
    case 'rskip':
      if (!A.rest) return false
      A.rest = null
      return true
    default: return false
  }
}
