// inbox_push.ts — announce new customer messages to the phones that asked.
//
// Called after anything that files an inbound message: inbox-webhook for
// Meta, inbox-website for the website form. The database decides who hears
// (inbox_push_claim: everybody who holds `inbox` at this moment, on every
// device they turned alerts on) and makes sure each message is announced
// once, however many functions run at the same time.
//
// Secrets: VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT
// (a mailto: address push services can contact). Without them, nothing is
// claimed: a message is not marked as announced unless it was.

import { sendPush, type Vapid } from './webpush.ts'

export function vapidFromEnv(): Vapid | null {
  const publicKey = Deno.env.get('VAPID_PUBLIC_KEY') || ''
  const privateKey = Deno.env.get('VAPID_PRIVATE_KEY') || ''
  if (!publicKey || !privateKey) return null
  return { publicKey, privateKey, subject: Deno.env.get('VAPID_SUBJECT') || 'mailto:hello@thelabelboard.com' }
}

// deno-lint-ignore no-explicit-any
export async function announceNewMessages(admin: any): Promise<number> {
  const vapid = vapidFromEnv()
  if (!vapid) return 0
  const { data, error } = await admin.rpc('inbox_push_claim')
  if (error) { console.error('inbox_push_claim', error.message); return 0 }
  let sent = 0
  await Promise.all((data || []).map(async (row: any) => {
    try {
      const r = await sendPush(row, {
        title: row.title, body: row.body,
        tag: 'inbox-' + row.conversation_id,
        url: '/#inbox=' + row.conversation_id,
      }, vapid)
      if (r.ok) sent++
      if (r.ok || r.gone) await admin.rpc('inbox_push_result', { p_endpoint: row.endpoint, p_gone: r.gone })
      else console.error('push', r.status)
    } catch (e) {
      console.error('push', (e as Error).message)
    }
  }))
  return sent
}

// Work that should finish after the response has gone back. Meta wants
// its 200 within seconds, and a photo download should not hold it up.
export function afterResponse(p: Promise<unknown>): Promise<unknown> | null {
  // deno-lint-ignore no-explicit-any
  const rt = (globalThis as any).EdgeRuntime
  if (rt && typeof rt.waitUntil === 'function') { rt.waitUntil(p); return null }
  return p
}
