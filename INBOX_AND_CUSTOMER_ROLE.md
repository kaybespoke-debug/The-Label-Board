# Shared inbox + the customer-care hire — notes to pick up later

Written 19 December 2026 from a conversation with Kayode. Two related pieces
of work. **The inbox's first slice is built (same day): see `INBOX.md`.** The
role is not started. If a new chat is asked about "the inbox", "the
customer care role" or "the person for January", start here.

## Why

Slow replies are hurting the business. A new, high-paying customer said
today that everything is good except how long it takes to get a reply. Most
customers have the same experience. The cause is that every message waits for
Kayode.

Two fixes, and they need each other:

1. **A person** whose job is customer messages, sales and follow-up, so that
   Kayode is only pulled in when he is actually needed.
2. **A tool** that gets every customer message in front of that person
   reliably, without depending on Kayode's phone.

## 1. The customer-care / sales role (to plan in its own chat)

Target start: January or February 2027.

A previous contract for this kind of work was cancelled: the business was
paying and not getting results. So this time the role needs **written
expectations and measurable targets** from day one, not just a job title.

What Kayode has said the role covers so far:

- **Respond** to customer messages and new enquiries on every channel
  (WhatsApp, Instagram, Facebook, website, consultation requests).
- **Sell**: this is a sales role, not only a reply service. Turn enquiries
  into orders.
- **Chase production**: follow up with the makers (e.g. Franklin) on each
  order. What is the status? Are we nearly done? Is it ready? Is it time to
  deliver?
- **Delivery**: know when an order is ready and arrange it.
- **Customer feedback and aftercare**: follow up with customers after
  delivery.
- **Escalate** to Kayode only when he is needed.

Still to decide in that chat: response-time targets, hours of cover, how
performance is measured and reviewed, what they may decide alone (prices,
discounts, dates) and what must come to Kayode, pay structure (e.g. base plus
commission on sales), trial period, and what went wrong with the last
contract so it is not repeated.

## 2. The shared inbox (build for our own business first)

Plan: build it for our own business first. If it works well, offer it to
every studio on The Label Board. No studio app we know of brings WhatsApp,
Instagram, Facebook and the website into one place, so it could be a real
selling point.

### Facts that decide the design

- The business number is **already on WhatsApp Business** (not personal
  WhatsApp). That matters: Meta's "coexistence" onboarding lets a number stay
  on the WhatsApp Business app on Kayode's phone **and** be connected to the
  WhatsApp Cloud API at the same time. Messages appear in both. Staff sign
  into our app, not into WhatsApp, so nobody needs the SIM and nobody gets
  logged out.
- Instagram DMs and Facebook messages come through Meta's Instagram Messaging
  API and Messenger Platform. Both need a Facebook Page, with the Instagram
  professional account linked to it, and Meta app review.
- Website enquiries and consultation requests are our own form, so they are
  the easy part.
- Meta rules: replies are free-form only within 24 hours of the customer's
  last message. After that, WhatsApp needs a paid, pre-approved template.
  Check Meta's current coexistence limits before switching over.

### Shape

Meta webhooks → Supabase Edge Function → `conversations` / `messages` tables
(RLS, like everything else) → an Inbox screen in the app → push notification
to staff with inbox permission → reply goes back out through the Graph API.
Claim/assign a conversation so two people never answer the same customer.
Show waiting time so slow replies are visible. Link a conversation to a client
and their orders.

`WHATSAPP.md` already describes **outbound** automatic WhatsApp (order
confirmed / ready / reminder) through a `send-whatsapp` Edge Function. The
inbox is the inbound half, and it should share the same Meta setup.

### Kayode's side (Meta paperwork, takes weeks, so start early)

- Meta Business account, business verification
- Facebook Page, with the Instagram professional account linked to it
- A Meta developer app connected to that business
- Back up the WhatsApp Business chats before connecting the number to the API

### Stopgap until it exists

The WhatsApp Business app lets extra phones link as companion devices. The
new hire can use the Business app on their own phone instead of WhatsApp Web.
It still depends on Kayode's phone staying active, so it is only a stopgap.
