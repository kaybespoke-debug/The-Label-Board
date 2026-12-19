// inbox-webhook — where Meta delivers WhatsApp, Instagram and Facebook
// messages (Supabase Edge Function, Deno).
//
// Deploy:  supabase functions deploy inbox-webhook --no-verify-jwt
//   --no-verify-jwt because the caller is Meta, which has no Supabase
//   session. What authenticates Meta instead is the signature below.
//
// Secrets (supabase secrets set ...):
//   META_APP_SECRET     the Meta app's secret; every POST is checked against it
//   META_VERIFY_TOKEN   any long random string, typed into Meta's webhook
//                       settings too; answers Meta's one-time GET handshake
//   WHATSAPP_TOKEN      needed to download photos customers send on WhatsApp
//   META_PAGE_TOKEN     optional; lets us look up the name of an Instagram or
//                       Facebook customer, which Meta does not put in the message
//   VAPID_*             see _shared/inbox_push.ts; alerts to closed phones
//
// WHAT IT TRUSTS. Nothing in the body until the signature over the raw
// bytes matches. After that, nothing in the body decides WHICH studio a
// message belongs to: the receiving number or page id is looked up in
// inbox_channels by the database, so a payload naming a channel nobody has
// connected lands nowhere.
//
// WHY IT ALWAYS ANSWERS 200 once the signature is good. Meta retries a
// webhook that fails, for days, and eventually disables it. A message we
// cannot file will not become fileable on the next attempt, so a failure is
// logged and acknowledged rather than turned into a retry storm. Repeats
// are harmless anyway: every message is keyed on Meta's own id.
//
// PHOTOS AND ALERTS HAPPEN AFTER THE 200. Meta wants its answer within
// seconds; a 10 MB video does not. Both run in the background
// (EdgeRuntime.waitUntil), and both are safe to lose: an alert is a
// convenience, and a photo that failed to copy still says "[Sent an image]".

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.4'
import {
  parseMetaWebhook, verifySignature, GRAPH_VERSION, metaCdnAllowed, mediaExtension,
  MEDIA_MAX_BYTES, type InboundEvent,
} from '../_shared/meta_inbox.ts'
import { announceNewMessages, afterResponse } from '../_shared/inbox_push.ts'

const APP_SECRET = Deno.env.get('META_APP_SECRET') || ''
const VERIFY_TOKEN = Deno.env.get('META_VERIFY_TOKEN') || ''
const PAGE_TOKEN = Deno.env.get('META_PAGE_TOKEN') || ''
const WA_TOKEN = Deno.env.get('WHATSAPP_TOKEN') || ''

const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)

// Instagram and Messenger give a scoped id, not a name. Asking once per
// person per running instance is plenty for one studio's volume.
const names = new Map<string, string | null>()
async function lookupName(kind: string, id: string): Promise<string | null> {
  if (!PAGE_TOKEN || kind === 'whatsapp') return null
  if (names.has(id)) return names.get(id)!
  let name: string | null = null
  try {
    const fields = kind === 'instagram' ? 'name,username' : 'first_name,last_name'
    const r = await fetch(`https://graph.facebook.com/${GRAPH_VERSION}/${encodeURIComponent(id)}?fields=${fields}`,
      { headers: { Authorization: 'Bearer ' + PAGE_TOKEN }, signal: AbortSignal.timeout(3000) })
    if (r.ok) {
      const j = await r.json()
      name = kind === 'instagram'
        ? (j.name || (j.username ? '@' + j.username : null))
        : [j.first_name, j.last_name].filter(Boolean).join(' ') || null
    }
  } catch (_) { /* a missing name is not worth failing a message over */ }
  names.set(id, name)
  return name
}

/* Fetch one file from Meta. WhatsApp: ask the Graph API where media <id>
   is (it answers with a short-lived URL), then fetch that with the token.
   Messenger/Instagram: the webhook already carried a CDN link. */
async function fetchMedia(kind: string, item: Record<string, unknown>):
  Promise<{ bytes: Uint8Array; mime: string } | null> {
  let url = '', headers: Record<string, string> = {}, mime = String(item.mime_type || '')
  if (kind === 'whatsapp') {
    if (!WA_TOKEN || !item.id) return null
    const meta = await fetch(`https://graph.facebook.com/${GRAPH_VERSION}/${encodeURIComponent(String(item.id))}`,
      { headers: { Authorization: 'Bearer ' + WA_TOKEN }, signal: AbortSignal.timeout(8000) })
    if (!meta.ok) return null
    const j = await meta.json()
    if (Number(j.file_size) > MEDIA_MAX_BYTES) return null
    url = String(j.url || ''); mime = String(j.mime_type || mime)
    headers = { Authorization: 'Bearer ' + WA_TOKEN }
  } else {
    url = String(item.url || '')
  }
  if (!metaCdnAllowed(url) || !mediaExtension(mime || 'image/jpeg')) return null
  const r = await fetch(url, { headers, signal: AbortSignal.timeout(20000) })
  if (!r.ok) return null
  const got = r.headers.get('content-type') || mime
  if (!mediaExtension(got)) return null
  const buf = new Uint8Array(await r.arrayBuffer())
  if (buf.length > MEDIA_MAX_BYTES) return null
  return { bytes: buf, mime: got.split(';')[0].trim() }
}

