# The inbox — what is built, and how to switch it on

One list of every customer message: WhatsApp, Instagram, Facebook and the
studio's website. Staff with the **Inbox** permission see it, claim a
conversation, reply, and mark it done. The Waiting tab shows whoever has
waited longest first, in amber after an hour and red after four. Why it
exists is in `INBOX_AND_CUSTOMER_ROLE.md`.

**Status, 19 December 2026:** built and tested, not released, not
connected to Meta. It is switched on for LAYI only.

## What is where

| Piece | File |
|---|---|
| Tables, permission, rules | `supabase/migrations/20261219100000_one_inbox_for_every_channel.sql` |
| Reading Meta's messages, sending replies | `supabase/functions/_shared/meta_inbox.ts` |
| Where Meta delivers messages | `supabase/functions/inbox-webhook/index.ts` |
| Sending a reply | `supabase/functions/inbox-send/index.ts` |
| The screen | `site/layi_dashboard.html`, search `===== INBOX` |
| Database tests (100 checks) | `node supabase/tests/inbox_harness.mjs` |
| Meta payload tests (46 checks) | `node supabase/tests/meta_inbox_test.mjs` |

## The rules, in one place

- **Which studios:** only those with a row in `inbox_settings`. The migration
  adds LAYI's, matched on the slug `layi`, and nobody else's.
- **Which people:** the owner, plus anyone whose role has **Inbox** ticked.
  No other built-in role has it, so nobody gains access to customer
  conversations until the owner decides.
- **What the browser may write:** claim or hand over, done or reopen, link
  to a client, clear unread, and "log a reply" made elsewhere. It cannot
  write, edit or delete a message. Messages come in through Meta and go out
  through `inbox-send`, which holds the token.
- **The website form** is the only anonymous way in. It needs the studio's
  key, caps every field, has a honeypot, and stops one sender after five
  messages in an hour and a studio after 300 a day.
- **The 24-hour rule:** Meta only allows a free reply within 24 hours of the
  customer's last message. The screen shows the time left, and after that
  it says to message from the phone instead.
- **Replies typed on the phone** arrive back as "echoes" and appear in the
  thread, so the inbox stays complete even when somebody answers from the
  WhatsApp Business app.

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

### 2. Ours (a Claude session can do all of this)

1. Promote the migration in the usual way. Run `upgrade_harness` first.
2. Set the Edge Function secrets:
   `META_APP_SECRET`, `META_VERIFY_TOKEN` (any long random string),
   `WHATSAPP_TOKEN`, `META_PAGE_TOKEN`.
3. Deploy: `supabase functions deploy inbox-webhook --no-verify-jwt` and
   `supabase functions deploy inbox-send`.
4. In the Meta app's webhook settings, use
   `https://<project>.supabase.co/functions/v1/inbox-webhook` and the same
   verify token. Subscribe to WhatsApp `messages` and
   `smb_message_echoes`, Page `messages` and `message_echoes`, and
   Instagram `messages`.
5. Register LAYI's channels: the WhatsApp **phone_number_id**, the
   **Page id** and the **Instagram account id**. Send these three to a
   session and they go in as a migration, the way the LAYI studio itself
   was prepared, never typed into the SQL editor.
6. Release the app (bump `APP_VERSION` and `CACHE` together).

### 3. In the app (the owner)

1. **Settings → Accounts & roles:** tick **Inbox** on the role the
   customer-care person will hold.
2. **Inbox → Channels:** copy the website form into the website. This
   works **before** Meta is connected, so website enquiries can start
   straight away.
3. **Inbox → Turn on alerts** on each device that should be notified.

## Not built yet

- **Alerts when the app is closed.** Today the alert is in the app, and a
  system notification while it is open in the background. Notifications
  for a closed app need web push, which is the next piece.
- **WhatsApp photos.** They arrive as "[Sent an image]" with the caption.
  Showing the picture means fetching it from Meta with the token.
- **Template messages** for writing to a customer after 24 hours.
- **Studio export and restore** do not include conversations yet.
- **Other studios.** Each channel needs its own token kept server-side
  (Supabase Vault) in place of the function secrets, and onboarding through
  Meta's embedded signup. `inbox-send` is the file that changes.
- **Response-time report:** median time to first reply, per person. This
  is what the customer-care role will be measured on.
