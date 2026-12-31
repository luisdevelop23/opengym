// Pure state of the spike: a counter, an outbox that survives closing the app, and a rest
// deadline. No Vela imports, so it runs under node --test.

export const VERSION = 1

export const fresh = () => ({ count: 0, seq: 0, boot: '', outbox: [], restEndsAt: 0, restTotal: 0 })

// Storage hands back whatever was written last, or '' the first time.
export function restore(text) {
  try {
    const s = JSON.parse(text)
    if (s && Array.isArray(s.outbox)) return Object.assign(fresh(), s)
  } catch (e) { /* first launch or damaged value */ }
  return fresh()
}

// The phone deduplicates by id. `boot` separates one install's counter from the next one's.
export function enqueue(state, kind, data, now) {
  const s = Object.assign({}, state)
  if (!s.boot) s.boot = now.toString(36)
  s.seq += 1
  const event = Object.assign({ v: VERSION, k: kind, id: s.boot + '-' + s.seq, at: now }, data)
  s.outbox = s.outbox.concat([event])
  return s
}

export function tap(state, now) {
  const s = Object.assign({}, state, { count: state.count + 1 })
  return enqueue(s, 'tap', { count: s.count }, now)
}

export function acked(state, id) {
  return Object.assign({}, state, { outbox: state.outbox.filter(e => e.id !== id) })
}

export function startRest(state, seconds, now) {
  return Object.assign({}, state, { restEndsAt: now + seconds * 1000, restTotal: seconds })
}

export const restLeft = (state, now) =>
  state.restEndsAt ? Math.max(0, Math.ceil((state.restEndsAt - now) / 1000)) : 0

// Ends the rest exactly once and records how late the app noticed, which is the measurement
// that says whether timers keep running with the screen off.
export function finishRest(state, now) {
  if (!state.restEndsAt || now < state.restEndsAt) return null
  const late = now - state.restEndsAt
  return enqueue(Object.assign({}, state, { restEndsAt: 0, restTotal: 0 }), 'rest_done', { lateMs: late }, now)
}

// The bridge may deliver the payload as an object, as text, or wrapped in { data }.
export function parse(raw) {
  let m = raw
  for (let i = 0; i < 4; i++) {
    if (typeof m === 'string') {
      try { m = JSON.parse(m) } catch (e) { return null }
    } else if (m && typeof m === 'object' && !m.k && m.data !== undefined) m = m.data
    else break
  }
  return m && typeof m === 'object' && m.v === VERSION && typeof m.k === 'string' ? m : null
}
