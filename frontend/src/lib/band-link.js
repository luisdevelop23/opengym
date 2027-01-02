// Keeps the wristband in step with the running workout (Android app only). The Bluetooth part is
// native (android/…/band): it keeps the time and the connection, and asks here what to say. This
// side only runs when something happens, because a page in the background cannot keep time.
import { create } from 'zustand'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { MOBILE } from './mobile.js'
import { t, onLang } from './i18n.js'
import { bandView, revOf, helloMsg, snapMsg, parseBand, isNews, hearBand, pollMs } from './band.js'
import { stamp } from './session.js'
import { showFinished } from '../sheets.jsx'

// here: this build can talk to a band. ok/at: how the last exchange went and when.
export const useBand = create(() => ({ here: false, bundled: 0, key: false, job: null, percent: 0, ok: null, code: null, at: 0 }))

let Band = null
let running = false
let open = false        // still to open the mini app for this workout
let known = null        // { rev, S }: the workout as the band last confirmed it
let over = null         // { id, at }: the rest whose end the band has to be told
let endedAt = 0
let snaps = 0
let told = null         // the problem already mentioned during this workout
let soonTm = null

const state = () => useStore.getState().S
const rev = (S, now) => revOf(bandView(S, now))
const inStep = now => !!known && rev(known.S, now) === rev(state(), now)

export async function initBand() {
  if (!MOBILE || Band) return
  const { Capacitor, registerPlugin } = await import('@capacitor/core')
  if (Capacitor.getPlatform() !== 'android') return
  Band = registerPlugin('Band')
  await refreshBand()
  if (!useBand.getState().here) return
  Band.addListener('message', heard)
  Band.addListener('link', linked)
  Band.addListener('progress', p => useBand.setState({ percent: p.percent }))
  useStore.subscribe(follow)
  onLang(() => { if (running) plan(true) })
  document.addEventListener('visibilitychange', () => { if (running) plan(); else follow() })
  follow()
}
export async function refreshBand() {
  try {
    const st = await Band.status()
    useBand.setState({ here: st.bundled > 0, bundled: st.bundled, key: st.key })
    return st
  } catch (e) { return null }
}

/* ---------- during a workout ---------- */
function follow() {
  const S = state()
  if (!useStore.getState().ready) return
  const on = !!(S.band && S.band.on)
  // A workout begun before openGym knew about bands has no keys, and taps refer to those.
  if (on && S.active && S.active.entries.some(e => !e.k || e.sets.some(x => !x.k))) {
    useStore.getState().update(d => { stamp(d.active) })   // comes back here
    return
  }
  if (!running) { if (on && S.active && !useBand.getState().job) begin(); return }
  if (!on) { stop(); return }
  if (S.active) endedAt = 0
  else if (!endedAt) endedAt = Date.now()
  plan()
  // Several edits in a row go as one.
  if (!soonTm && !inStep(Date.now())) soonTm = setTimeout(() => { soonTm = null; if (running && !inStep(Date.now())) plan(true) }, 1200)
}
function begin() {
  running = open = true
  known = over = told = null
  endedAt = snaps = 0
  Band.begin({ title: t('Workout on your wrist'), text: t('Keeps the band connected while you train') })
    .catch(e => { running = false; useBand.setState({ ok: false, code: e.code || 'busy' }) })
  plan(true)
}
function stop() {
  running = false
  clearTimeout(soonTm); soonTm = null
  Band.end().catch(() => {})
}

// The notice belongs to a rest that ran its course, not to one that was skipped or stretched.
function trackRest(A, now) {
  const r = A && A.rest
  if (r && r.left == null) over = { id: r.id, at: r.endsAt }
  else if (over && (r || !A || now < over.at - 1000 || now > over.at + 30000)) over = null
}
function plan(soon = false) {
  const S = state(), now = Date.now()
  trackRest(S.active, now)
  Band.plan({
    hello: JSON.stringify(helloMsg(S, now)),
    every: pollMs(S, document.visibilityState === 'visible'),
    ...(over ? { over: over.id, overAt: over.at } : {}),
    soon, open
  }).catch(() => {})
  open = false
}

function heard({ id, text }) {
  const answer = (msg, done) => Band.reply({ id, done, ...(msg ? { text: JSON.stringify(msg) } : {}) }).catch(() => {})
  const m = parseBand(text)
  if (!m) return answer(null, true)
  const now = Date.now()
  let finished = null
  if (isNews(state(), m)) useStore.getState().update(s => { finished = hearBand(s, m, now).finished })
  const S = state(), cur = rev(S, now)
  if (m.rev === cur) known = { rev: cur, S }
  const same = known && m.rev === known.rev && rev(known.S, now) === cur
  if (same && !m.ev.length) {
    answer(null, true)
    if (!S.active) stop()
  } else answer(snapMsg(S, now), ++snaps > 6)
  if (finished) showFinished(finished)
}

function linked({ ok, code }) {
  snaps = 0
  useBand.setState(ok ? { ok, code: null, at: Date.now() } : { ok, code })
  if (!running) return
  // The band is out of reach: it keeps what it has and gets the rest next time.
  if (!state().active && Date.now() - endedAt > 60000) { stop(); return }
  if (!ok && bandProblem(code) && told !== code) { told = code; useUI.getState().toast(bandProblem(code)) }
}

// What went wrong, where there is something to do about it. A missed connection is not that:
// it is retried, and the band goes on by itself meanwhile.
export function bandProblem(code) {
  switch (code) {
    case 'bluetooth': return t('Turn on Bluetooth to use the band')
    case 'permission': return t('openGym needs permission to use nearby devices')
    case 'unpaired': return t('No Mi Band is paired with this phone')
    case 'nokey': case 'unreadable': return t('That file has no band key. Export a new log from Mi Fitness.')
    case 'key': return t('The key does not match your band. Export a new log from Mi Fitness.')
    case 'missing': return t('openGym is not on the band. Install it in Settings.')
    default: return null
  }
}

/* ---------- setting it up ---------- */
// Runs one step at a time; `job` is what the screen shows meanwhile.
async function job(name, fn) {
  if (useBand.getState().job) return
  useBand.setState({ job: name, percent: 0 })
  try { await fn() } catch (e) {
    // Useless for this band: the next try asks for a new log instead of failing the same way.
    if (e.code === 'key') await Band.forget().catch(() => {})
    if (e.code !== 'cancelled') useUI.getState().toast(bandProblem(e.code) || t('Could not reach the band. Keep it close and try again.'))
  } finally {
    useBand.setState({ job: null })
    refreshBand()
    if (Band) follow()   // whatever came of it, a workout under way goes on
  }
}
const stopIf = (bad, code) => { if (bad) throw Object.assign(new Error(code), { code }) }

export const connectBand = () => job('key', async () => {
  stopIf(!(await Band.allow()).ok, 'permission')
  const st = await refreshBand()
  stopIf(!st || !st.bluetooth, 'bluetooth')
  stopIf(!st.paired, 'unpaired')
  if (!st.key) await Band.importLog()
  await install()
})
export const installBand = () => job('install', install)
async function install() {
  useBand.setState({ job: 'install' })
  if (running) stop()
  const { version } = await Band.install()
  useStore.getState().update(s => { s.band = { ...s.band, on: true, v: version } })
  useUI.getState().toast(t('openGym is on your band'))
}
export const forgetBand = () => job('forget', async () => {
  if (running) stop()
  await Band.forget()
  useStore.getState().update(s => { s.band = null })
})
export const setBandOn = on => useStore.getState().update(s => { s.band = { ...s.band, on } })
