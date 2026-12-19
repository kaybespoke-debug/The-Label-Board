/* =====================================================================
   What Meta sends, read the way inbox-webhook reads it.

   The payloads below are shaped on Meta's published webhook examples for
   the WhatsApp Cloud API, Messenger and Instagram messaging. They are the
   contract: if Meta's shape and this reader ever disagree, a customer's
   message is silently dropped, and nothing else in the system would show
   it. So each shape is asserted field by field.

   Runs the shared module itself under Node (type stripping), the same
   file the Edge Functions import, so there is no second copy to drift.

   Usage:  node supabase/tests/meta_inbox_test.mjs
   ===================================================================== */
import { createHmac } from 'node:crypto'
import {
  verifySignature, parseMetaWebhook, withinReplyWindow, buildSend, readSendResult,
  metaCdnAllowed, mediaExtension, parseTemplates, renderTemplate, buildTemplateSend, cleanParam,
} from '../functions/_shared/meta_inbox.ts'

let pass = 0
const failures = []
function ok(name, cond, detail = '') {
  if (cond) { pass++; console.log('  PASS  ' + name) }
  else { failures.push(name); console.log('  FAIL  ' + name + (detail ? ' — ' + detail : '')) }
}
const section = (t) => console.log('\n' + t)

// ---------------------------------------------------------------------
section('1. The signature is the only thing that lets a payload in')
// ---------------------------------------------------------------------
{
  const secret = 'app-secret-for-tests'
  const raw = '{"object":"page","entry":[]}'
  const good = 'sha256=' + createHmac('sha256', secret).update(raw).digest('hex')
  ok('a correctly signed body is accepted', await verifySignature(secret, raw, good))
  ok('the same signature over a changed body is refused',
    !(await verifySignature(secret, raw.replace('page', 'instagram'), good)))
  ok('a body signed with another secret is refused',
    !(await verifySignature(secret, raw, 'sha256=' + createHmac('sha256', 'other').update(raw).digest('hex'))))
  ok('no header is refused', !(await verifySignature(secret, raw, null)))
  ok('the old sha1 header is refused', !(await verifySignature(secret, raw, 'sha1=abc')))
  ok('with no secret configured, nothing is accepted', !(await verifySignature('', raw, good)))
  ok('the signature is compared case-insensitively, as hex', await verifySignature(secret, raw, good.toUpperCase().replace('SHA256=', 'sha256=')))
}