async function keepMedia(ev: InboundEvent, messageId: string) {
  const { data: msg } = await admin.from('inbox_messages').select('business_id,media').eq('id', messageId).maybeSingle()
  if (!msg) return
  const items = Array.isArray(msg.media) ? msg.media : []
  if (!items.length || items.every((m: any) => m && m.path)) return   // already kept, or nothing to keep
  const kept: Record<string, unknown>[] = []
  for (let i = 0; i < Math.min(items.length, 5); i++) {
    const item = items[i] || {}
    try {
      const f = await fetchMedia(ev.kind, item)
      if (!f) { kept.push({ ...item, unavailable: true }); continue }
      const path = `${msg.business_id}/${messageId}/${i}.${mediaExtension(f.mime)}`
      const { error } = await admin.storage.from('inbox-media').upload(path, f.bytes, { contentType: f.mime, upsert: true })
      if (error) { console.error('inbox-media upload', error.message); kept.push(item); continue }
      kept.push({ type: item.type || 'file', path, mime_type: f.mime, filename: item.filename || undefined })
    } catch (e) {
      console.error('inbox-media', (e as Error).message); kept.push(item)
    }
  }
  const { error } = await admin.rpc('inbox_attach_media', { p_message: messageId, p_media: kept })
  if (error) console.error('inbox_attach_media', error.message)
}

Deno.serve(async (req) => {
  const url = new URL(req.url)

  // Meta's one-time handshake when the webhook URL is saved.
  if (req.method === 'GET') {
    if (VERIFY_TOKEN && url.searchParams.get('hub.mode') === 'subscribe'
        && url.searchParams.get('hub.verify_token') === VERIFY_TOKEN) {
      return new Response(url.searchParams.get('hub.challenge') || '', { status: 200 })
    }
    return new Response('Forbidden', { status: 403 })
  }
  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 })

  const raw = await req.text()
  if (!(await verifySignature(APP_SECRET, raw, req.headers.get('x-hub-signature-256')))) {
    return new Response('Bad signature', { status: 401 })
  }

  let payload: unknown
  try { payload = JSON.parse(raw) } catch { return new Response('ok', { status: 200 }) }

  const background: Promise<unknown>[] = []
  let inbound = 0
  for (const ev of parseMetaWebhook(payload)) {
    try {
      if (ev.type === 'message') {
        const name = ev.contactName ?? await lookupName(ev.kind, ev.contactKey)
        const { data: id, error } = await admin.rpc('inbox_ingest', {
          p_kind: ev.kind, p_channel_external_id: ev.channelExternalId,
          p_contact_key: ev.contactKey, p_contact_name: name, p_contact_phone: ev.contactPhone,
          p_external_id: ev.externalId, p_body: ev.body, p_media: ev.media, p_at: ev.at,
        })
        if (error) console.error('inbox_ingest', ev.kind, error.message)
        else if (id) {
          inbound++
          if (ev.media && ev.media.length) background.push(keepMedia(ev, id))
        }
      } else if (ev.type === 'echo') {
        const { error } = await admin.rpc('inbox_ingest_echo', {
          p_kind: ev.kind, p_channel_external_id: ev.channelExternalId,
          p_contact_key: ev.contactKey, p_external_id: ev.externalId, p_body: ev.body, p_at: ev.at,
        })
        if (error) console.error('inbox_ingest_echo', ev.kind, error.message)
      } else {
        const { error } = await admin.rpc('inbox_message_status', {
          p_external_id: ev.externalId, p_status: ev.status, p_error: ev.error,
        })
        if (error) console.error('inbox_message_status', error.message)
      }
    } catch (e) {
      console.error('inbox-webhook', (e as Error).message)
    }
  }
  if (inbound) background.push(announceNewMessages(admin))
  if (background.length) {
    const wait = afterResponse(Promise.allSettled(background))
    if (wait) await wait
  }
  return new Response('ok', { status: 200 })
})
