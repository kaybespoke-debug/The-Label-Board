// meta_inbox.ts — reading what Meta sends, and shaping what we send back.
//
// Shared by inbox-webhook and inbox-send. Deliberately free of Deno and of
// Supabase: plain TypeScript over web standards (crypto.subtle, fetch
// shapes), so supabase/tests/meta_inbox_test.mjs runs it under Node with
// real Meta payloads and nothing is taken on trust.
//
// Three channels, two payload shapes:
//
//   WhatsApp    object 'whatsapp_business_account', entry[].changes[].value
//               holding messages[], contacts[] and statuses[]. With the
//               Business app connected (coexistence), messages typed on the
//               phone arrive as field 'smb_message_echoes'.
//   Messenger   object 'page',      entry[].messaging[]
//   Instagram   object 'instagram', entry[].messaging[]
//               Both mark a message the business sent with is_echo.
//
// Anything not recognised is skipped, never thrown on. Meta retries a
// webhook that errors, and a payload we cannot read will not become
// readable the second time.

export type Kind = 'whatsapp' | 'facebook' | 'instagram'

export type InboundEvent = {
  type: 'message'
  kind: Kind
  channelExternalId: string
  contactKey: string
  contactName: string | null
  contactPhone: string | null
  externalId: string
  body: string
  media: Array<Record<string, unknown>> | null
  at: string
}
// A message the studio sent from somewhere other than our inbox: the
// WhatsApp Business app on the phone, Meta Business Suite, the Instagram
// app. Recorded so the thread is whole and the wait stops.
export type EchoEvent = {
  type: 'echo'
  kind: Kind
  channelExternalId: string
  contactKey: string
  externalId: string
  body: string
  at: string
}
export type StatusEvent = {
  type: 'status'
  externalId: string
  status: 'sent' | 'delivered' | 'read' | 'failed'
  error: string | null
}
export type MetaEvent = InboundEvent | EchoEvent | StatusEvent

const MAX_BODY = 8000

/* ===== THE SIGNATURE ===================================================
   Meta signs every webhook body with the app secret:
     X-Hub-Signature-256: sha256=<hex hmac of the raw bytes>
   The raw bytes, not a re-serialised object: JSON.stringify(JSON.parse(x))
   is not x, and the signature would never match. Compared in constant
   time so the comparison does not leak how many characters were right. */
export async function verifySignature(appSecret: string, rawBody: string, header: string | null): Promise<boolean> {
  if (!appSecret || !header || !header.startsWith('sha256=')) return false
  const key = await crypto.subtle.importKey(
    'raw', new TextEncoder().encode(appSecret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(rawBody)))
  const expected = Array.from(mac).map((b) => b.toString(16).padStart(2, '0')).join('')
  const given = header.slice('sha256='.length).toLowerCase()
  if (given.length !== expected.length) return false
  let diff = 0
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ given.charCodeAt(i)
  return diff === 0
}

const asArray = (v: unknown): any[] => (Array.isArray(v) ? v : [])
const str = (v: unknown): string => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '')
const clip = (s: string) => (s.length > MAX_BODY ? s.slice(0, MAX_BODY) : s)

// Meta gives seconds for WhatsApp and milliseconds for Messenger/Instagram.
function isoFrom(ts: unknown): string {
  const n = Number(ts)
  if (!Number.isFinite(n) || n <= 0) return new Date().toISOString()
  return new Date(n < 1e12 ? n * 1000 : n).toISOString()
}

/* ===== WHATSAPP: one message, as words ===================================
   The inbox shows a line of text for every message, whatever it was.
   Media is listed by Meta's media id; fetching the file needs the token
   and happens on demand, not here. */
