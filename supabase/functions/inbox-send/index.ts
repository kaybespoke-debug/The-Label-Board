// inbox-send — a reply typed in the inbox, sent to the customer through
// Meta (Supabase Edge Function, Deno).
//
// Deploy:  supabase functions deploy inbox-send
//
// Secrets:
//   WHATSAPP_TOKEN    a WhatsApp Cloud API token for the studio's number
//   META_PAGE_TOKEN   the Facebook Page token; also sends Instagram DMs for
//                     an Instagram account connected to that Page
//
// ONE STUDIO'S TOKENS, FOR NOW. The inbox starts with LAYI alone, so the
// tokens are this function's secrets. Opening it to other studios means
// each channel carries its own token, kept server-side (Supabase Vault),
// and this is the file that changes; nothing the browser does would.
//
// WHO MAY SEND. The conversation is read with the CALLER's own session,
// so row level security decides: a person without the `inbox` permission,
// or from another studio, finds no conversation at all, and gets the same
// answer as for one that does not exist. Only after that does the service
// role record what was sent.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.4'
import { buildSend, readSendResult, withinReplyWindow, type Kind } from '../_shared/meta_inbox.ts'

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
  const conversationId = typeof body.conversation_id === 'string' ? body.conversation_id : ''
  const text = typeof body.text === 'string' ? body.text.trim() : ''
  if (!conversationId || !text) return json({ error: 'Write a message first.' }, 400)
  if (text.length > 4000) return json({ error: 'That message is too long for WhatsApp (4,000 characters).' }, 400)

  // As the caller, under row level security.
  const { data: conv } = await caller
    .from('inbox_conversations')
    .select('id,channel_id,contact_key,last_inbound_at')
    .eq('id', conversationId)
    .maybeSingle()
  if (!conv) return json({ error: 'No such conversation.' }, 404)
  // Also as the caller: the same policy guards the channel.
  const { data: ch } = await caller
    .from('inbox_channels')
    .select('kind,external_id,status')
    .eq('id', conv.channel_id)
    .maybeSingle()
  if (!ch) return json({ error: 'No such conversation.' }, 404)

  const kind = ch?.kind as Kind | 'website'
  if (kind === 'website') {
    return json({ error: 'A website enquiry is answered by WhatsApp, phone or email. Use the buttons, then log the reply.' }, 400)
  }
  if (ch?.status !== 'active') return json({ error: 'This channel is paused.' }, 409)
  if (!withinReplyWindow(conv.last_inbound_at)) {
    return json({ error: 'It is more than 24 hours since this customer last wrote, so Meta will not deliver a free reply. Message them from the phone, or wait for them to write again.', window: false }, 409)
  }
  const token = TOKENS[kind]
  if (!token) return json({ error: 'This channel is not connected to Meta yet.' }, 503)

  const { url: graphUrl, body: graphBody } = buildSend(kind, ch.external_id, conv.contact_key, text)
  let result: { id: string | null; error: string | null }
  try {
    const r = await fetch(graphUrl, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify(graphBody),
      signal: AbortSignal.timeout(15000),
    })
    result = readSendResult(kind, r.status, await r.json().catch(() => ({})))
  } catch (e) {
    result = { id: null, error: 'Could not reach Meta. Try again in a moment.' }
  }

  const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
  const { data: msgId, error: recErr } = await admin.rpc('inbox_record_outbound', {
    p_conversation: conv.id, p_sent_by: user.id, p_body: text,
    p_external_id: result.id, p_status: result.id ? 'sent' : 'failed', p_error: result.error,
  })
  if (recErr) console.error('inbox_record_outbound', recErr.message)

  if (!result.id) return json({ error: result.error, message_id: msgId ?? null }, 502)
  return json({ ok: true, message_id: msgId ?? null })
})
