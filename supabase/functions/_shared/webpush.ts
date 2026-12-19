// webpush.ts — sending a Web Push message, on WebCrypto alone.
//
// Why not the `web-push` npm package: it is built on Node's crypto module,
// and whether a given Edge runtime emulates enough of it is exactly the
// kind of thing that works on a laptop and fails on the day. Everything
// below is crypto.subtle, which Deno, Node and every browser implement
// natively. supabase/tests/webpush_test.mjs decrypts what this produces
// with http_ece, an independent implementation of the same standard, and
// verifies the VAPID signature with Node's own crypto.
//
// Two standards, both short:
//   RFC 8291  the payload, encrypted to the browser's key (aes128gcm),
//             so the push service in the middle (Google, Apple, Mozilla)
//             carries a customer's message without being able to read it.
//   RFC 8292  VAPID: a signed token proving the push comes from the
//             server whose public key the browser subscribed with.
//
// Keys: VAPID_PUBLIC_KEY is the 65-byte uncompressed P-256 point and
// VAPID_PRIVATE_KEY the 32-byte scalar, both base64url, which is the
// format `npx web-push generate-vapid-keys` prints.

// A byte array over a plain ArrayBuffer: what WebCrypto and fetch accept.
export type Bytes = Uint8Array<ArrayBuffer>

export function b64uDecode(s: string): Bytes {
  const b = s.replace(/-/g, '+').replace(/_/g, '/').replace(/=+$/, '')
  const bin = atob(b + '='.repeat((4 - (b.length % 4)) % 4))
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}
export function b64uEncode(bytes: Uint8Array | ArrayBuffer): string {
  const u = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  let bin = ''
  for (let i = 0; i < u.length; i++) bin += String.fromCharCode(u[i])
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}
function concat(...parts: Bytes[]): Bytes {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let o = 0
  for (const p of parts) { out.set(p, o); o += p.length }
  return out
}
const enc = (s: string): Bytes => new TextEncoder().encode(s) as Bytes

async function hkdf(salt: Bytes, ikm: Bytes, info: Bytes, length: number): Promise<Bytes> {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits'])
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, length * 8))
}

/* ===== RFC 8291: the encrypted body =====================================
   One record, so the whole message fits the 4096-byte record size; the
   callers keep payloads to a few hundred bytes. `salt` and the sender key
   are parameters only so a test can pin them; in use they are fresh every
   time, which is what makes two identical alerts unlinkable. */
export async function encryptPayload(
  p256dhB64u: string, authB64u: string, plaintext: Bytes,
  opts: { salt?: Bytes; senderKeys?: CryptoKeyPair } = {},
): Promise<Bytes> {
  const uaPublic = b64uDecode(p256dhB64u)
  const authSecret = b64uDecode(authB64u)
  if (uaPublic.length !== 65 || uaPublic[0] !== 4) throw new Error('subscription key is not an uncompressed P-256 point')
  if (authSecret.length !== 16) throw new Error('subscription auth secret is not 16 bytes')
  if (plaintext.length > 3993) throw new Error('payload too large for one record')

  const as = opts.senderKeys ?? await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])
  const asPublic = new Uint8Array(await crypto.subtle.exportKey('raw', as.publicKey))
  const uaKey = await crypto.subtle.importKey('raw', uaPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, [])
  const ecdh = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, as.privateKey, 256))

  const ikm = await hkdf(authSecret, ecdh, concat(enc('WebPush: info\0'), uaPublic, asPublic), 32)
  const salt = opts.salt ?? crypto.getRandomValues(new Uint8Array(16))
  const cek = await hkdf(salt, ikm, enc('Content-Encoding: aes128gcm\0'), 16)
  const nonce = await hkdf(salt, ikm, enc('Content-Encoding: nonce\0'), 12)

  const aes = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt'])
  // 0x02: this is the last (and only) record. No further padding.
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, aes, concat(plaintext, new Uint8Array([2]))))

  const rs = new Uint8Array(4)
  new DataView(rs.buffer).setUint32(0, 4096)
  return concat(salt, rs, new Uint8Array([asPublic.length]), asPublic, cipher)
}

/* ===== RFC 8292: who is sending ========================================= */
export async function vapidAuthorization(
  endpoint: string, subject: string, publicKeyB64u: string, privateKeyB64u: string,
  expSeconds = Math.floor(Date.now() / 1000) + 12 * 3600,
): Promise<string> {
  const pub = b64uDecode(publicKeyB64u)
  if (pub.length !== 65) throw new Error('VAPID public key is not an uncompressed P-256 point')
  const key = await crypto.subtle.importKey('jwk', {
    kty: 'EC', crv: 'P-256', ext: true,
    x: b64uEncode(pub.slice(1, 33)), y: b64uEncode(pub.slice(33, 65)), d: privateKeyB64u,
  }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign'])
  const header = b64uEncode(enc(JSON.stringify({ typ: 'JWT', alg: 'ES256' })))
  const claims = b64uEncode(enc(JSON.stringify({ aud: new URL(endpoint).origin, exp: expSeconds, sub: subject })))
  // WebCrypto's ECDSA signature is already r||s, which is what a JWT wants.
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc(header + '.' + claims))
  return `vapid t=${header}.${claims}.${b64uEncode(sig)}, k=${publicKeyB64u}`
}

// The same allowlist as app.inbox_push_endpoint_ok, checked again here
// because this is the code that actually makes the request.
export function endpointAllowed(endpoint: string): boolean {
  try {
    const u = new URL(endpoint)
    return u.protocol === 'https:' &&
      /(^|\.)(fcm\.googleapis\.com|push\.services\.mozilla\.com|push\.apple\.com|notify\.windows\.com)$/.test(u.hostname)
  } catch { return false }
}

export type PushTarget = { endpoint: string; p256dh: string; auth: string }
export type Vapid = { publicKey: string; privateKey: string; subject: string }

/* One push. Returns whether the device is gone for good (404/410), which
   is the push service telling us to stop, or the status otherwise. */
export async function sendPush(t: PushTarget, payload: unknown, v: Vapid, fetcher: typeof fetch = fetch):
  Promise<{ ok: boolean; gone: boolean; status: number }> {
  if (!endpointAllowed(t.endpoint)) return { ok: false, gone: true, status: 0 }
  const body = await encryptPayload(t.p256dh, t.auth, enc(JSON.stringify(payload)))
  const r = await fetcher(t.endpoint, {
    method: 'POST',
    headers: {
      Authorization: await vapidAuthorization(t.endpoint, v.subject, v.publicKey, v.privateKey),
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
      TTL: '86400',
      Urgency: 'high',
    },
    body,
  })
  return { ok: r.status >= 200 && r.status < 300, gone: r.status === 404 || r.status === 410, status: r.status }
}
