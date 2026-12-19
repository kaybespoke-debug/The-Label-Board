// inbox-send — a reply typed in the inbox, sent to the customer through
// Meta (Supabase Edge Function, Deno).
//
// Deploy:  supabase functions deploy inbox-send
//
// Secrets:
//   WHATSAPP_TOKEN    a WhatsApp Cloud API token for the studio's number
//   META_PAGE_TOKEN   the Facebook Page token; also sends Instagram DMs for
//                     an Instagram account connected to that Page
//   WHATSAPP_WABA_ID  the WhatsApp Business Account id, where templates
//                     live (or set inbox_channels.meta_account_id)
//   VAPID_PUBLIC_KEY  handed to the app so a phone can subscribe to alerts
//
// Actions (POST body `action`):
//   send       a free reply, inside Meta's 24 hours            (default)
//   templates  the studio's approved WhatsApp templates
//   template   send one, which Meta allows after 24 hours and charges for
//   push_key   the public half of the alert key; not a secret
//
// ONE STUDIO'S TOKENS, FOR NOW. The inbox starts with LAYI alone, so the
// tokens are this function's secrets. Opening it to other studios means
// each channel carries its own token, kept server-side (Supabase Vault),
// and this is the file that changes; nothing the browser does would.
//
// WHO MAY SEND. The conversation is read with the CALLER's own session,
// so row level security decides: a person without the `inbox` permission,
// or from another studio, finds no conversation at all, and gets the same
// answer as for one that does not exist. A template additionally needs
// `inbox.templates`, asked of the database as the caller, because it costs
// money. Only after that does the service role record what was sent.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.4'
import {
  buildSend, readSendResult, withinReplyWindow, parseTemplates, renderTemplate,
  buildTemplateSend, GRAPH_VERSION, type Kind,
} from '../_shared/meta_inbox.ts'

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const json = (o: unknown, status = 200) =>
  new Response(JSON.stringify(o), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

const TOKENS: Record<Kind, string> = {
  whatsapp: Deno.env.get('WHATSAPP_TOKEN') || '',
  facebook: Deno.env.get('META_PAGE_TOKEN') || '',
  instagram: Deno.env.get('META_PAGE_TOKEN') || '',
}

async function graph(url: string, token: string, body?: unknown) {
  try {
    const r = await fetch(url, {
      method: body ? 'POST' : 'GET',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(15000),
    })
    return { status: r.status, json: await r.json().catch(() => ({})) }
  } catch {
    return { status: 0, json: { error: { message: 'Could not reach Meta. Try again in a moment.' } } }
  }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405)

  const url = Deno.env.get('SUPABASE_URL')!
  const caller = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } },
  })
  const { data: { user } } = await caller.auth.getUser()
  if (!user) return json({ error: 'Please sign in again.' }, 401)

  let body: Record<string, unknown>
  try { body = await req.json() } catch { return json({ error: 'Bad request' }, 400) }
  const action = typeof body.action === 'string' ? body.action : 'send'

  if (action === 'push_key') return json({ key: Deno.env.get('VAPID_PUBLIC_KEY') || null })

  const conversationId = typeof body.conversation_id === 'string' ? body.conversation_id : ''
  if (!conversationId) return json({ error: 'Bad request' }, 400)

  // As the caller, under row level security.
  const { data: conv } = await caller
    .from('inbox_conversations')
    .select('id,business_id,channel_id,contact_key,last_inbound_at')
    .eq('id', conversationId)
    .maybeSingle()
  if (!conv) return json({ error: 'No such conversation.' }, 404)
  // Also as the caller: the same policy guards the channel.
  const { data: ch } = await caller
    .from('inbox_channels')
    .select('kind,external_id,status,meta_account_id')
    .eq('id', conv.channel_id)
    .maybeSingle()
  if (!ch) return json({ error: 'No such conversation.' }, 404)

  const kind = ch.kind as Kind | 'website'
  if (kind === 'website') {
    return json({ error: 'A website enquiry is answered by WhatsApp, phone or email. Use the buttons, then log the reply.' }, 400)
  }
  if (ch.status !== 'active') return json({ error: 'This channel is paused.' }, 409)
  const token = TOKENS[kind]
  if (!token) return json({ error: 'This channel is not connected to Meta yet.' }, 503)
  const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)

  /* ---------- templates ---------- */
  if (action === 'templates' || action === 'template') {
    if (kind !== 'whatsapp') return json({ error: 'Templates are a WhatsApp feature.' }, 400)
    const { data: may } = await caller.rpc('inbox_can_template', { p_business: conv.business_id })
    if (may !== true) return json({ error: 'Sending a paid template needs the owner\'s permission ("Send paid WhatsApp templates").' }, 403)
    const waba = ch.meta_account_id || Deno.env.get('WHATSAPP_WABA_ID') || ''
    if (!waba) return json({ error: 'The WhatsApp Business Account is not set up for templates yet.' }, 503)
    const listed = await graph(`https://graph.facebook.com/${GRAPH_VERSION}/${encodeURIComponent(waba)}/message_templates?fields=name,language,status,category,components&status=APPROVED&limit=200`, token)
    if (listed.status !== 200) return json({ error: (listed.json as any)?.error?.message || 'Could not load the templates from Meta.' }, 502)
    const templates = parseTemplates(listed.json)
    if (action === 'templates') return json({ templates })

    // Sending one: it must be one Meta approved, with the right number of
    // blanks, so a forged request cannot send something nobody chose.
    const name = typeof body.name === 'string' ? body.name : ''
    const language = typeof body.language === 'string' ? body.language : ''
    const params = Array.isArray(body.params) ? body.params.map((p) => String(p ?? '')) : []
    const t = templates.find((x) => x.name === name && x.language === language)
    if (!t || !t.usable) return json({ error: 'That template is not available.' }, 400)
    if (params.length !== t.params || params.some((p) => !p.trim())) {
      return json({ error: `Fill in all ${t.params} blank${t.params === 1 ? '' : 's'}.` }, 400)
    }
    const send = buildTemplateSend(ch.external_id, conv.contact_key, t.name, t.language, params)
    const sent = await graph(send.url, token, send.body)
    const result = readSendResult('whatsapp', sent.status, sent.json)
    const text = renderTemplate(t.body, params)
    const { data: msgId } = await admin.rpc('inbox_record_outbound', {
      p_conversation: conv.id, p_sent_by: user.id, p_body: text,
      p_external_id: result.id, p_status: result.id ? 'sent' : 'failed', p_error: result.error,
    })
    if (!result.id) return json({ error: result.error, message_id: msgId ?? null }, 502)
    return json({ ok: true, message_id: msgId ?? null })
  }

  /* ---------- a free reply ---------- */
  const text = typeof body.text === 'string' ? body.text.trim() : ''
  if (!text) return json({ error: 'Write a message first.' }, 400)
  if (text.length > 4000) return json({ error: 'That message is too long for WhatsApp (4,000 characters).' }, 400)
  if (!withinReplyWindow(conv.last_inbound_at)) {
    return json({ error: 'It is more than 24 hours since this customer last wrote, so Meta will not deliver a free reply. Send a template, message them from the phone, or wait for them to write again.', window: false }, 409)
  }

  const { url: graphUrl, body: graphBody } = buildSend(kind, ch.external_id, conv.contact_key, text)
  const sent = await graph(graphUrl, token, graphBody)
  const result = readSendResult(kind, sent.status, sent.json)

  const { data: msgId, error: recErr } = await admin.rpc('inbox_record_outbound', {
    p_conversation: conv.id, p_sent_by: user.id, p_body: text,
    p_external_id: result.id, p_status: result.id ? 'sent' : 'failed', p_error: result.error,
  })
  if (recErr) console.error('inbox_record_outbound', recErr.message)

  if (!result.id) return json({ error: result.error, message_id: msgId ?? null }, 502)
  return json({ ok: true, message_id: msgId ?? null })
})