function waBody(m: any): { body: string; media: Array<Record<string, unknown>> | null } {
  const t = str(m?.type)
  const mediaKinds = ['image', 'video', 'audio', 'document', 'sticker']
  if (t === 'text') return { body: str(m?.text?.body), media: null }
  if (mediaKinds.includes(t)) {
    const part = m?.[t] || {}
    const caption = str(part.caption)
    const label = t === 'document' ? (str(part.filename) || 'a document') : 'a ' + t
    return {
      body: caption || `[Sent ${label}]`,
      media: [{ type: t, id: str(part.id), mime_type: str(part.mime_type), filename: str(part.filename) || undefined }],
    }
  }
  if (t === 'location') {
    const l = m?.location || {}
    const where = [str(l.name), str(l.address)].filter(Boolean).join(', ')
    return { body: `[Shared a location${where ? ': ' + where : ''}] https://maps.google.com/?q=${l.latitude},${l.longitude}`, media: null }
  }
  if (t === 'contacts') {
    const names = asArray(m?.contacts).map((c) => str(c?.name?.formatted_name)).filter(Boolean)
    return { body: `[Shared a contact${names.length ? ': ' + names.join(', ') : ''}]`, media: null }
  }
  if (t === 'button') return { body: str(m?.button?.text), media: null }
  if (t === 'interactive') {
    const i = m?.interactive || {}
    return { body: str(i?.button_reply?.title) || str(i?.list_reply?.title) || '[Replied to a menu]', media: null }
  }
  if (t === 'reaction') return { body: `[Reacted ${str(m?.reaction?.emoji)}]`, media: null }
  return { body: '[A message type the inbox cannot show yet. Open WhatsApp to see it.]', media: null }
}

/* ===== MESSENGER / INSTAGRAM: one message, as words ====================== */
function msgrBody(msg: any): { body: string; media: Array<Record<string, unknown>> | null } {
  const text = str(msg?.text)
  const atts = asArray(msg?.attachments)
  const media = atts.map((a) => ({ type: str(a?.type), url: str(a?.payload?.url) }))
  if (text) return { body: text, media: media.length ? media : null }
  if (atts.length) {
    const kinds = [...new Set(media.map((m) => m.type || 'file'))].join(', ')
    return { body: `[Sent ${kinds}]`, media }
  }
  if (msg?.sticker_id) return { body: '[Sent a sticker]', media: null }
  return { body: '[A message type the inbox cannot show yet]', media: null }
}

/* ===== THE WHOLE PAYLOAD ================================================ */
export function parseMetaWebhook(payload: any): MetaEvent[] {
  const out: MetaEvent[] = []
  const object = str(payload?.object)

  if (object === 'whatsapp_business_account') {
    for (const entry of asArray(payload?.entry)) {
      for (const change of asArray(entry?.changes)) {
        const v = change?.value || {}
        const phoneId = str(v?.metadata?.phone_number_id)
        if (!phoneId) continue
        if (change?.field === 'messages') {
          const names: Record<string, string> = {}
          for (const c of asArray(v.contacts)) names[str(c?.wa_id)] = str(c?.profile?.name)
          for (const m of asArray(v.messages)) {
            const from = str(m?.from), id = str(m?.id)
            if (!from || !id) continue
            const { body, media } = waBody(m)
            out.push({
              type: 'message', kind: 'whatsapp', channelExternalId: phoneId,
              contactKey: from, contactName: names[from] || null, contactPhone: '+' + from.replace(/^\+/, ''),
              externalId: id, body: clip(body), media, at: isoFrom(m?.timestamp),
            })
          }
          for (const s of asArray(v.statuses)) {
            const st = str(s?.status)
            if (!['sent', 'delivered', 'read', 'failed'].includes(st) || !str(s?.id)) continue
            const err = asArray(s?.errors)[0]
            out.push({
              type: 'status', externalId: str(s.id), status: st as StatusEvent['status'],
              error: err ? [str(err.code), str(err.title), str(err?.error_data?.details)].filter(Boolean).join(' ') : null,
            })
          }
        } else if (change?.field === 'smb_message_echoes') {
          for (const m of asArray(v.message_echoes)) {
            const to = str(m?.to), id = str(m?.id)
            if (!to || !id) continue
            out.push({
              type: 'echo', kind: 'whatsapp', channelExternalId: phoneId, contactKey: to,
              externalId: id, body: clip(waBody(m).body), at: isoFrom(m?.timestamp),
            })
          }
        }
      }
    }
    return out
  }

  if (object === 'page' || object === 'instagram') {
    const kind: Kind = object === 'page' ? 'facebook' : 'instagram'
    for (const entry of asArray(payload?.entry)) {
      const ownId = str(entry?.id)
      for (const ev of asArray(entry?.messaging)) {
        const msg = ev?.message
        if (!msg || !str(msg.mid)) continue        // reads, deliveries, postbacks: not messages
        if (msg.is_deleted) continue
        const sender = str(ev?.sender?.id), recipient = str(ev?.recipient?.id)
        const { body, media } = msgrBody(msg)
        if (msg.is_echo) {
          if (!recipient) continue
          out.push({
            type: 'echo', kind, channelExternalId: ownId || sender, contactKey: recipient,
            externalId: str(msg.mid), body: clip(body), at: isoFrom(ev?.timestamp),
          })
        } else {
          if (!sender) continue
          out.push({
            type: 'message', kind, channelExternalId: ownId || recipient, contactKey: sender,
            contactName: null, contactPhone: null, externalId: str(msg.mid),
            body: clip(body), media, at: isoFrom(ev?.timestamp),
          })
        }
      }
    }
  }
  return out
}