// ---------------------------------------------------------------------
section('2. WhatsApp')
// ---------------------------------------------------------------------
{
  const payload = {
    object: 'whatsapp_business_account',
    entry: [{ id: 'WABA_ID', changes: [{ field: 'messages', value: {
      messaging_product: 'whatsapp',
      metadata: { display_phone_number: '447700900123', phone_number_id: 'PHONE_ID_1' },
      contacts: [{ profile: { name: 'Adaeze' }, wa_id: '2348012345678' }],
      messages: [
        { from: '2348012345678', id: 'wamid.TEXT', timestamp: '1734600000', type: 'text', text: { body: 'Hello, is the green agbada still available?' } },
        { from: '2348012345678', id: 'wamid.IMG', timestamp: '1734600060', type: 'image', image: { id: 'MEDIA1', mime_type: 'image/jpeg', caption: 'Like this one' } },
        { from: '2348012345678', id: 'wamid.DOC', timestamp: '1734600061', type: 'document', document: { id: 'MEDIA2', filename: 'measurements.pdf', mime_type: 'application/pdf' } },
        { from: '2348012345678', id: 'wamid.LOC', timestamp: '1734600062', type: 'location', location: { latitude: 6.45, longitude: 3.39, name: 'Lekki' } },
        { from: '2348012345678', id: 'wamid.BTN', timestamp: '1734600063', type: 'interactive', interactive: { type: 'button_reply', button_reply: { id: 'b1', title: 'Yes, book me in' } } },
        { from: '2348012345678', id: 'wamid.ODD', timestamp: '1734600064', type: 'unsupported' },
      ],
    } }] }],
  }
  const ev = parseMetaWebhook(payload)
  ok('every message becomes one event', ev.length === 6, String(ev.length))
  const t = ev[0]
  ok('a text message is a message', t.type === 'message' && t.kind === 'whatsapp')
  ok('it is filed under the receiving phone_number_id, not the WABA id', t.channelExternalId === 'PHONE_ID_1')
  ok('the customer is their WhatsApp number', t.contactKey === '2348012345678')
  ok('their profile name comes from contacts[]', t.contactName === 'Adaeze')
  ok('their phone is written with a +', t.contactPhone === '+2348012345678')
  ok('the body is the text', t.body === 'Hello, is the green agbada still available?')
  ok('Meta\'s id is kept, which is what makes a retry harmless', t.externalId === 'wamid.TEXT')
  ok('WhatsApp seconds become the right instant', t.at === new Date(1734600000 * 1000).toISOString())
  ok('an image shows its caption and keeps its media id',
    ev[1].body === 'Like this one' && ev[1].media?.[0]?.id === 'MEDIA1' && ev[1].media[0].type === 'image')
  ok('a document with no caption names the file', ev[2].body === '[Sent measurements.pdf]')
  ok('a location becomes words and a map link', ev[3].body.startsWith('[Shared a location: Lekki]') && ev[3].body.includes('6.45,3.39'))
  ok('a button tap shows what was tapped', ev[4].body === 'Yes, book me in')
  ok('a type we cannot show still arrives, and says to open WhatsApp', ev[5].body.includes('Open WhatsApp'))

  const statuses = parseMetaWebhook({ object: 'whatsapp_business_account', entry: [{ changes: [{ field: 'messages', value: {
    metadata: { phone_number_id: 'PHONE_ID_1' },
    statuses: [
      { id: 'wamid.OUT1', status: 'delivered', timestamp: '1734600100', recipient_id: '2348012345678' },
      { id: 'wamid.OUT2', status: 'failed', timestamp: '1734600100', recipient_id: '2348012345678',
        errors: [{ code: 131047, title: 'Re-engagement message' }] },
      { id: 'wamid.OUT3', status: 'deleted' },
    ] } }] }] })
  ok('a delivery receipt is a status', statuses[0].type === 'status' && statuses[0].status === 'delivered' && statuses[0].externalId === 'wamid.OUT1')
  ok('a failure carries Meta\'s reason', statuses[1].status === 'failed' && statuses[1].error.includes('131047'))
  ok('a status we do not track is skipped', statuses.length === 2)

  const echo = parseMetaWebhook({ object: 'whatsapp_business_account', entry: [{ changes: [{ field: 'smb_message_echoes', value: {
    metadata: { phone_number_id: 'PHONE_ID_1' },
    message_echoes: [{ from: '447700900123', to: '2348012345678', id: 'wamid.ECHO', timestamp: '1734600200', type: 'text', text: { body: 'Yes it is! Size?' } }],
  } }] }] })
  ok('a reply typed in the Business app on the phone comes in as an echo',
    echo.length === 1 && echo[0].type === 'echo' && echo[0].contactKey === '2348012345678' && echo[0].body === 'Yes it is! Size?')
}

// ---------------------------------------------------------------------
section('3. Facebook Messenger and Instagram')
// ---------------------------------------------------------------------
{
  const fb = parseMetaWebhook({ object: 'page', entry: [{ id: 'PAGE_1', time: 1734600000000, messaging: [
    { sender: { id: 'PSID_9' }, recipient: { id: 'PAGE_1' }, timestamp: 1734600000000, message: { mid: 'm_1', text: 'Do you ship to Abuja?' } },
    { sender: { id: 'PSID_9' }, recipient: { id: 'PAGE_1' }, timestamp: 1734600001000, message: { mid: 'm_2', attachments: [{ type: 'image', payload: { url: 'https://example.com/a.jpg' } }] } },
    { sender: { id: 'PAGE_1' }, recipient: { id: 'PSID_9' }, timestamp: 1734600002000, message: { mid: 'm_3', text: 'We do!', is_echo: true } },
    { sender: { id: 'PSID_9' }, recipient: { id: 'PAGE_1' }, timestamp: 1734600003000, read: { watermark: 1734600002000 } },
  ] }] })
  ok('a Messenger message is filed under the Page', fb[0].type === 'message' && fb[0].kind === 'facebook' && fb[0].channelExternalId === 'PAGE_1')
  ok('the customer is their page-scoped id', fb[0].contactKey === 'PSID_9' && fb[0].body === 'Do you ship to Abuja?')
  ok('Messenger milliseconds become the right instant', fb[0].at === new Date(1734600000000).toISOString())
  ok('a photo with no text says so and keeps the link', fb[1].body === '[Sent image]' && fb[1].media[0].url === 'https://example.com/a.jpg')
  ok('the Page\'s own reply is an echo, addressed to the customer',
    fb[2].type === 'echo' && fb[2].contactKey === 'PSID_9' && fb[2].channelExternalId === 'PAGE_1')
  ok('a read receipt is not a message', fb.length === 3, String(fb.length))

  const ig = parseMetaWebhook({ object: 'instagram', entry: [{ id: 'IG_1', time: 1734600000000, messaging: [
    { sender: { id: 'IGSID_4' }, recipient: { id: 'IG_1' }, timestamp: 1734600000000, message: { mid: 'ig_1', text: 'Price for the bridal set?' } },
    { sender: { id: 'IGSID_4' }, recipient: { id: 'IG_1' }, timestamp: 1734600000001, message: { mid: 'ig_2', is_deleted: true } },
  ] }] })
  ok('an Instagram DM is filed under the Instagram account', ig[0].kind === 'instagram' && ig[0].channelExternalId === 'IG_1' && ig[0].contactKey === 'IGSID_4')
  ok('an unsent Instagram message is skipped', ig.length === 1)
}

