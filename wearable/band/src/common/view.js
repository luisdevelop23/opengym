// Everything the screen shows, as plain text and numbers, so that it can be checked without a band.
import { restMs, activeMs, allDone, entryDone } from './session.js'
import { doneOf, totalOf, phoneNow, undoKey, todo } from './state.js'
import { tr } from './strings.js'

export const clock = ms => {
  const s = Math.max(0, Math.ceil(ms / 1000)), m = Math.floor(s / 60)
  return m + ':' + ('0' + (s % 60)).slice(-2)
}
export const num = n => String(Math.round(n * 100) / 100)
const thousands = n => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ' ')
// Lighter plates move in halves of the usual jump; nobody edits by 2.5 from 7.
export const weightStep = (w, unit) => (unit === 'lb' ? 5 : w < 20 ? 1 : 2.5)
const size = name => (name.length > 34 ? 'title xs' : name.length > 20 ? 'title s' : 'title')

// Every field there is. The band only notices changes in fields it saw from the start, and a list
// must be a list even on the screens that have none.
export const BLANK = {
  screen: '', unsent: '', head: '', title: '', name: '', sub: '', size: 'title', line: '', set: '', count: '', percent: 0,
  bars: [], items: [], reps: '', kg: '', label: '', plain: false, repsL: '', kgL: '', restL: '', rest: '',
  go: '', defer: '', see: '', time: '', timeL: '', ring: 0, held: false, more: '', hold: '', nextL: '',
  save: '', cancel: '', pause: '', undo: '', canUndo: false, vib: '', end: '', back: '', keep: '',
  sets: '', setsL: '', volL: '', vol: '', state: '', sent: false, ok: '', leave: ''
}

// Which screen the workout itself asks for; menus and the routine are laid over it by the page.
export function home(st, now) {
  if (st.end) return 'summary'
  if (!st.A) return 'wait'
  if (st.A.pausedAt) return 'paused'
  if (allDone(st.A)) return 'ready'
  if (st.A.rest && restMs(st.A, phoneNow(st, now)) > 0) return 'rest'
  return 'exercise'
}

export const look = (st, screen, draft, now) => Object.assign({}, BLANK, fields(st, screen, draft, now))
function fields(st, screen, draft, now) {
  const L = (k, a, b) => tr(st.lang, k, a, b)
  const A = st.A
  const v = { screen, unsent: st.q.length ? L('unsent', st.q.length) : '', leave: L('leave') }
  if (screen === 'summary') {
    const e = st.end || {}
    v.head = L('summary')
    v.title = !e.of || e.sets >= e.of ? L('well') : L('ended')
    v.name = e.nm || ''
    v.sets = e.of ? e.sets + '/' + e.of : String(e.sets || 0)
    v.setsL = L('setsL')
    v.time = clock(Math.floor((e.ms || 0) / 1000) * 1000)
    v.timeL = L('time')
    v.volL = L('volume')
    v.vol = thousands(e.vol || 0) + ' ' + (e.u || 'kg')
    v.state = e.wait ? L('waiting') : L('saved')
    v.sent = !e.wait
    v.ok = L('ok')
    return v
  }
  if (!A) return Object.assign(v, { screen: 'wait', head: 'openGym', title: L('wait'), sub: L('waitHow') })

  const done = doneOf(A), total = totalOf(A)
  const at = todo(A)
  v.count = done + '/' + total
  v.percent = total ? Math.round(done / total * 100) : 0
  const next = at && {
    name: at.entry.name, reps: at.set.label ? '' : String(at.set.r), kg: at.set.label ? '' : num(at.set.w),
    label: at.set.label || '', nth: at.j + 1, of: at.entry.sets.length
  }
  if (screen === 'exercise' && next) {
    v.head = L('workout')
    v.line = L('exOf', at.i + 1, A.entries.length)
    v.title = next.name
    v.size = size(next.name)
    v.set = L('setOf', next.nth, next.of)
    v.bars = at.entry.sets.slice(0, 8).map((s, j) => ({ k: j, c: s.done ? '#C2F75A' : j === at.j ? '#6B943E' : '#303438' }))
    v.reps = next.reps; v.kg = next.kg; v.label = next.label; v.plain = !!next.label
    v.repsL = L('reps'); v.kgL = A.unit
    v.rest = A.restSec ? L('restFor', clock(A.restSec * 1000)) : ''
    v.go = L('complete'); v.defer = L('defer'); v.see = L('see')
  } else if (screen === 'rest') {
    const left = restMs(A, phoneNow(st, now)), r = A.rest || { total: 1 }
    v.time = clock(left)
    v.ring = Math.max(0, Math.min(100, Math.round(left / (r.total * 10))))
    v.held = r.left != null
    v.timeL = v.held ? L('held') : L('rest')
    v.more = L('more'); v.hold = v.held ? L('resume') : L('pause')
    v.nextL = L('next')
    v.title = next ? next.name : ''
    v.sub = next ? next.nth + '/' + next.of + ' · ' + (next.label || next.reps + ' × ' + next.kg + ' ' + A.unit) : ''
    v.go = L('skip'); v.see = L('see')
  } else if (screen === 'routine') {
    v.head = L('routine')
    v.items = A.entries.map((e, i) => {
      const d = e.sets.filter(s => s.done).length, full = entryDone(e)
      return {
        k: e.k, i, name: e.name, sets: L('sets', d, e.sets.length),
        tag: full ? L('done') : e.later ? L('later') : at && at.i === i ? L('now') : '',
        c: full ? '#C2F75A' : e.later ? '#FFC66D' : '#C2F75A', bg: at && at.i === i ? '#26351C' : '#181C1F', full
      }
    })
  } else if (screen === 'edit' && draft) {
    v.head = L('edit')
    v.title = draft.name
    v.repsL = L('repsL'); v.kgL = L('weight') + ' · ' + A.unit; v.restL = L('rest')
    v.reps = String(draft.r); v.kg = num(draft.w); v.rest = clock(draft.rest * 1000)
    v.save = L('save'); v.cancel = L('cancel')
  } else if (screen === 'options') {
    v.head = L('options')
    v.sub = clock(Math.floor(activeMs(A, phoneNow(st, now)) / 1000) * 1000)
    v.see = L('see'); v.pause = L('pauseAll'); v.defer = L('defer'); v.undo = L('undo'); v.canUndo = undoKey(A) != null
    v.vib = st.vib ? L('vibOn') : L('vibOff'); v.end = L('end'); v.back = L('back')
  } else if (screen === 'confirm') {
    v.head = L('finish'); v.title = L('sure')
    v.sub = done === total ? L('sureAll', total) : L('sureSub', done, total)
    v.keep = L('keep'); v.end = L('endSave')
  } else if (screen === 'paused') {
    v.head = A.name; v.title = L('paused'); v.time = clock(Math.floor(activeMs(A, phoneNow(st, now)) / 1000) * 1000)
    v.sub = L('sets', done, total); v.go = L('goOn'); v.end = L('end')
  } else if (screen === 'ready') {
    v.head = A.name; v.title = L('ready'); v.sub = L('sureAll', total); v.end = L('endSave'); v.see = L('see')
  }
  return v
}