/* ===== THE 24-HOUR RULE ==================================================
   Meta allows a free-form reply only within 24 hours of the customer's
   last message. Outside it WhatsApp needs a paid, pre-approved template and
   Messenger/Instagram refuse. Asked before sending, so the person at the
   screen is told why, rather than Meta's error code. */
export const REPLY_WINDOW_MS = 24 * 60 * 60 * 1000
export function withinReplyWindow(lastInboundAt: string | null, now = Date.now()): boolean {
  if (!lastInboundAt) return false
  const t = Date.parse(lastInboundAt)
  return Number.isFinite(t) && now - t < REPLY_WINDOW_MS
}

/* ===== SENDING ===========================================================
   One text message, shaped for the Graph API. Messenger and Instagram are
   both sent through the Page with the Page's token (Instagram connected
   through Facebook Login), which is why they share a shape. */
export const GRAPH_VERSION = 'v21.0'
export function buildSend(kind: Kind, channelExternalId: string, contactKey: string, text: string):
  { url: string; body: Record<string, unknown> } {
  const base = `https://graph.facebook.com/${GRAPH_VERSION}`
  if (kind === 'whatsapp') {
    return {
      url: `${base}/${encodeURIComponent(channelExternalId)}/messages`,
      body: { messaging_product: 'whatsapp', recipient_type: 'individual', to: contactKey,
              type: 'text', text: { preview_url: true, body: text } },
    }
  }
  return {
    url: `${base}/me/messages`,
    body: { recipient: { id: contactKey }, messaging_type: 'RESPONSE', message: { text } },
  }
}

// What the Graph API answered, reduced to the message id or a sentence.
export function readSendResult(kind: Kind, status: number, json: any): { id: string | null; error: string | null } {
  if (status >= 200 && status < 300) {
    const id = kind === 'whatsapp' ? str(json?.messages?.[0]?.id) : str(json?.message_id)
    return id ? { id, error: null } : { id: null, error: 'Meta accepted the message but returned no id.' }
  }
  const e = json?.error || {}
  const code = Number(e.code)
  if (code === 131047 || (code === 10 && /24/.test(str(e.message))))
    return { id: null, error: 'More than 24 hours since the customer last wrote, so Meta will not deliver a free reply.' }
  if (code === 190) return { id: null, error: 'The connection to Meta has expired. The owner needs to reconnect it.' }
  return { id: null, error: str(e.message) || `Meta refused the message (${status}).` }
}

/* ===== PHOTOS AND FILES ================================================
   Messenger and Instagram send a link to Meta's CDN, which expires. We
   fetch it as it arrives. The link comes inside a signed webhook, but it
   is still a URL our server will fetch, so it must be Meta's. */