// ---------------------------------------------------------------------
section('4. Nothing malformed throws')
// ---------------------------------------------------------------------
{
  const odd = [null, undefined, 42, 'x', {}, { object: 'page' }, { object: 'page', entry: 'no' },
    { object: 'whatsapp_business_account', entry: [{ changes: [{ field: 'messages', value: { messages: [{ id: 'x' }] } }] }] },
    { object: 'user', entry: [{}] }]
  let threw = false, total = 0
  for (const p of odd) { try { total += parseMetaWebhook(p).length } catch { threw = true } }
  ok('no odd payload throws (a throw would make Meta retry it forever)', !threw)
  ok('and none of them produces a message', total === 0, String(total))
  const long = parseMetaWebhook({ object: 'page', entry: [{ id: 'P', messaging: [{ sender: { id: 'S' }, recipient: { id: 'P' }, timestamp: 1, message: { mid: 'm', text: 'x'.repeat(20000) } }] }] })
  ok('a huge message is clipped, not stored whole', long[0].body.length === 8000)
}

// ---------------------------------------------------------------------
section('5. Sending')
// ---------------------------------------------------------------------
{
  const now = Date.parse('2026-12-19T12:00:00Z')
  ok('23 hours after the customer wrote, a reply is allowed', withinReplyWindow('2026-12-18T13:00:00Z', now))
  ok('25 hours after, it is not', !withinReplyWindow('2026-12-18T11:00:00Z', now))
  ok('a customer who never wrote cannot be messaged freely', !withinReplyWindow(null, now))

  const wa = buildSend('whatsapp', 'PHONE_ID_1', '2348012345678', 'Hi!')
  ok('WhatsApp sends from the phone number id', wa.url.endsWith('/PHONE_ID_1/messages'))
  ok('WhatsApp body is a text message to the customer',
    wa.body.messaging_product === 'whatsapp' && wa.body.to === '2348012345678' && wa.body.text.body === 'Hi!')
  const fb = buildSend('facebook', 'PAGE_1', 'PSID_9', 'Hi!')
  ok('Messenger replies as a RESPONSE to the customer', fb.url.endsWith('/me/messages')
    && fb.body.recipient.id === 'PSID_9' && fb.body.messaging_type === 'RESPONSE' && fb.body.message.text === 'Hi!')

  ok('a WhatsApp success yields the wamid', readSendResult('whatsapp', 200, { messages: [{ id: 'wamid.X' }] }).id === 'wamid.X')
  ok('a Messenger success yields the mid', readSendResult('facebook', 200, { recipient_id: 'P', message_id: 'm_X' }).id === 'm_X')
  ok('the 24-hour refusal is explained in words',
    readSendResult('whatsapp', 400, { error: { code: 131047, message: 'Re-engagement message' } }).error.includes('24 hours'))
  ok('an expired token says to reconnect',
    readSendResult('facebook', 401, { error: { code: 190, message: 'Error validating access token' } }).error.includes('reconnect'))
}

