// inbox-website — the studio's website contact form posts here
// (Supabase Edge Function, Deno).
//
// Deploy:  supabase functions deploy inbox-website --no-verify-jwt
//   --no-verify-jwt because the caller is a visitor to the studio's own
//   website, who has no account and never will.
//
// WHY A FUNCTION IN FRONT OF A FUNCTION. inbox_website_enquiry does all the
// checking (the key, the caps, the honeypot, the flood limits) and can be
// called directly with the public key. It is called here WITH THE PUBLIC
// KEY, on purpose: this function adds no privilege to the form. What it
// adds is the alert, which needs the service role and VAPID secrets that
// must never be in a web page.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.4'
import { announceNewMessages, afterResponse } from '../_shared/inbox_push.ts'

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const json = (o: unknown, status = 200) =>
  new Response(JSON.stringify(o), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

const URL_ = Deno.env.get('SUPABASE_URL')!
const visitor = createClient(URL_, Deno.env.get('SUPABASE_ANON_KEY')!)
const admin = createClient(URL_, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
const field = (v: unknown, n: number) => (typeof v === 'string' ? v.slice(0, n) : '')

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return json({ ok: false, error: 'Method not allowed' }, 405)
  let b: Record<string, unknown>
  try { b = await req.json() } catch { return json({ ok: false, error: 'Something went wrong. Please try again.' }, 400) }

  const { data, error } = await visitor.rpc('inbox_website_enquiry', {
    p_key: field(b.key, 200), p_name: field(b.name, 200), p_email: field(b.email, 300),
    p_phone: field(b.phone, 60), p_message: field(b.message, 5000), p_trap: field(b.website, 200) || null,
  })
  if (error) return json({ ok: false, error: 'Something went wrong. Please try again.' }, 500)
  if (data && (data as any).ok) {
    const wait = afterResponse(announceNewMessages(admin))
    if (wait) await wait
  }
  return json(data)
})
