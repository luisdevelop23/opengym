// Builds the .rpk with the phone app's own certificate (Xiaomi refuses to connect the two
// otherwise), checks that the certificate really is inside, and hands it to the phone app.
import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { X509Certificate } from 'node:crypto'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const signing = join(root, '..', 'signing')
for (const f of ['private.pem', 'certificate.pem']) {
  if (!existsSync(join(signing, 'opengym-' + f))) throw new Error(`Falta signing/opengym-${f}. Ejecuta: node ../band-spike/scripts/make-keys.mjs opengym`)
  for (const kind of ['debug', 'release']) {
    mkdirSync(join(root, 'sign', kind), { recursive: true })
    copyFileSync(join(signing, 'opengym-' + f), join(root, 'sign', kind, f))
  }
}
rmSync(join(root, 'dist'), { recursive: true, force: true })
// 'release' leaves out blanks and comments: the band has to load the page whole into its little memory.
const pkg = JSON.parse(readFileSync(join(root, 'node_modules/aiot-toolkit/package.json')))
const bin = typeof pkg.bin === 'string' ? pkg.bin : pkg.bin.aiot
execFileSync(process.execPath, [join(root, 'node_modules/aiot-toolkit', bin), 'release'], { cwd: root, stdio: 'inherit' })

// The toolkit leaves a working copy behind, signing key included.
rmSync(join(root, '..', '.temp_band'), { recursive: true, force: true })
rmSync(join(root, 'sign'), { recursive: true, force: true })

const rpks = existsSync(join(root, 'dist')) ? readdirSync(join(root, 'dist')).filter(f => f.endsWith('.rpk')) : []
if (rpks.length !== 1) throw new Error('Se esperaba un único .rpk en dist/, hay ' + rpks.length)
const rpk = readFileSync(join(root, 'dist', rpks[0]))
const cert = new X509Certificate(readFileSync(join(signing, 'opengym-certificate.pem')))
if (!rpk.includes(cert.raw)) throw new Error('El .rpk no lleva nuestro certificado')
// The compiled page has to run, not only the source: one that breaks shows up as a black screen.
execFileSync(process.execPath, ['--test', '--test-force-exit', 'test/page.test.mjs'], { cwd: root, stdio: 'inherit', env: { ...process.env, BUILT: '1' } })
const assets = join(root, '..', '../frontend/android/app/src/main/assets')
mkdirSync(assets, { recursive: true })
copyFileSync(join(root, 'dist', rpks[0]), join(assets, 'band.rpk'))
console.log(`OK ${rpks[0]} (${rpk.length} bytes), certificado SHA-256 ${cert.fingerprint256}`)
