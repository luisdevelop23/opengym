// Runs the real page (index.ux) with stand-ins for the band's system, tapping what is on screen.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { pathToFileURL, fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { paint } from '../scripts/preview.mjs'
import { LANGS } from '../src/common/strings.js'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const ux = readFileSync(join(root, 'src/pages/index/index.ux'), 'utf8')
let code = ux.slice(ux.indexOf('<script>') + 8, ux.indexOf('</script>'))
code = code.replace(/import (\w+) from '@system\.(\w+)'/g, 'const $1 = globalThis.__band.$2')
  .replace(/'\.\.\/\.\.\/common\//g, "'" + pathToFileURL(join(root, 'src/common')).href + '/')
mkdirSync(join(root, 'build'), { recursive: true })
writeFileSync(join(root, 'build/page.mjs'), code)

// BUILT=1 runs the compiled file, the one that goes to the band: what works here as source can
// still break there. scripts/build.mjs does it after every build.
const BUILT = !!process.env.BUILT
if (BUILT) writeFileSync(join(root, 'build/built.mjs'), readFileSync(join(root, 'build/pages/index/index.js')))
const value = x => (typeof x === 'function' ? x() : x)
globalThis.aiot = {
  __ce__: (tag, { __opts__: o }, kids = []) => ({ tag, o, kids }),
  __ci__: ({ __opts__: o }, kids) => ({ when: o.shown, kids }),
  __cf__: ({ __opts__: o }, kids) => ({ each: o.exp, kids })
}
async function load() {
  if (!BUILT) return { def: (await import(pathToFileURL(join(root, 'build/page.mjs')).href + '?' + ++opened)).default, paint }
  const entry = (await import(pathToFileURL(join(root, 'build/built.mjs')).href + '?' + ++opened)).default
  const out = {}, page = {}
  const need = globalThis.$app_require$ = name => globalThis.__band[name.split('system.')[1]]
  const system = { setTimeout, setInterval, clearTimeout, clearInterval, $app_require$: need, $translateStyle$: css => css }
  entry(system, system, system, out, null)
  out.entry(page)
  const draw = (n, clicks) => {
    if (Array.isArray(n)) return n.map(k => draw(k, clicks)).join(' ').trim()
    if (n.when) return value(n.when) ? draw(n.kids(), clicks) : ''
    if (n.each) return value(n.each).__list__.map((item, i) => draw(n.kids(i, item), clicks)).join(' ')
    for (const k of Object.keys(n.o)) if (k !== 'events' && k !== 'value') JSON.stringify(value(n.o[k]))
    const hit = n.o.events && n.o.events.click && { fire: n.o.events.click }
    if (hit) clicks.push(hit)
    const text = [n.o.value === undefined ? '' : String(value(n.o.value)), draw(n.kids, clicks)].join(' ').trim()
    if (hit) {
      const code = String(hit.fire), evt = code.match(/^(?:function\s*)?\(?(\w+)/)[1]
      const [, name, args] = code.match(new RegExp(`\\.(\\w+)\\(([\\s\\S]*?),?\\s*${evt}\\)`))
      Object.assign(hit, { text, call: name + (args ? '(' + args.replace(/"/g, "'").replace(/,\s*/g, ', ') + ')' : '') })
    }
    return text
  }
  return { def: page.default, paint: (scope, vm) => { const clicks = []; return { html: draw(page.default.template(vm), clicks), clicks } } }
}

// The page shows its own errors; here they have to fail the test.
const whole = page => { assert.equal(page.oops, ''); return true }

const T = 1_800_000_000_000
const view = {
  id: 'w1', nm: 'Push', st: T, pm: 0, pa: 0, cur: 0, rs: 90, u: 'kg', log: [], rest: null,
  ents: [{ k: 1, id: 'a', n: 'Bench Press', s: [[2, 60, 10, 0], [3, 60, 10, 0]] }, { k: 4, id: 'b', n: 'Squat', s: [[5, 80, 5, 0]] }]
}
let clock = T, opened = 0   // a fresh copy each time, like the band does
const realNow = Date.now
test.before(() => { Date.now = () => clock })
test.after(() => { Date.now = realNow })

async function open(file = {}) {
  const sent = [], buzz = [], conn = { send: m => sent.push(m.data) }
  let gone = false
  globalThis.__band = {
    interconnect: { instance: () => conn },
    storage: { get: o => (file.text ? o.success(file.text) : o.fail()), set: o => { file.text = o.value } },
    vibrator: { vibrate: o => buzz.push(o.mode) }, router: { back() {} }, app: { terminate: () => { gone = true } }
  }
  const { def, paint } = await load()
  const page = Object.assign(Object.create(def), JSON.parse(JSON.stringify(def.private)))
  page.onInit()
  const tap = what => {
    const { clicks } = whole(page) && paint({ v: page.v, clock: page.clock, note: page.note, oops: page.oops }, page)
    const hit = clicks.filter(c => c.text.includes(what) || c.call === what)
    assert.ok(hit.length, `No hay "${what}" en ${page.v.screen}: ${clicks.map(c => c.text || c.call)}`)
    if (hit[0].fire) { hit[0].fire({}); return }
    const m = hit[0].call.match(/^(\w+)(?:\((.*)\))?$/)
    page[m[1]](...(m[2] ? new Function('$item', 'return [' + m[2] + ']')(hit[0].item) : []))
  }
  const phone = m => conn.onmessage({ data: JSON.stringify({ v: 1, b: '', ack: 0, now: clock, ...m }) })
  return { page, sent, buzz, tap, phone, file, gone: () => gone, close: () => page.onDestroy() }
}

test('a workout from the first set to the summary, tapping the real buttons', async () => {
  const b = await open()
  assert.equal(b.page.v.screen, 'wait')
  b.phone({ k: 'snap', rev: 'r1', l: 'es', s: view })
  assert.equal(b.page.v.screen, 'exercise')
  assert.equal(b.sent.at(-1).rev, 'r1')
  b.tap('edit'); b.tap("change('w', 1)"); b.tap("change('r', -1)"); b.tap('Guardar')
  assert.equal(b.page.v.kg, '62.5')
  assert.equal(b.page.v.reps, '9')
  b.tap('Completar serie')
  assert.equal(b.page.v.screen, 'rest')
  assert.deepEqual(b.buzz, ['short'])
  assert.deepEqual(b.sent.at(-1).ev.map(e => e.t), ['edit', 'log'])
  clock += 10_000; b.page.tick()
  assert.equal(b.page.v.time, '1:20')
  b.tap('+15 s'); assert.equal(b.page.v.time, '1:35')
  b.tap('Pausar'); clock += 60_000; b.page.tick(); assert.equal(b.page.v.time, '1:35')
  b.tap('Reanudar'); clock += 95_500; b.page.tick()
  assert.equal(b.page.v.screen, 'exercise')
  assert.equal(b.buzz.at(-1), 'long')
  b.tap('Equipo ocupado'); assert.equal(b.page.v.title, 'Squat')
  b.tap("go('routine')"); assert.equal(b.page.v.items[0].tag, 'Para después')
  b.tap('Bench Press'); assert.equal(b.page.v.title, 'Bench Press')
  b.tap("go('options')"); b.tap('Deshacer'); assert.equal(b.page.v.count, '0/3')
  b.tap("go('options')"); b.tap('Pausar entreno'); assert.equal(b.page.v.screen, 'paused')
  b.tap('Reanudar entreno')
  for (let i = 0; i < 20 && b.page.v.screen !== 'ready'; i++) { b.tap(b.page.v.screen === 'rest' ? 'Saltar' : 'Completar'); clock += 1000 }
  b.tap('Finalizar y guardar')
  assert.equal(b.page.v.screen, 'summary')
  assert.equal(b.page.v.sets, '3/3')
  assert.equal(b.page.v.state, 'Esperando al teléfono')
  const last = b.sent.at(-1)
  b.phone({ k: 'snap', b: last.b, ack: b.page.st.seq, rev: 'r2', s: null, end: { id: 'w1', nm: 'Push', ms: 60000, sets: 3, vol: 1000, prs: 1, u: 'kg' } })
  assert.equal(b.page.v.state, 'Guardado en openGym')
  b.tap('Listo')
  assert.ok(b.gone())
  assert.equal(b.page.v.screen, 'wait')
  b.close()
})

test('closing the app or losing power loses nothing', async () => {
  const b = await open()
  b.phone({ k: 'snap', rev: 'r1', l: 'en', s: view })
  b.tap('Complete set')
  const boot = b.sent.at(-1).b
  b.close()
  const again = await open(b.file)
  assert.equal(again.page.v.screen, 'rest')
  again.phone({ k: 'hey', rev: 'r1' })
  assert.equal(again.sent.at(-1).b, boot)
  assert.equal(again.sent.at(-1).ev.length, 1)
  again.close()
})

test('the back gesture closes a menu first, and vibration can be turned off', async () => {
  const b = await open()
  b.phone({ k: 'snap', rev: 'r1', l: 'es', s: view })
  b.tap("go('options')"); b.tap('Vibración'); assert.equal(b.page.v.vib, 'Vibración: no')
  b.page.onSwipe({ direction: 'right' })
  assert.equal(b.page.v.screen, 'exercise')
  const n = b.buzz.length
  b.tap('Completar serie'); assert.equal(b.buzz.length, n)
  b.page.onSwipe({ direction: 'right' }); assert.ok(b.gone())
  b.close()
})

// One module the band does not have, and the app no longer opens there. These have been seen working.
test('only parts of the system that work on the band are used', () => {
  const known = ['app', 'interconnect', 'router', 'storage', 'vibrator']
  const ux = readFileSync(join(root, 'src/pages/index/index.ux'), 'utf8')
  assert.deepEqual([...ux.matchAll(/'@system\.(\w+)'/g)].map(m => m[1]).sort(), known)
  const features = JSON.parse(readFileSync(join(root, 'src/manifest.json'), 'utf8')).features
  assert.deepEqual(features.map(f => f.name.replace('system.', '')).sort(), known)
})

test('there is a button to leave, and the workout is still there afterwards', async () => {
  const b = await open()
  b.tap('Exit the app'); assert.ok(b.gone())
  b.phone({ k: 'snap', rev: 'r1', l: 'es', s: view })
  b.close()
  for (const [go, back] of [[b2 => b2.tap("go('options')"), 'exercise'], [b2 => { b2.tap("go('options')"); b2.tap('Pausar entreno') }, 'paused']]) {
    const c = await open(b.file)
    go(c)
    assert.ok(!c.gone())
    c.tap('Salir de la app'); assert.ok(c.gone())
    c.close()
    const again = await open(b.file)
    assert.equal(again.page.v.screen, back)
    again.close()
  }
})

test('nonsense from the phone changes nothing', async () => {
  const b = await open()
  b.phone({ k: 'snap', rev: 'r1', l: 'es', s: view })
  const before = b.file.text
  for (const data of ['', '{', 'null', '{"v":9,"k":"snap"}', '{"v":1,"k":"boo"}']) b.page.receive({ data })
  assert.equal(b.file.text, before)
  b.close()
})

test('every text exists in every language', () => {
  for (const l of Object.keys(LANGS)) assert.deepEqual(Object.keys(LANGS[l]), Object.keys(LANGS.en))
})
