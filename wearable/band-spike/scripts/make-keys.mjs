// Creates a signing key shared by a phone app and its mini app: `make-keys.mjs` for the test
// bench, `make-keys.mjs opengym` for openGym itself. Never overwrites one: a different key means
// uninstalling both apps, and with them the data on the phone.
import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const dir = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'signing')
const name = process.argv[2] || 'spike'
if (!/^[a-z]+$/.test(name)) throw new Error('Nombre no válido')
const own = name === 'spike' ? '' : name + '-'
const at = f => join(dir, f)
if (existsSync(at(name + '.p12'))) { console.log('Ya existe esa clave en signing/; no se toca.'); process.exit(0) }
const pass = randomBytes(24).toString('hex')
const openssl = (args) => execFileSync('openssl', args, { stdio: ['ignore', 'ignore', 'pipe'], env: { ...process.env, SPIKE_PASS: pass, MSYS_NO_PATHCONV: '1', MSYS2_ARG_CONV_EXCL: '*' } })
openssl(['req', '-x509', '-newkey', 'rsa:2048', '-sha256', '-nodes', '-days', '10950', '-subj', '/CN=openGym ' + (own ? 'local build' : 'band spike'), '-keyout', at(own + 'private.pem'), '-out', at(own + 'certificate.pem')])
openssl(['pkcs12', '-export', '-name', name, '-inkey', at(own + 'private.pem'), '-in', at(own + 'certificate.pem'), '-out', at(name + '.p12'), '-passout', 'env:SPIKE_PASS'])
writeFileSync(at(own + 'keystore.properties'), `password=${pass}\n`)
console.log('Clave creada en signing/. Guarda una copia en lugar seguro.')