// ---------------------------------------------------------------------
section('6. Photos: only Meta\'s own links are fetched')
// ---------------------------------------------------------------------
{
  ok('a Messenger CDN link is fetched', metaCdnAllowed('https://scontent.xx.fbcdn.net/v/t1/abc.jpg?x=1'))
  ok('an Instagram CDN link is fetched', metaCdnAllowed('https://scontent-lhr8-1.cdninstagram.com/v/x.jpg'))
  ok('a lookaside link is fetched', metaCdnAllowed('https://lookaside.fbsbx.com/ig_messaging_cdn/?asset_id=1'))
  ok('an address inside our cloud is not', !metaCdnAllowed('https://169.254.169.254/latest/meta-data'))
  ok('a look-alike is not', !metaCdnAllowed('https://fbcdn.net.evil.example/x.jpg'))
  ok('plain http is not', !metaCdnAllowed('http://scontent.xx.fbcdn.net/x.jpg'))
  ok('a jpeg is kept as .jpg', mediaExtension('image/jpeg') === 'jpg')
  ok('a WhatsApp voice note is kept', mediaExtension('audio/ogg; codecs=opus') === 'ogg')
  ok('a type the bucket refuses is not fetched at all', mediaExtension('application/x-msdownload') === null)
}

// ---------------------------------------------------------------------
section('7. Templates for after 24 hours')
// ---------------------------------------------------------------------
{
  const list = parseTemplates({ data: [
    { name: 'order_ready', language: 'en_GB', status: 'APPROVED', category: 'UTILITY', components: [
      { type: 'BODY', text: 'Hi {{1}}, your {{2}} is ready for collection.' }] },
    { name: 'promo_photo', language: 'en', status: 'APPROVED', category: 'MARKETING', components: [
      { type: 'HEADER', format: 'IMAGE' }, { type: 'BODY', text: 'New collection!' }] },
    { name: 'pending_one', language: 'en', status: 'PENDING', components: [{ type: 'BODY', text: 'x' }] },
    { name: 'follow_up', language: 'en', status: 'APPROVED', category: 'UTILITY', components: [
      { type: 'HEADER', format: 'TEXT', text: 'LAYI' }, { type: 'BODY', text: 'Hello again, can we help with anything?' },
      { type: 'BUTTONS', buttons: [{ type: 'QUICK_REPLY', text: 'Yes' }] }] },
    { name: 'track', language: 'en', status: 'APPROVED', components: [
      { type: 'BODY', text: 'Track it' }, { type: 'BUTTONS', buttons: [{ type: 'URL', url: 'https://x.com/{{1}}' }] }] },
  ] })
  ok('a template Meta has not approved is not offered', !list.some(t => t.name === 'pending_one'))
  const ready = list.find(t => t.name === 'order_ready')
  ok('a text template counts its blanks', ready.usable && ready.params === 2)
  ok('one with a photo header is listed but not usable, with why',
    !list.find(t => t.name === 'promo_photo').usable && /photo/.test(list.find(t => t.name === 'promo_photo').reason))
  ok('one with a link button to fill is not usable', !list.find(t => t.name === 'track').usable)
  ok('a text heading is shown above the message', list.find(t => t.name === 'follow_up').body.startsWith('LAYI\n\n'))
  ok('usable templates come first', list[0].usable && !list[list.length - 1].usable)
  ok('the preview fills the blanks', renderTemplate(ready.body, ['Adaeze', 'agbada']) === 'Hi Adaeze, your agbada is ready for collection.')
  ok('a new line in a blank (which Meta refuses) becomes a space', cleanParam('green\nagbada') === 'green agbada')
  const send = buildTemplateSend('PHONE_ID_1', '2348012345678', 'order_ready', 'en_GB', ['Adaeze', 'agbada'])
  ok('a template goes from the phone number id', send.url.endsWith('/PHONE_ID_1/messages'))
  ok('as a template, with its language, and the blanks in order',
    send.body.type === 'template' && send.body.template.name === 'order_ready' && send.body.template.language.code === 'en_GB'
    && send.body.template.components[0].parameters.map(p => p.text).join('|') === 'Adaeze|agbada')
  ok('a template with no blanks sends no components', buildTemplateSend('P', 'T', 'follow_up', 'en', []).body.template.components.length === 0)
}

console.log('\n' + '='.repeat(66))
if (failures.length) {
  console.log(`${pass} passed, ${failures.length} failed`)
  for (const f of failures) console.log('  - ' + f)
  process.exit(1)
}
console.log(`${pass} passed, 0 failed`)
console.log('Every message shape Meta sends is read into the inbox, and nothing unsigned gets in.')
