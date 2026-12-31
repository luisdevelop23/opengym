// Draws every screen of the mini app in a web page, to look at the layout without a band:
//   npm run shared && node scripts/preview.mjs   →  build/preview.html
// It reads the real template, styles and texts, and fails if the page uses something undefined.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { fresh, fromView, tap } from '../src/common/state.js'
import { look } from '../src/common/view.js'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const ux = readFileSync(join(root, 'src/pages/index/index.ux'), 'utf8')
const part = tag => ux.slice(ux.indexOf('<' + tag + '>') + tag.length + 2, ux.lastIndexOf('</' + tag + '>'))
const icon = f => 'data:image/png;base64,' + readFileSync(join(root, 'src', f)).toString('base64')

/* ---------- template → HTML ---------- */
function tree(src) {
  const top = { kids: [] }, stack = [top]
  for (const m of src.matchAll(/<!--[\s\S]*?-->|<\/([\w-]+)>|<([\w-]+)((?:\s+[\w@-]+="[^"]*")*)\s*(\/?)>|([^<]+)/g)) {
    if (m[1]) { if (stack.pop().tag !== m[1]) throw new Error('Etiqueta mal cerrada: ' + m[1]) } else if (m[2]) {
      const n = { tag: m[2], at: Object.fromEntries([...m[3].matchAll(/([\w@-]+)="([^"]*)"/g)].map(a => [a[1], a[2]])), kids: [] }
      stack[stack.length - 1].kids.push(n)
      if (!m[4]) stack.push(n)
    } else if (m[5] && m[5].trim()) stack[stack.length - 1].kids.push(m[5].trim())
  }
  return top.kids
}
const calc = (expr, scope) => {
  const v = new Function(...Object.keys(scope), 'return (' + expr + ')')(...Object.values(scope))
  if (v === undefined) throw new Error('Sin definir en la pantalla ' + scope.v.screen + ': ' + expr)
  return v
}
const fill = (s, scope) => s.replace(/\{\{(.+?)\}\}/g, (_, e) => calc(e, scope))
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
let taps = null
const words = (n, scope) => (typeof n === 'string' ? fill(n, scope) : n.at.if && !calc(n.at.if.slice(2, -2), scope) ? '' : n.kids.map(k => words(k, scope)).join(' ').trim())
function html(n, scope) {
  if (typeof n === 'string') return esc(fill(n, scope))
  const { for: each, if: when, ...at } = n.at
  if (when && !calc(when.slice(2, -2), scope)) return ''
  if (each) return calc(each.slice(2, -2), scope).map(item => html({ ...n, at }, { ...scope, $item: item })).join('')
  if (at.onclick && taps) taps.push({ call: at.onclick, item: scope.$item, text: words(n, scope) })
  const cls = fill(at.class || '', scope), style = fill(at.style || '', scope)
  if (n.tag === 'image') return `<img class="${cls}" style="${style}" src="${icon(at.src)}">`
  if (n.tag === 'progress') return `<div class="${cls}" style="border-radius:50%;background:conic-gradient(#c2f75a ${fill(at.percent, scope)}%,#20282a 0);-webkit-mask:radial-gradient(closest-side,transparent 88%,#000 89%)"></div>`
  return `<${n.tag === 'text' ? 'p' : 'div'} class="${n.tag} ${cls}" style="${style}">${n.kids.map(k => html(k, scope)).join('')}</${n.tag === 'text' ? 'p' : 'div'}>`
}
const css = part('style').replace(/lines: (\d);/g, 'display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:$1;overflow:hidden;')
  .replace(/(?<![-\w])(stroke-width|start-angle|total-angle|center-x|center-y|radius): [^;]+;/g, '')

/* ---------- the screens ---------- */
const T = 1_800_000_000_000
const ents = [['Barbell Bench Press', 4, 60, 10], ['Dumbbell Incline Bench Press', 3, 22.5, 10], ['Cable Triceps Pushdown (V-Bar Attachment)', 3, 27.5, 12], ['Plank', 2, 0, 0, '0:45']]
let k = 0
const view = { id: 'w', nm: 'Push', st: T - 1_500_000, pm: 0, pa: 0, cur: 0, rs: 90, u: 'kg', log: [], rest: null,
  ents: ents.map(([n, c, w, r, l]) => ({ k: ++k, id: n, n, s: Array.from({ length: c }, () => (l ? [++k, 0, 0, 0, l] : [++k, w, r, 0])) })) }
const make = (lang, fn) => { const s = Object.assign(fresh('x'), { lang, A: fromView(JSON.parse(JSON.stringify(view))) }); fn && fn(s); return s }
const log = (s, n) => { for (let i = 0; i < n; i++) { const e = s.A.entries.find(x => x.sets.some(y => !y.done)); tap(s, 'log', { k: e.sets.find(y => !y.done).k }, T - 20_000) } }
const draft = { k: 2, name: 'Barbell Bench Press', r: 10, w: 62.5, rest: 90 }
const shots = [
  ['wait', s => { s.A = null }], ['exercise'], ['exercise', s => { log(s, 4); s.A.rest = null; s.q = [] }], ['exercise', s => { s.A.cur = 2 }], ['exercise', s => { s.A.cur = 3 }],
  ['rest', s => log(s, 1)], ['routine', s => { log(s, 4); s.A.entries[2].later = true }], ['edit'], ['options', s => log(s, 1)],
  ['confirm', s => log(s, 3)], ['paused', s => tap(s, 'pause', {}, T - 5000)], ['ready', s => log(s, 12)], ['summary', s => { log(s, 12); tap(s, 'finish', {}, T) }],
  ['summary', s => { s.A = null; s.end = { id: 'w', nm: 'Push', sets: 12, of: 12, ms: 2_754_000, vol: 6210, u: 'kg' } }]
]
// One screen, and what can be tapped on it. Used by the tests.
export function paint(scope) {
  taps = []
  const out = html(tree(part('template'))[0], scope)
  const clicks = taps
  taps = null
  return { html: out, clicks }
}
function render() {
  const page = tree(part('template'))
  return ['es', 'en'].map(lang => '<div class="lang">' + shots.map(([screen, fn]) => {
    const st = make(lang, fn)
    return '<div class="shell">' + html(page[0], { v: look(st, screen, draft, T), clock: '18:42', note: '', oops: '' }) + '</div>'
  }).join('') + '</div>').join('')
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  mkdirSync(join(root, 'build'), { recursive: true })
  writeFileSync(join(root, 'build/preview.html'), `<!DOCTYPE html><meta charset="utf-8"><title>openGym Band</title><style>
body{background:#4a5055;margin:16px;font-family:Roboto,"Segoe UI",sans-serif}.lang{display:flex;flex-wrap:wrap;gap:14px;margin-bottom:24px}
.shell{border-radius:106px;overflow:hidden;width:212px;height:520px}.shell *{box-sizing:border-box;margin:0;flex-shrink:0}
.shell p{line-height:1.2;flex-shrink:1}.shell div{display:flex}.shell .fill{flex-shrink:1}.shell .stack{position:relative}.shell .stack>*{position:absolute}.shell .list{overflow:hidden}
${css}</style>${render()}`)
  console.log('OK build/preview.html')
}
