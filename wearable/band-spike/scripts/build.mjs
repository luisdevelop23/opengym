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
  if (!existsSync(join(signing, f))) throw new Error(`Falta signing/${f}. Ejecuta: node scripts/make-keys.mjs`)
  for (const kind of ['debug', 'release']) {
    mkdirSync(join(root, 'sign', kind), { recursive: true })
    copyFileSync(join(signing, f), join(root, 'sign', kind, f))
  }
}
rmSync(join(root, 'dist'), { recursive: true, force: true })
const pkg = JSON.parse(readFileSync(join(root, 'node_modules/aiot-toolkit/package.json')))
const bin = typeof pkg.bin === 'string' ? pkg.bin : pkg.bin.aiot
execFileSync(process.execPath, [join(root, 'node_modules/aiot-toolkit', bin), 'build'], { cwd: root, stdio: 'inherit' })

// The toolkit leaves a working copy behind, signing key included.
rmSync(join(root, '..', '.temp_band-spike'), { recursive: true, force: true })

const rpks = existsSync(join(root, 'dist')) ? readdirSync(join(root, 'dist')).filter(f => f.endsWith('.rpk')) : []
if (rpks.length !== 1) throw new Error('Se esperaba un único .rpk en dist/, hay ' + rpks.length)
const rpk = readFileSync(join(root, 'dist', rpks[0]))
const cert = new X509Certificate(readFileSync(join(signing, 'certificate.pem')))
if (!rpk.includes(cert.raw)) throw new Error('El .rpk no lleva nuestro certificado')
const assets = join(root, '..', 'phone-spike/app/src/main/assets')
mkdirSync(assets, { recursive: true })
copyFileSync(join(root, 'dist', rpks[0]), join(assets, 'band.rpk'))
console.log(`OK ${rpks[0]} (${rpk.length} bytes), certificado SHA-256 ${cert.fingerprint256}`)
