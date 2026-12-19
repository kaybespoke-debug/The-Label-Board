# The inbox — what is built, and how to switch it on

One list of every customer message: WhatsApp, Instagram, Facebook and the
studio's website. Staff with the **Inbox** permission see it, claim a
conversation, reply, and mark it done. The Waiting tab shows whoever has
waited longest first, in amber after an hour and red after four. Why it
exists is in `INBOX_AND_CUSTOMER_ROLE.md`.

**Status, 20 December 2026:** built, tested and released in the app
(`layi-v91`). It is switched on for LAYI only. Both migrations are on the
live database (applied 20 December, with the two 5 October migrations that
were still waiting; live matched the repo at 1073 objects afterwards). The
three Edge Functions were deployed the same day (`inbox-webhook` and
`inbox-website` without JWT checks, `inbox-send` with them). `team-admin`
was redeployed alongside them with the 5 October fix, so removing somebody
keeps their account and team invitations are on. It is not connected to
Meta, and the alert keys are not set.

## What is where

| Piece | File |
|---|---|
| Tables, permission, rules | `supabase/migrations/20261219100000_one_inbox_for_every_channel.sql` |
| Alerts, photos, templates, report | `supabase/migrations/20261220100000_the_inbox_reaches_a_closed_phone.sql` |
| Reading Meta's messages, templates, photos | `supabase/functions/_shared/meta_inbox.ts` |
| Encrypting and sending an alert (Web Push) | `supabase/functions/_shared/webpush.ts`, `_shared/inbox_push.ts` |
| Where Meta delivers messages | `supabase/functions/inbox-webhook/index.ts` |
| Where the website form posts | `supabase/functions/inbox-website/index.ts` |
| Replies, templates, the alert key | `supabase/functions/inbox-send/index.ts` |
| The screen | `site/layi_dashboard.html`, search `===== INBOX` |
| Showing an alert, opening it | `site/sw.js`, `push` and `notificationclick` |
| Database tests (145 checks) | `node supabase/tests/inbox_harness.mjs` |
| Meta payload tests (66 checks) | `node supabase/tests/meta_inbox_test.mjs` |
| Alert encryption tests (25 checks) | `node supabase/tests/webpush_test.mjs` |

To type-check the Edge Functions, Deno is needed. In a session that cannot
reach esm.sh, map `https://esm.sh/@supabase/supabase-js@2.45.4` to
`npm:@supabase/supabase-js@2.45.4` with `--import-map`. It is the same
library.

## The rules, in one place

- **Which studios:** only those with a row in `inbox_settings`. The migration
  adds LAYI's, matched on the slug `layi`, and nobody else's. The two
  permission ticks are hidden in the role editor of every other studio.
- **Which people:** the owner, plus anyone whose role has **Inbox** ticked.
  No other built-in role has it, so nobody gains access to customer
  conversations until the owner decides.
- **Spending money:** a WhatsApp template after 24 hours costs money, so it
  needs a second tick, **Send paid WhatsApp templates**. The owner has it;
  nobody else does until the owner gives it.
- **What the browser may write:** claim or hand over, done or reopen, link
  to a client, clear unread, and "log a reply" made elsewhere. It cannot
  write, edit or delete a message or a customer photo. Messages come in
  through Meta and go out through `inbox-send`, which holds the token.
- **The website form** is the only anonymous way in. It needs the studio's
  key, caps every field, has a honeypot, and stops one sender after five
  messages in an hour and a studio after 300 a day.
- **Alerts** go to every device of everybody who holds Inbox **at the
  moment the message arrives**, so removing the permission stops them
  without touching the phone. Each message is announced once. A backlog
  found after an outage is not buzzed. The server only ever sends to the
  browsers' own push services (Google, Apple, Mozilla, Microsoft), checked
  both when a device subscribes and when we send. Alerts are encrypted to
  the device, so the push service cannot read the customer's message.
- **Photos** customers send are copied as they arrive into the private
  `inbox-media` bucket, readable only by people who can read the
  conversation. Only Meta's own CDN is ever fetched from. They do not count
  against the studio's storage allowance.