export function metaCdnAllowed(url: string): boolean {
  try {
    const u = new URL(url)
    return u.protocol === 'https:' &&
      /(^|\.)(fbcdn\.net|fbsbx\.com|cdninstagram\.com|facebook\.com|whatsapp\.net)$/.test(u.hostname)
  } catch { return false }
}
const EXT: Record<string, string> = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif',
  'video/mp4': 'mp4', 'video/3gpp': '3gp', 'audio/ogg': 'ogg', 'audio/mpeg': 'mp3',
  'audio/mp4': 'm4a', 'audio/aac': 'aac', 'audio/amr': 'amr', 'application/pdf': 'pdf',
}
// The bucket refuses any other type, so a file of another type is not
// fetched at all rather than fetched and then refused.
export function mediaExtension(mime: string): string | null {
  return EXT[String(mime || '').split(';')[0].trim().toLowerCase()] ?? null
}
export const MEDIA_MAX_BYTES = 16 * 1024 * 1024

/* ===== TEMPLATES ========================================================
   After 24 hours WhatsApp only delivers a template Meta has approved, and
   charges for it. A template is created in WhatsApp Manager, not here;
   the inbox lists the approved ones and fills in their blanks ({{1}},
   {{2}}...). Only text templates are offered: one with a photo header or
   a link button needs more than a line of text to fill, and offering it
   would only produce Meta's error. */
export type Template = {
  name: string; language: string; category: string; body: string
  params: number; usable: boolean; reason: string | null
}
const blanks = (s: string) => {
  let max = 0
  for (const m of String(s || '').matchAll(/\{\{\s*(\d+)\s*\}\}/g)) max = Math.max(max, Number(m[1]))
  return max
}
export function parseTemplates(json: any): Template[] {
  const out: Template[] = []
  for (const t of asArray(json?.data)) {
    if (str(t?.status) && str(t.status) !== 'APPROVED') continue
    const comps = asArray(t?.components)
    const body = comps.find((c) => str(c?.type) === 'BODY')
    const header = comps.find((c) => str(c?.type) === 'HEADER')
    const buttons = comps.find((c) => str(c?.type) === 'BUTTONS')
    let reason: string | null = null
    if (!body) reason = 'It has no message text.'
    else if (header && str(header.format) && str(header.format) !== 'TEXT') reason = 'It starts with a photo, video or document.'
    else if (header && blanks(str(header.text))) reason = 'Its heading has a blank to fill.'
    else if (buttons && asArray(buttons.buttons).some((b) => /\{\{/.test(str(b?.url)))) reason = 'One of its buttons has a blank to fill.'
    const headText = header && str(header.format || 'TEXT') === 'TEXT' ? str(header.text) : ''
    out.push({
      name: str(t?.name), language: str(t?.language), category: str(t?.category),
      body: [headText, str(body?.text)].filter(Boolean).join('\n\n'),
      params: blanks(str(body?.text)), usable: !reason, reason,
    })
  }
  return out.sort((a, b) => Number(b.usable) - Number(a.usable) || a.name.localeCompare(b.name))
}
// Meta refuses a blank containing a new line, a tab or four spaces in a
// row, and anything over 1,024 characters. Cleaned rather than refused.
export function cleanParam(s: string): string {
  return String(s ?? '').replace(/[\r\n\t]+/g, ' ').replace(/ {4,}/g, '   ').trim().slice(0, 1024)
}
export function renderTemplate(body: string, params: string[]): string {
  return String(body || '').replace(/\{\{\s*(\d+)\s*\}\}/g, (_, n) => cleanParam(params[Number(n) - 1] ?? ''))
}
export function buildTemplateSend(phoneNumberId: string, to: string, name: string, language: string, params: string[]):
  { url: string; body: Record<string, unknown> } {
  const p = params.map(cleanParam)
  return {
    url: `https://graph.facebook.com/${GRAPH_VERSION}/${encodeURIComponent(phoneNumberId)}/messages`,
    body: {
      messaging_product: 'whatsapp', recipient_type: 'individual', to, type: 'template',
      template: {
        name, language: { code: language },
        components: p.length ? [{ type: 'body', parameters: p.map((text) => ({ type: 'text', text })) }] : [],
      },
    },
  }
}
