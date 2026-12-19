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
//   META_PAGE_TOKEN     optional; lets us look up the name of an Instagram or
//                       Facebook customer, which Meta does not put in the message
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

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.4'
import { parseMetaWebhook, verifySignature, GRAPH_VERSION } from '../_shared/meta_inbox.ts'

const APP_SECRET = Deno.env.get('META_APP_SECRET') || ''
const VERIFY_TOKEN = Deno.env.get('META_VERIFY_TOKEN') || ''
const PAGE_TOKEN = Deno.env.get('META_PAGE_TOKEN') || ''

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

  for (const ev of parseMetaWebhook(payload)) {
    try {
      if (ev.type === 'message') {
        const name = ev.contactName ?? await lookupName(ev.kind, ev.contactKey)
        const { error } = await admin.rpc('inbox_ingest', {
          p_kind: ev.kind, p_channel_external_id: ev.channelExternalId,
          p_contact_key: ev.contactKey, p_contact_name: name, p_contact_phone: ev.contactPhone,
          p_external_id: ev.externalId, p_body: ev.body, p_media: ev.media, p_at: ev.at,
        })
        if (error) console.error('inbox_ingest', ev.kind, error.message)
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
  return new Response('ok', { status: 200 })
})