- **The 24-hour rule:** Meta only allows a free reply within 24 hours of the
  customer's last message. The screen shows the time left. After that it
  offers a template (to people allowed to spend) or the phone.
- **Replies typed on the phone** arrive back as "echoes" and appear in the
  thread, so the inbox stays complete even when somebody answers from the
  WhatsApp Business app.

## The report

**Inbox → Report.** A customer starts waiting with their first message
after our last reply, and stops at our next reply, from the inbox, the
phone, or logged by hand. A failed send doesn't count. For the studio and
for each person: the typical (median) first reply, the time within which
9 in 10 were answered, the share answered within an hour, and how many.
Everybody sees the studio's figures and their own. The owner, and anybody
with the Team page, sees everyone's.

It is clock time, nights included, because that is what the customer
experienced. Measuring against opening hours only is a possible refinement.

## Switching it on

### 1. Meta (Kayode, and it takes weeks, so start first)

1. Verify the business in Meta Business Suite (Business settings, Security
   Centre).
2. Make sure the Facebook Page and the Instagram professional account are
   linked.
3. Create a Meta developer app (type Business) and add WhatsApp, Messenger
   and Instagram messaging to it.
4. Connect the existing **WhatsApp Business app** number to the Cloud API
   using Meta's coexistence onboarding, so the number stays on the phone
   too. **Back up the WhatsApp chats first.** Check Meta's current
   coexistence requirements before starting: the steps and the limits
   change.
5. Create a system user with a permanent token that has the WhatsApp,
   Page messaging and Instagram messaging permissions. Request app review
   for any permission Meta says needs it.
6. Write the templates you want for after 24 hours (for example "your
   order is ready") in WhatsApp Manager and submit them for approval.

### 2. Ours (a Claude session can do all of this)

1. ~~Promote both migrations.~~ Done 20 December 2026.
2. Make the alert keys once: `npx web-push generate-vapid-keys`.
3. Set the Edge Function secrets:
   `META_APP_SECRET`, `META_VERIFY_TOKEN` (any long random string),
   `WHATSAPP_TOKEN`, `META_PAGE_TOKEN`, `WHATSAPP_WABA_ID`,
   `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`,
   `VAPID_SUBJECT` (`mailto:` plus an address we read).
4. ~~Deploy~~ (done 20 December 2026): `supabase functions deploy inbox-webhook --no-verify-jwt`,
   `supabase functions deploy inbox-website --no-verify-jwt` and
   `supabase functions deploy inbox-send`.
5. In the Meta app's webhook settings, use
   `https://<project>.supabase.co/functions/v1/inbox-webhook` and the same
   verify token. Subscribe to WhatsApp `messages` and
   `smb_message_echoes`, Page `messages` and `message_echoes`, and
   Instagram `messages`.
6. Register LAYI's channels: the WhatsApp **phone_number_id** and
   **WhatsApp Business Account id**, the **Page id** and the **Instagram
   account id**. Send these to a session and they go in as a migration, the
   way the LAYI studio itself was prepared, never typed into the SQL editor.

Website enquiries and alerts need steps 1 to 4 only. They do not wait for
Meta.

### 3. In the app (the owner)

1. **Settings → Accounts & roles:** tick **Inbox** on the role the
   customer-care person will hold, and **Send paid WhatsApp templates** if
   they should be able to spend.
2. **Inbox → Channels:** copy the website form into the website.
3. **Inbox → Turn on alerts** on each device that should be notified. On an
   iPhone the app must be added to the Home Screen first. That is Apple's
   rule for web alerts.

## Not built yet

- **Studio export and restore** do not include conversations yet.
- **Other studios.** Each channel needs its own token kept server-side
  (Supabase Vault) in place of the function secrets, and onboarding through
  Meta's embedded signup. `inbox-send` and `inbox-webhook` are the files
  that change.
- **Templates with a photo header or a link button.** They are listed but
  cannot be sent yet. Text templates can.
- **Report by opening hours.**
- Alerts were tested by encrypting and decrypting with an independent
  library, not yet on a real phone. The first real test is step 3.3 above.
