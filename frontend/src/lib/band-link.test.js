// The glue between the store and the Android service, with the service and the band faked.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { fresh, tap, hi, parse, receive, todo } from '../../../wearable/band/src/common/state.js'

vi.hoisted(() => {
  const mem = {}
  globalThis.localStorage = { getItem: k => mem[k] ?? null, setItem: (k, v) => { mem[k] = String(v) }, removeItem: k => { delete mem[k] } }
  globalThis.document = { addEventListener() {}, removeEventListener() {}, visibilityState: 'visible', documentElement: { dataset: {} } }
})
const plugin = vi.hoisted(() => ({ on: {}, plans: [], calls: [], replies: {} }))
const shown = vi.hoisted(() => [])
vi.mock('./mobile.js', () => ({ MOBILE: true, nativeLoad: async () => null, nativeSave: async () => {}, syncReminder: async () => {} }))
vi.mock('../sheets.jsx', () => ({ showFinished: d => shown.push(d) }))
vi.mock('./sound.js', () => ({ beep() {}, vibrate() {} }))
vi.mock('@capacitor/core', () => ({
  Capacitor: { getPlatform: () => 'android' },
  registerPlugin: () => ({
    status: async () => ({ bundled: 2, allowed: true, bluetooth: true, paired: true, key: plugin.key }),
    addListener: (n, fn) => { plugin.on[n] = fn },
    begin: async o => { plugin.calls.push('begin') },
    end: async () => { plugin.calls.push('end') },
    plan: async p => { plugin.plans.push(p) },
    reply: async r => { plugin.replies[r.id] = r },
    allow: async () => ({ ok: true }), forget: async () => { plugin.key = false; plugin.calls.push('forget') },
    importLog: async () => { plugin.key = true; plugin.calls.push('importLog') },
    install: async () => { plugin.calls.push('install'); if (plugin.fail) throw Object.assign(new Error('x'), { code: plugin.fail }); return { version: 2 } }
  })
}))

const { useStore } = await import('../store/useStore.js')
const { useUI } = await import('../store/useUI.js')
const { initBand, connectBand, useBand, setBandOn } = await import('./band-link.js')
const { stamp } = await import('./session.js')
const S = () => useStore.getState().S
const last = () => plugin.plans[plugin.plans.length - 1]
const begin = () => useStore.getState().update(s => {
  s.active = stamp({ id: 'w' + Date.now(), d: '2027-01-15', name: 'Push', start: Date.now(), cur: 0, entries: ['0025', '0043'].map(id => ({
    id, sets: [1, 2].map(() => ({ w: 60, r: 10, done: false })), target: { mode: 'reps' } })) })
})
let id = 0
// What BandService and BandTalk do in one exchange.
function exchange(st) {
  let m = { ...JSON.parse(last().hello), now: Date.now() }
  for (let i = 0; i < 10; i++) {
    receive(st, parse({ data: JSON.stringify(m) }), Date.now())
    plugin.on.message({ id: ++id, text: JSON.stringify(hi(st, Date.now())) })
    const r = plugin.replies[id]
    if (r.text) m = JSON.parse(r.text)
    if (r.done) { plugin.on.link({ ok: true }); return i + 1 }
  }
  throw new Error('It never ends')
}

vi.useFakeTimers({ now: 1_800_000_000_000 })
await useStore.getState().boot()
await initBand()

describe('setting up', () => {
  it('asks for the log once, installs, and turns itself on', async () => {
    plugin.fail = 'key'
    await connectBand()
    expect(plugin.calls).toEqual(['importLog', 'install', 'forget'])   // a key that is not this band's is dropped
    expect(S().band).toBe(null)
    expect(useUI.getState().toastMsg).toContain('key')
    plugin.fail = null; plugin.calls.length = 0
    await connectBand()
    expect(plugin.calls).toEqual(['importLog', 'install'])
    expect(S().band).toMatchObject({ on: true, v: 2 })
    expect(useBand.getState().job).toBe(null)
    expect(JSON.stringify(S())).not.toMatch(/key/i)
  })
})

