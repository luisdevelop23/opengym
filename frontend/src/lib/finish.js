// Turning the running workout into a logged one. Pure, so that finishing from the wrist does
// exactly what the Finish button does.
import { bestWeightFor, workoutVolume } from './history.js'
import { is1RMRecord } from './onerm.js'
import { resume } from './session.js'

const topOf = e => Math.max(0, ...e.sets.filter(s => s.done).map(s => s.w || 0))
// The heaviest weight logged becomes where the next session starts.
function keepWeights(S, w) {
  w.entries.forEach(e => {
    const mx = Math.max(topOf(e), e.topW || 0)
    const cur = S.exWeights[e.id]
    if (mx > 0 && (!cur || mx > cur.w)) S.exWeights[e.id] = { w: mx, d: w.d }
  })
}

// Mutates S. Returns { w, prs, e1prs }, or null when nothing is running.
export function finishActive(S, now) {
  const A = S.active
  if (!A) return null
  resume(A, now)
  const prs = []
  const e1prs = []
  A.entries.forEach(e => {
    const mx = topOf(e)
    if (mx > 0 && mx > bestWeightFor(S, e.id)) prs.push(e.id)
    // A heavier estimate without a heavier top set is its own kind of progress —
    // same weight for more reps. Reported separately so it can't be read as a load PR.
    const rec = is1RMRecord(S, e.id, e)
    if (rec && !prs.includes(e.id)) e1prs.push({ id: e.id, ...rec })
  })
  const w = {
    id: A.id, d: A.d, start: A.start, end: now, routineId: A.routineId, name: A.name, bw: A.bw,
    // `target` (what the session prescribed) is kept alongside the sets: without it a
    // finished workout cannot say whether it hit its reps, and a timed session reads back
    // as "0 reps". It is what the progression engine works from.
    entries: A.entries
      .map(e => ({ id: e.id, sets: e.sets.map(({ k, ...s }) => s), topW: e.topW || null, target: e.target || null }))
      .filter(e => e.sets.some(s => s.done)),
    prs
  }
  if (A.pausedMs) w.pausedMs = A.pausedMs
  w.vol = workoutVolume(w)
  keepWeights(S, w)
  S.workouts.push(w)
  S.active = null
  return { w, prs, e1prs }
}

// A set done on the wrist that only arrives once the workout is already in the log.
export function addLateSet(S, workoutId, { x, w, r }) {
  const wo = S.workouts.find(o => o.id === workoutId)
  if (!wo || !x || !(r > 0)) return false
  const set = { w: w || 0, r, done: true }
  const entry = wo.entries.find(e => e.id === x)
  if (!entry) wo.entries.push({ id: x, sets: [set], topW: null, target: null })
  else {
    // It takes the place of the set that was left unchecked, when there is one.
    const j = entry.sets.findIndex(s => !s.done)
    if (j >= 0) entry.sets[j] = { ...entry.sets[j], ...set }; else entry.sets.push(set)
  }
  wo.vol = workoutVolume(wo)
  keepWeights(S, wo)
  return true
}
