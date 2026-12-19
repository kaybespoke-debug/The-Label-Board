/* =====================================================================
   A push alert that a browser can actually open.

   Encryption is the one place where "it ran without an error" proves
   nothing: a payload encrypted with the wrong label arrives, is dropped
   by the browser in silence, and the phone simply never buzzes. So the
   output of _shared/webpush.ts is decrypted here by http_ece, a separate
   implementation of RFC 8291, playing the part of the browser, and the
   VAPID token is verified with Node's own crypto, playing the part of the
   push service.

   usage: node supabase/tests/webpush_test.mjs
   ===================================================================== */
import { createECDH, createPublicKey, verify, randomBytes } from 'node:crypto'
import { createRequire } from 'node:module'
import {
  encryptPayload, vapidAuthorization, b64uEncode, b64uDecode, endpointAllowed, sendPush,
} from '../functions/_shared/webpush.ts'

const ece = createRequire(import.meta.url)('http_ece')

let pass = 0
const failures = []
function ok(name, cond, detail = '') {
  if (cond) { pass++; console.log('  PASS  ' + name) }
  else { failures.push(name); console.log('  FAIL  ' + name + (detail ? ' — ' + detail : '')) }
}
const section = (t) => console.log('\n' + t)

// The "browser": a P-256 key pair and an auth secret, as PushManager makes.
const browser = createECDH('prime256v1'); browser.generateKeys()
const p256dh = b64uEncode(browser.getPublicKey())
const authSecret = randomBytes(16)
const auth = b64uEncode(authSecret)

section('1. The browser can read what we encrypt')
{
  const msg = { title: 'WhatsApp: Adaeze', body: 'Is the green agbada still available? 🙏🏾', url: '/#inbox=abc' }
  const body = await encryptPayload(p256dh, auth, new TextEncoder().encode(JSON.stringify(msg)))
  let plain = null, err = null
  try {
    plain = ece.decrypt(Buffer.from(body), { version: 'aes128gcm', privateKey: browser, authSecret: auth }).toString('utf8')
  } catch (e) { err = e.message }
  ok('an independent RFC 8291 implementation decrypts it', plain !== null, err || '')
  ok('and gets back exactly what was sent, emoji and all', plain === JSON.stringify(msg), plain)

  const header = Buffer.from(body.slice(0, 21))
  ok('the record size is 4096', header.readUInt32BE(16) === 4096)
  ok('the sender key travels in the header', body[20] === 65 && body[21] === 4)

  const again = await encryptPayload(p256dh, auth, new TextEncoder().encode(JSON.stringify(msg)))
  ok('the same alert twice encrypts differently (fresh salt and key)', b64uEncode(again) !== b64uEncode(body))

  const otherBrowser = createECDH('prime256v1'); otherBrowser.generateKeys()
  let read = true
  try { ece.decrypt(Buffer.from(body), { version: 'aes128gcm', privateKey: otherBrowser, authSecret: auth }) } catch { read = false }
  ok('another device cannot read it', read === false)
  let read2 = true
  try { ece.decrypt(Buffer.from(body), { version: 'aes128gcm', privateKey: browser, authSecret: b64uEncode(randomBytes(16)) }) } catch { read2 = false }
  ok('nor can the right device with the wrong auth secret', read2 === false)

  let refused = false
  try { await encryptPayload('AAAA', auth, new Uint8Array(1)) } catch { refused = true }
  ok('a malformed subscription key is refused rather than sent to nobody', refused)
}

section('2. The push service can tell it is us')
{
  const vapid = createECDH('prime256v1'); vapid.generateKeys()
  const pub = b64uEncode(vapid.getPublicKey()), priv = b64uEncode(vapid.getPrivateKey())
  const endpoint = 'https://fcm.googleapis.com/fcm/send/abc:def'
  const h = await vapidAuthorization(endpoint, 'mailto:hello@thelabelboard.com', pub, priv, 2000000000)
  const m = /^vapid t=([^,]+), k=(.+)$/.exec(h)
  ok('the header is "vapid t=<jwt>, k=<key>"', !!m && m[2] === pub, h.slice(0, 60))
  const [hd, cl, sg] = m[1].split('.')
  const claims = JSON.parse(Buffer.from(b64uDecode(cl)).toString())
  ok('the audience is the push service origin, nothing more', claims.aud === 'https://fcm.googleapis.com')
  ok('it names who to contact, and expires', claims.sub === 'mailto:hello@thelabelboard.com' && claims.exp === 2000000000)
  ok('it is an ES256 JWT', JSON.parse(Buffer.from(b64uDecode(hd)).toString()).alg === 'ES256')
  const key = createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: b64uEncode(vapid.getPublicKey().subarray(1, 33)), y: b64uEncode(vapid.getPublicKey().subarray(33)) }, format: 'jwk' })
  const good = verify('sha256', Buffer.from(hd + '.' + cl), { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(b64uDecode(sg)))
  ok('the signature verifies against our public key', good)
  const bad = verify('sha256', Buffer.from(hd + '.' + cl + 'x'), { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(b64uDecode(sg)))
  ok('and not against anything else', !bad)
}

section('3. We only ever talk to push services')
{
  ok('Google', endpointAllowed('https://fcm.googleapis.com/fcm/send/x'))
  ok('Apple', endpointAllowed('https://web.push.apple.com/abc'))
  ok('Mozilla', endpointAllowed('https://updates.push.services.mozilla.com/wpush/v2/x'))
  ok('Microsoft', endpointAllowed('https://wns2-par02p.notify.windows.com/w/?token=x'))
  ok('not a cloud metadata address', !endpointAllowed('https://169.254.169.254/latest'))
  ok('not a look-alike', !endpointAllowed('https://fcm.googleapis.com.evil.example/x'))
  ok('not plain http', !endpointAllowed('http://fcm.googleapis.com/x'))

  const vapid = createECDH('prime256v1'); vapid.generateKeys()
  const v = { publicKey: b64uEncode(vapid.getPublicKey()), privateKey: b64uEncode(vapid.getPrivateKey()), subject: 'mailto:x@y.z' }
  let called = null
  const fake = async (url, init) => { called = { url, init }; return { status: 201 } }
  const r = await sendPush({ endpoint: 'https://fcm.googleapis.com/fcm/send/q', p256dh, auth }, { title: 't' }, v, fake)
  ok('a send posts the encrypted body with the right headers', r.ok && called.init.headers['Content-Encoding'] === 'aes128gcm'
    && called.init.headers.TTL === '86400' && called.init.headers.Authorization.startsWith('vapid t='))
  const plain = ece.decrypt(Buffer.from(called.init.body), { version: 'aes128gcm', privateKey: browser, authSecret: auth }).toString()
  ok('and what it posted decrypts to the alert', plain === '{"title":"t"}')
  const gone = await sendPush({ endpoint: 'https://fcm.googleapis.com/fcm/send/q', p256dh, auth }, {}, v, async () => ({ status: 410 }))
  ok('a 410 from the push service means the device is gone', gone.gone && !gone.ok)
  called = null
  const evil = await sendPush({ endpoint: 'https://169.254.169.254/x', p256dh, auth }, {}, v, fake)
  ok('a stored endpoint that is not a push service is never fetched', called === null && evil.gone)
}

console.log('\n' + '='.repeat(66))
if (failures.length) { console.log(`${pass} passed, ${failures.length} failed`); for (const f of failures) console.log('  - ' + f); process.exit(1) }
console.log(`${pass} passed, 0 failed`)
console.log('An alert we send is one a browser can open, and nobody else can.')