describe('a workout', () => {
  beforeEach(() => { plugin.calls.length = 0; plugin.plans.length = 0; shown.length = 0 })
  afterEach(() => { useStore.getState().update(s => { s.active = null }); vi.advanceTimersByTime(120_000); plugin.on.link({ ok: false, code: 'busy' }) })

  it('opens the mini app at the start, follows it, and stops when it is over', () => {
    const st = fresh('m1')
    begin()
    expect(plugin.calls).toEqual(['begin'])
    expect(plugin.plans.some(p => p.open && p.soon)).toBe(true)
    exchange(st)
    expect(st.A.entries).toHaveLength(2)
    expect(exchange(st)).toBe(1)                         // in step: one question, one answer
    vi.advanceTimersByTime(5000)
    expect(plugin.plans.filter(p => p.open)).toHaveLength(1)

    for (let i = 0; i < 4; i++) {
      vi.advanceTimersByTime(100_000)
      tap(st, 'log', { k: todo(st.A).set.k }, Date.now())
      vi.advanceTimersByTime(3000)
      exchange(st)
      expect(S().active.entries.flatMap(e => e.sets).filter(s => s.done)).toHaveLength(i + 1)
      if (i < 3) expect(last()).toMatchObject({ over: S().active.rest.id, overAt: S().active.rest.endsAt })
    }
    tap(st, 'finish', {}, Date.now())
    exchange(st)
    expect(S().active).toBe(null)
    expect(shown).toHaveLength(1)
    expect(st.end).toMatchObject({ sets: 4 })
    expect(plugin.calls[plugin.calls.length - 1]).toBe('end')
  })

  it('tells the band soon about changes made on the phone, and still of a rest that just ended', () => {
    const st = fresh('m2')
    begin(); exchange(st); vi.advanceTimersByTime(3000)
    plugin.plans.length = 0
    useStore.getState().update(s => { s.active.entries[0].sets[0].w = 65 })
    expect(last().soon).toBe(false)
    vi.advanceTimersByTime(1300)
    expect(last().soon).toBe(true)
    exchange(st)
    expect(st.A.entries[0].sets[0].w).toBe(65)

    tap(st, 'log', { k: todo(st.A).set.k }, Date.now()); exchange(st)
    const { id: rest, endsAt } = S().active.rest
    vi.advanceTimersByTime(endsAt - Date.now() + 1000)   // the phone's own countdown clears it on time
    expect(S().active.rest).toBe(null)
    expect(last().over).toBe(rest)
    useStore.getState().update(s => { s.active.pausedAt = Date.now() })
    vi.advanceTimersByTime(31_000)
    useStore.getState().update(s => { delete s.active.pausedAt })
    expect(last().over).toBeUndefined()
  })

  it('takes over a workout begun with a version that knew nothing of bands', () => {
    const st = fresh('m3')
    useStore.getState().update(s => { s.active = { id: 'old', d: '2027-01-15', name: 'Push', start: Date.now(), cur: 0, entries: [{ id: '0025', sets: [{ w: 60, r: 10, done: true }, { w: 60, r: 10, done: false }] }] } })
    exchange(st)
    expect(tap(st, 'log', { k: todo(st.A).set.k }, Date.now())).toBe(true)
    exchange(st)
    expect(S().active.entries[0].sets.every(x => x.done)).toBe(true)
  })

  it('mentions a problem once, and lets go when switched off', () => {
    begin()
    useUI.getState().toast('')
    plugin.on.link({ ok: false, code: 'busy' })
    expect(useUI.getState().toastMsg).toBe('')
    plugin.on.link({ ok: false, code: 'bluetooth' })
    expect(useUI.getState().toastMsg).toContain('Bluetooth')
    useUI.getState().toast('')
    plugin.on.link({ ok: false, code: 'bluetooth' })
    expect(useUI.getState().toastMsg).toBe('')
    setBandOn(false)
    expect(plugin.calls).toEqual(['begin', 'end'])
    setBandOn(true)
  })
})
