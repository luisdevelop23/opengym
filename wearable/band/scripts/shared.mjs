// The rules of a workout are openGym's own file, copied in: the phone and the wrist run the same.
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const src = readFileSync(join(root, '../../frontend/src/lib/session.js'), 'utf8')
if (/^import /m.test(src)) throw new Error('lib/session.js ya no puede correr en la banda: tiene imports')
writeFileSync(join(root, 'src/common/session.js'), '// Copia de frontend/src/lib/session.js (npm run shared). No editar aquí.\n' + src)
