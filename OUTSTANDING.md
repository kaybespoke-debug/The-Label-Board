# Outstanding

Everything known to be unfinished, wrong, or waiting on somebody. Updated at
the end of every session. Nothing is removed until it is actually done — if
something turns out not to be worth doing, it moves to **Decided against**
with the reason, so it does not get re-raised in six months.

Last updated: 18 December 2026



## WHEN YOU ARE BACK — start here, 18 December 2026

Ordered by what costs you most if it is wrong. Everything above the line in
each section is mine; everything marked **yours** needs a decision or a
dashboard, and I cannot do it.

### 1. Your data, and whether it comes back — YOURS, and first

Run these three in the Supabase SQL editor. All read-only. Nothing in the
output is personal, just names and counts.

```sql
select * from app.backup_health();
```

```sql
select s.taken_at::date as taken, b.name as studio, pg_size_pretty(s.bytes) as size,
       jsonb_array_length(s.payload->'orders')       as orders,
       jsonb_array_length(s.payload->'customers')    as customers,
       jsonb_array_length(s.payload->'transactions') as payments,
       jsonb_array_length(s.payload->'app_state')    as state_rows
from app.studio_backups s join public.businesses b on b.id = s.business_id
order by s.taken_at desc limit 40;
```

```sql
select b.name as studio,
  (select count(*) from public.orders       o where o.business_id = b.id) as orders_now,
  (select count(*) from public.customers    c where c.business_id = b.id) as customers_now,
  (select count(*) from public.transactions t where t.business_id = b.id) as payments_now,
  (select count(*) from public.app_state    a where a.business_id = b.id) as state_now
from public.businesses b order by b.name;
```

**ANSWERED, 19 December. It does not.** Every LAYI backup from 13 to 25
November is byte-identical at 36,134 bytes with zero orders. The cloud never
held the November work, so there is nothing to restore. See F44. The queries
below are kept because they are the right ones to run against any studio that
reports the same thing.

**If a November backup holds more than the tables hold today, the data is there
and `app.import_studio()` puts it back.** If the counts match, the database
never had the November work and the backups cannot contain it; the remaining
routes are a backup file you exported or a device nobody has opened.

`app.studio_backups` is a nightly full export: 22 tables in a `jsonb` payload
with a sha256 and a byte count. Retention is 14 per studio, so November should
have been pruned. It survived because the nightly job stopped when the project
was paused. **Do not run anything that writes until we have read the output.**

### 2. One toggle, and it is open right now — YOURS

**F39.** Public self-service registration is on at the live project. Anyone who
signs up is given a provisioned studio, a trial, a billing record and a referral
code, before confirming an email. Zero signup calls exist in any of the four
apps or the edge functions, so turning it off breaks nothing. One switch in the
dashboard.

### 3. Decisions waiting on you — YOURS

| | What | Where |
|---|---|---|
| **F12** | Seed configuration drift, 10 lines. Migration written and locally tested, **not applied**. Needs your approval to run against live | `F12_PROPOSAL.md` |
| **F37** | The seeded multi-studio fixture answers to three names at once. Three options, costed | `F12_PROPOSAL.md` §6 |
| **F38** | `audit_seed_drift.js` can never pass: 33 catalogue ids are minted fresh every run. Three options, same place | `F12_PROPOSAL.md` §6 |
| **F36** | Two lines missing from `admin-deploy`'s `.gitignore`, so two audit documents sit untracked on a public repo | 2 lines |

### 4. Mine, in the order I will do them

**Package 1, functionality.** Investigated today rather than assumed:

- **Order cancellation, refunds and customer credits do not exist.** There is no
  `cancelOrder`, no refund, no credit note anywhere in the app. A refund today
  is done by typing a negative payment, which `parseAmt` accepts and the money
  list then shows as a payment of -5,000 with nothing saying it was a refund.
  This is a feature, not a patch, and it needs your call on what a cancelled
  order should do to its money before I build it.
- Password recovery. You said this one can wait.
- Multiple wearers, and historical garment measurements. These two must come
  after the order data they attach to is protected, which F41 now does.
- Invalid financial and import data. `.money` inputs already strip letters on
  the way in, so the gap is narrower than the audit implies: "1.2.3" silently
  becomes 1.23, and negative amounts are accepted everywhere.
- Needs Attention and the Action Board. Not yet investigated.
- Synchronisation and permissions. Not yet investigated.

**Package 2, UI.** Done: Settings, Staff, Appointments, Inventory, Vendors,
Measurements. Tap targets across all 25 tabs, 218 under-size down to 6.

Left: `renderRunModal` 9 and `openUser` 9. Both **re-render themselves**, so
each needs a draft and a guarded sync like Staff rather than the cheap
show-and-hide. About an hour each. `openUser` only runs when NOT signed in live
(`openUserCloud` is the live path), so it is the lower value of the two.

`renderPlannerEntry` is done, and fixing it found F43. `renderFeedbackModal` is
decided against with the reason written down: it is the form you fill in when
something is wrong, and its summary and description are written together.

Below that: `renderUpdateModal`, `openLeave`, `openCampaign` at 8; `openExpense`,
`openLogPayment`, `renderProductModal` at 7; six more at 6. My judgement is that
splitting a 6 or 7 field form adds a tap without removing a decision, and the
tap-target work has already improved them. Say so if you disagree.

Not started: excessive scrolling as its own pass (no tab scrolls sideways, but
nothing has measured page height), and icons and information hierarchy.

**Package 3, launch.** Not started.

**Cleanup.** `.bar`, `.bar-col`, `.bar-lbl` and `.bar:hover::after` are dead CSS
from charts that became SVG. Four rules to delete; touches the stylesheet so
`audit_safearea.js` runs after.

### 5. What is deployed

`layi-v89` on main. F41 (nothing deletes a studio's work), F42 (no menu off the
screen), the six form conversions, and the tap targets. The operator console
carries the F29 security hotfix on `admin-deploy`.

## F41, 18 December: the app deleted a studio's work. FIXED AND DEPLOYED.

Reported from a phone: the owner's own data was gone after opening the app on
the morning the live Supabase project came back from being paused.

`claimDeviceFor()` existed to stop a studio signing in and seeing the last
studio's orders. It did that by deleting all 25 tenant keys, and it decided
whether to do so like this:

```js
claimDeviceFor(myBusinessId, rows.length > 0 || !!error);   // the old call
```

The second argument means "the cloud has data". **An error counted as data.**
A paused project returns exactly that, so a failed read was indistinguishable
from "another studio owns this device". The app deleted everything, and then
skipped the restore, because the restore sits inside `if (!error)`. Nothing was
backed up first.

In the shipped build since **4 September**, 96 releases, and **no gate covered
it** — `audit_tenant_device.js` asserted the wipe as the requirement and never
tested a failed read.

The scale of it, in Kayode's words on 18 December: a person works offline for a
week, gets logged out, signs back in, and loses the lot. We cannot recover a
tenant's data for them. So the app may never be the thing that deletes it.

**What it does now.** Nothing is deleted, ever. A studio's keys are MOVED into a
park that belongs to it, so the studio signing in sees a clean app and the
previous studio gets its work back the moment it signs in on that device again.
A failed cloud read does nothing at all: no claim, no park, no delete. A park is
never cleared by the app, is listed in Settings under "Data set aside on this
device", and can be downloaded there and restored through the normal backup
route. Download only, never restore in place, because handing a park to whoever
is signed in would reopen the hole the park exists to close.

`audit_tenant_device.js` now runs 40 checks, up from 28. The three new sections
are the cases nobody had ever tested: a cloud that cannot be read changes
nothing, a studio that leaves a device gets its work back when it returns, and
an empty vendor list on the server does not empty the device. The gate's fake
`localStorage` gained `length` and `key()`, without which it answered "nothing
is parked" on a device full of parked data.

Second, smaller instance of the same mistake, also fixed: `pullSuppliers`
overwrote the device's vendors with `[]` when the server was empty.
`pullCustomers`, ten lines above it, had already learned this and carries a
comment about it.

**Still open, and not fixable in code:** this does not bring back what the old
build already deleted. Recovery there is the cloud, a backup file, or another
device. Checking whether the live tables hold the rows needs the dashboard; the
Supabase token in this workspace is refused on that project.

## F44, 19 December: a month of work with no second copy, and nothing said so. FIXED AND DEPLOYED.

The Supabase connector was reauthorised against The Label Board organisation,
so the live project could be read for the first time. What it showed:

**LAYI's nightly backups, 13 to 25 November, were byte-identical.** 36,134
bytes every single day. Zero orders, one customer, zero payments, three
`app_state` rows holding only audit, roles and settings. The studio was in use
throughout. A studio being used daily cannot produce an identical export
thirteen days running, so the cloud copy was static the whole time.

**So the November work never reached the database, and the backups are
faithful copies of a database that never had it.** It existed only in the
phone's own storage, and the wipe (F41) took it. Nothing in the cloud can give
it back. The `app.import_studio()` restore path is sound and has nothing to
restore from.

### Why nothing said so

Every push in the app begins:

```js
if(!supa||!liveMode)return;
```

So a device that is not in live mode queues nothing. The outbox stays empty,
`syncState()` answers `ok`, `updateSyncPill()` hides the pill, and
`renderSyncQuiet()` rendered nothing because there was no trouble to report.
Four independent pieces of honest code agreeing that all was well.

**This is not the red pill coming back.** That one reports outbox FAILURES, it
came off on request on 26 November, and `audit_modal_body` pins it off. A
failure means the work was queued and the server refused it. This means it was
never queued. Different fact, different switch, and `audit_sync_visible` holds
the old decision in place rather than reversing it under another name.

### What shipped, layi-v92

A fourth state, `local`, checked first, because when a device is not backed by
the server the queue cannot drain and counting it answers the wrong question.
Three places now answer "does this exist anywhere else": the top bar carries
**On this device** and does not hide, in grey rather than red; tapping it says
there is no second copy and offers the backup; Settings answers whether or not
anything is stuck, which it did not before.

And `layi_dash_cloudseen`, set only by a confirmed server write or a successful
hydrate, never by an attempt. Declared device-local in `audit_sync` with the
reason: sync it and a phone that has never connected would read back a
laptop's timestamp and report itself backed up.

`audit_sync_visible.js`, 17 checks, runs the shipped functions. With the one
line removed it fails with "syncState said ok" and "the pill is none", which
is November.

### Also found, 19 December

**The nightly backups are eating their own history.** Retention is 14 and two
runs happened on 19 December, 02:40 and 16:39. The cron job is scheduled only
for 02:40, so the second is unexplained. The 13 November snapshot was deleted
between two of my own queries. Not urgent, because the November snapshots hold
nothing that was lost, but worth settling before it matters.

**The repo's CLI link points at staging.** `supabase/.temp/project-ref` reads
`pakxhimjhrcpqvtsqwqz`. Nothing is signed in locally so nothing can be applied
from here, but the link has to be repointed deliberately before F12 is applied.

**Two sessions both released layi-v91.** The inbox work and this work were
written in parallel and made the identical version bump, so the rebase was
clean and `audit_build_stamp` passed: the two files agreed with each other. It
could not see that v91 was already published with the inbox in it, which would
have left every phone on v91 for good while Settings claimed the fix had
landed. Corrected to v92. Worth a gate if it happens twice.

## F43, 18 December: a guard that asked the wrong question. FIXED.

Found while putting the planner entry into windows, not by looking for it.
`syncPlannerDraft` ended with:

```js
if(document.querySelector&&document.getElementById('pl_title'))d.invitees=inv;
```

It guards the invitee list on the presence of the **title** field. That asks "is
the form open" when the question is "is the invitee list on screen". With the
title on the main screen and the checkboxes in a window, every sync run from the
main screen finds no checkboxes, builds an empty list, passes the guard, and
empties the entry of everybody invited.

Not hypothetical: `openPlannerWindow()` syncs before it switches, so tapping
"Repeats & notes" would have done it. The guard now asks whether any invitee
checkbox exists.

**The general shape, worth keeping in mind:** a guard must test the presence of
the thing it is protecting, not of a neighbour that happens to be nearby. Every
other sync in the app was checked after this: `syncStaffDraft`,
`syncFeedbackDraft` and the rest of `syncPlannerDraft` guard each field on its
own id and are correct.

## Decided against: windows for the feedback form

`renderFeedbackModal` is 10 fields and was next in the queue. It is not being
split, and that is a judgement rather than an omission.

It is the form somebody fills in when something is wrong. Its three parts are a
one-line summary, a full description, and how to reach you, and the description
is written **while looking at** the summary. Splitting those puts a window
boundary through the middle of one thought, on the one screen where friction
costs us the bug report.

It already has a two-tab structure of its own ("Send something" / "What you have
sent"), those chips are now 44px from the tap-target pass, and
`syncFeedbackDraft` guards every field on its own id, so it is safe as it
stands. Say so if you disagree and it is an hour.

## F42, 18 December: half a menu off the side of the screen

Reported from a phone: tapping the period picker on the dashboard showed about
half the menu. Measured at 375px, it sat at **left -184px of a 346px menu**.

Not a width problem, which is the first thing you reach for. `.gp-popup` is
`position:absolute; right:0`, so it opens leftwards from whatever anchor it is
attached to, and on a phone that anchor is part way across the topbar. It starts
at a negative x however narrow you make it.

`audit_safearea.js` could not see it either: the document is never wider than
the window, because the overflow is off the LEFT edge and a document does not
scroll to negative x. Every check passed on the day a user could not read half a
menu.

`pinFloatingLayer()` now takes such a layer out of its anchor's coordinate space
on a phone and pins it to the viewport, reading the anchor's real position
rather than assuming a topbar height. Measured after the fix: left 12 at 320,
375 and 414, fully on screen at each. Desktop is untouched, still absolute and
still anchored to the button's right edge.

`audit_safearea.js` gained a check that finds every class that floats on an
anchor and requires it to be pinned, so the next menu cannot repeat this. It
fails if the pin is removed, which was proved rather than assumed. Writing it
exposed a bug in the gate's own CSS scan: it required the previous rule's
closing brace as a prefix, which `exec()` had already consumed, so it was
reading 519 of 1043 rules and reported no menus at all.

### Correction, same day: there is no tooltip to fix

I listed the bar chart tooltips (`.bar:hover::after`) as a smaller version of
the same overflow. Checked rather than assumed, after Kayode asked to see it:
`data-v` appears **zero** times in the app and nothing anywhere constructs a
`.bar` element. Charts are `comboChartSVG`. So `.bar`, `.bar-col`, `.bar-lbl`
and the tooltip are dead CSS left behind when the charts became SVG, and no
user can reach any of it.

That makes it a cleanup, not a defect: four rules to delete, which touches the
stylesheet and so needs `audit_safearea.js` run after it. Not done, and not
urgent.

## Direction, from 18 December 2026: delivery, not investigation

The audit is finished and is a reference. No more extensive audits, lengthy
phases or architectural restructuring. Three packages now, not phases:
**1. essential functionality and reliability · 2. UI and mobile usability ·
3. commercial launch preparation.** Improvements done by end of December 2026,
free beta subscribers January 2027, paying subscribers February 2027.

### The UI work queue, measured rather than guessed

Every modal form in the customer app, ranked by how many fields a person meets
in one go. The order form set the pattern in September; Staff is the first to
adopt it. Phone only below 680px, so no desktop layout changes.

| Fields | Form | State |
|---|---|---|
| 55 | `renderOrderModal` | windows, September |
| 41 | `renderStaffModal` | **windows, 18 December** |
| 14 | `openAppt` | **windows, 18 December** |
| 12 | `openSupply` | **windows, 18 December** |
| 11 | `renderPlannerEntry` | **windows, 18 December** (+ fixed F43) |
| 10 | `renderFeedbackModal` | decided against, see below |
| 10 | `openSupplier` | **windows, 18 December** |
| 9 | `openMeasRecord` | **windows, 18 December** (really 24+ fields: measGrid) |
| 9 | `renderRunModal`, `openUser` | queued, both re-render |
| 8 | `renderUpdateModal`, `openLeave`, `openCampaign` | queued |
| 7 | `openExpense`, `openLogPayment`, `renderProductModal` | queued |
| 6 | `openBill`, `renderSaleModal`, `openNewCustomer`, `editCustomer`, `openTask`, `openUserCloud` | queued |

**Settings is separate and is not in that table**, because it is a page rather
than a modal. It was seven collapsible groups on one scrolling page, which is
precisely the shape the 18 December instruction rejects. It is now **done**: on
a phone the groups are a list of rows, tapping one shows that group alone above
a "All settings" back bar, and any group can be reached from any other without
going back first. Above 680px the headings still toggle in place exactly as
before.

### Where the line was drawn, and why

`renderPlannerEntry` (9 labels) and `renderFeedbackModal` (7 labels) were NOT
split, and nor was anything below them. Both re-render themselves, so each would
need a draft and a guarded sync in the way Staff does, and neither has a natural
seam: there is no second errand in them, only one short list of fields. Splitting
a 7-field form into windows adds a tap without removing a decision. The forms
that were split each had two or three genuinely separate questions in one
scroll. **If you disagree, say so and they are an hour each** — the mechanism is
built and the remaining work is only choosing the seams.

### Two mechanisms, deliberately

The order form and Staff keep a **draft and a guarded sync**, because they
genuinely re-render: adding an item, ticking Batch, uploading a document. Every
other form now uses **show and hide** instead: every field stays in the DOM and
the windows only change what is visible. That cannot lose data by construction,
needs no draft, and is why `saveAppt`, `saveSupply` and `saveSupplier` did not
have to change a single line.

The ranking comes from a census script that counts inputs, selects, textareas
and checkboxes per `openModal` function, rather than lines, because a long
function full of table rendering is not an overwhelming form.

---

## 18 December 2026 — read this first

### 1. Public self-service registration is open on live (F39) — one toggle

`GET /auth/v1/settings` on the live project answers HTTP 200 with
**`disable_signup: false`**. Anyone holding the anon key — which is in this
public repository and served to every visitor — can POST to
`/auth/v1/signup`. And `on_auth_user_created` fires **after insert on
`auth.users`**, whose else-branch inserts a `businesses` row with
`plan='trial'`, `status='active'`, a branch, an owner `profiles` row and an
owner `memberships` row — then `app.ensure_billing_record()`, putting the
studio **on the books**, and a `partners` row giving it a referral code. A
whole tenant plus a billing record plus a referrer, created before any email
confirmation.

**Six migrations redefine `app.provision_studio()`.** The definition in
effect is `20260926110000_provision_studio_team_invites.sql`, and a comment
in it says open signup is deliberate: *"a person who was invited and then
independently signs up to start their own studio must still get one."* So
this is a decision to revisit, not a bug to fix.

**Nothing in the shipped code calls `signUp()`** — zero hits across `site/`,
`admin/`, `partners/` and all five edge functions. Every intended path to an
account goes through the service role (`generateLink`, `inviteUserByEmail`
in `admin-api` and `team-admin`), which bypasses `disable_signup` entirely.
**So turning it off breaks nothing that exists.**

> Supabase dashboard → Authentication → Sign In / Providers → Email → turn
> **off** "Allow new users to sign up".

Then `/auth/v1/settings` should report `disable_signup: true`, which can be
re-measured from here in one command with no credentials.

Not tested end to end, deliberately: proving it means creating an account on
a production host. The durable fix is a forward migration making the
else-branch conditional on an expected signup; not written, not authorised.

### 2. Live is back. Staging is still paused (F35, half closed)

| | |
|---|---|
| `eskubrbgbcbaejynjxvh` **(live)** | **running.** Resolves; functions gateway 404; `/rest/v1/` 401; `/auth/v1/health` 401 |
| `pakxhimjhrcpqvtsqwqz` **(staging)** | **still paused.** NXDOMAIN; gateway still HTTP 540 "Project paused" |

The dashboard is additionally asking for a project update on staging. That
prompt has not been read here. **Keep staging and do the update there
first** — whatever it is, live will be asked for it too, and meeting it
somewhere that cannot hurt a studio is the entire point of having a staging
project. Write down the wording before clicking. If it requires a paid plan,
stop: paid infrastructure is out of scope.

### 3. The F29 security hotfix is deployed (closed)

`admin-deploy` pushed `d730aa3..b197ec0`. `admin.thelabelboard.com` serves a
body byte-for-byte identical to the committed blob
(`422c5714c9094ed6e6575cd7902e2d9e3b20fbb24ecc320ff57dce067e38199a`), with
exactly one `supabase-js` tag — pinned to 2.117.2, hash verified — and zero
unpinned tags. SRI passed rather than blocked: `createClient` is a function
in the production page. The partner portal was unaffected and still is.

**Reserved for the owner:** a genuine operator sign-in with real
credentials. Everything provable without credentials is proved.

### 4. Still waiting on a decision

| | |
|---|---|
| **Push `main`** | `053e740`, Release A, 19 files of tooling. Redeploys the marketing site because `web/index.html` changed; rebuilds the customer app with identical bytes; deploys no migration and no function |
| **F12** | Migration written, tested 24 of 24, unapplied. Staging first, then production, both on separate approval. `F12_PROPOSAL.md` |
| **F37** | The seeded multi-studio answers to three names. Three options costed |
| **F38** | `audit_seed_drift.js` can never pass. Three options costed |
| **F36** | Two lines missing from `admin-deploy`'s `.gitignore` |

### 5. Measured on 18 December, worth keeping

* **The partner portal publishes from `admin-deploy`.** `CLAUDE.md` says this
  could only be settled in the Netlify dashboard. It can be settled by
  measurement: the served body hashes to `3d20a08615ba4354`, which is
  `admin-deploy:partners/index.html`; `main`'s copy hashes to
  `82afa386a0355309` and is not what is served.
* **Edge functions on live.** `admin-api`, `auth-recover` and `team-admin`
  are deployed and enforcing auth. `billing` and `billing-webhook` answer 404
  on a running project, which **confirms** the `intentionally-undeployed`
  intent in `deploy.manifest.json`: an absent billing function is
  `CHECKOUT_LIVE` in its off position, working as designed. **Presence is not
  currency** — which revision of the three present functions is deployed is
  still unknown.
* **F40, fixed.** `release_status.js` reported the console `unverified` for a
  reason that could never clear, because the two components published from
  `admin-deploy` are stamped by a marker that only ever lands on `main`. It
  now falls back to comparing the served body with the blob on the branch
  that publishes it. A match is conclusive; a mismatch is reported as a
  question, because a host that post-processes HTML would change the bytes
  without anything being stale.
* **The service-worker console error on both portals is this browser pane**,
  not the sites: `app.thelabelboard.com`, an installed PWA that works on real
  phones, fails identically. Whether a real Chrome registers the console's
  service worker is unverified and is one check in a normal browser.

```
13 components: 4 current, 1 NOT RUNNING, 1 drifted, 5 unverified, 2 deliberately off
```

---

## 9 December 2026 — Phase 1 closure. **THE PLATFORM HAS NO DATABASE**

**Superseded by the 18 December section above for the database state: live is
running again, staging is not.** Everything else below stands and is kept
because it was measured.


Read this first and read it before anything else in this file.

### Both Supabase projects are paused (F35)

Measured four ways, with no credentials used:

```
eskubrbgbcbaejynjxvh.supabase.co   NXDOMAIN   (live)
pakxhimjhrcpqvtsqwqz.supabase.co   NXDOMAIN   (staging)
```

from this machine's resolver, from `dns.google` and from
`cloudflare-dns.com`, whose authority section names
`christina.ns.cloudflare.com` — authoritative for `supabase.co`. The
functions gateway is a wildcard and still resolves, so Supabase can be asked
directly, and for both refs it answers:

```
HTTP/1.1 540
sb-project-ref: eskubrbgbcbaejynjxvh
Project paused. Please unpause the project before proceeding.
```

Controls: a known-good project in the same account resolves and answers 401;
two invented refs answer NXDOMAIN and 400. A `fetch` from inside the
operator console, served locally, fails the same way from a third direction.

**`app.thelabelboard.com` was serving `layi-v87` throughout.** Current with
`main`, correctly deployed, pointed at a project that is not running. A
studio opening the app works from `localStorage` and syncs nothing. Sign-in
cannot complete. Neither can password recovery, which is a candidate cause
for the audit's F13 — a lead, not a conclusion, because whether the project
was already paused on the day recovery was tested needs the dashboard's own
history.

**What is needed, and only you can do it:** open the Supabase dashboard, look
at both projects, and send back four non-sensitive things for each — name,
ref, status word, region, plus the last migration filename the dashboard
lists. `STAGING_PLAN.md` §1 has the table of what each possible status means
and what happens next, including the case where the retention window has
passed and this becomes `RECOVERY.md` instead.

`release_status.js` now carries a fifth state, `NOT RUNNING`, because on the
first day it had network access it had no way to say the most important thing
it had just learned.

### Committed, not deployed

| What | Where | State |
|---|---|---|
| Phase 1 tooling, tests and docs | `main` `053e740`, 19 files | committed, **not pushed** |
| F29 dependency pin and SRI | `admin-deploy` `b197ec0`, 1 file, 12+/1- | committed, **not pushed** |

**Pushing `main` deploys.** `main` publishes `site/` and `web/`. `053e740`
does not touch `site/`, so the customer app's bytes are unchanged, but it
does add a comment and a `tlb-version` meta tag to `web/index.html`, so
pushing redeploys **thelabelboard.com**. Nothing a visitor sees changes.
Everything else in that commit is at the repository root or in
`supabase/tests/`, neither of which is published from any branch.

**Pushing `admin-deploy` deploys the console.** That is how the F29 fix
reaches production, and it is held because the authorisation was conditional
on the listed checks passing, and authentication cannot be exercised while
F35 stands.

### Prepared and unapplied

`supabase/migrations/20261209120000_the_seed_studios_say_what_they_make.sql`,
with `supabase/tests/f12_verify.mjs` at 24 of 24 and the whole offline suite
green with it in place. Uncommitted, deliberately, so that nobody can
`supabase db push` it by accident. Read `F12_PROPOSAL.md` first.

### New findings

| Id | | |
|---|---|---|
| **F35** | P0 | both Supabase projects paused. Above |
| **F36** | P2 | `admin-deploy`'s `.gitignore` does not exclude `PRODUCT_AUDIT.md` or `P2_FIELD_INVENTORY.md` and `main`'s does, with the reason written in: the audit describes open findings and this repository is public. On that branch both show as ordinary untracked files and `git add -A` would commit them. Two lines, and it belongs in the F30 reconciliation |
| **F37** | P3 | the seeded multi-studio fixture answers to three different names at once — `Seed Multi Studio` in `businesses`, `LAYI` in its settings blob, `Adé Atelier` from the presets — because September's rename moved the row and not the blob |
| **F38** | P2 | `audit_seed_drift.js` can never pass. Thirty-three catalogue ids are minted fresh on every generator run, so a file-to-file comparison reports drift after any correction, for ever. This is `audit_countdown`'s disease caught before it set in |

### Waiting on you, in order

1. **Unpause both Supabase projects**, or tell me what the dashboard says
   instead. Nothing below can start first.
2. **Push `main`?** `053e740` redeploys the marketing site with no visible
   change. One word.
3. **Push `admin-deploy`?** After 1, so authentication can actually be
   checked afterwards.
4. **The F12 migration**: apply on staging after 1, or leave prepared.
5. **F37, the fixture's name** — three options costed in `F12_PROPOSAL.md` §6.
6. **F38, what the drift gate should assert** — three options, same place. A
   gate that can never pass is a gate that gets switched off.

---

## 9 December 2026 — release infrastructure (Phase 1, committed as 053e740)

Authorised after an independent review of the audit archive. Written up in
`Downloads/Label Board audit/27 - Phase 1 handover.md`. **Committed the same
day as `053e740` on `main`, 19 files, and not pushed.** The closure section
above supersedes the "nothing is committed" note that stood here.

```
node release_status.js   # what is actually RUNNING, per component
node release.js          # 42 checks, all green, 438s
```

### The thing that was missing

`release.js` answers whether the code is correct. Nothing answered whether it
is running. **A successful front-end deployment says nothing about the
migrations or the Edge Functions**, and until now the repository held no way to
tell any of them apart. `release_status.js` reports eleven components with four
states that are never allowed to collapse into each other: current, DRIFT,
unverified **with the reason printed**, and off-by-intent. There is no
aggregate green.

`deploy.manifest.json` says what is supposed to be running and declares
intent, so `billing` and `billing-webhook` are never reported as drift.
`deploy.ledger.json` records what was actually deployed for the things HTTP
cannot ask. Record a deployment as you make it:

```
node release_status.js --record fn-auth-recover
```

### F29, P1 SECURITY — needs a decision

**The live operator console loads `@supabase/supabase-js@2` from a CDN with no
version pin and no integrity hash.** Read from the served bytes of
`admin.thelabelboard.com`. `main` fixed it on 28 October with a pinned
2.117.2 and an SRI hash, and the commit says why: this is the app an operator
signs into to reach every studio on the platform.

**It has never been deployed**, because the console publishes from
`admin-deploy`. Six weeks.

Not fixed here, because of **F30**: `main` has also blanked the subtitle
strings in both the console and the portal, so a merge or cherry-pick would
ship an unexamined change alongside the security fix. The two need separating
and that is Kayode's call.

Also settled by measurement, which CLAUDE.md said could not be done from the
repo: **the partner portal publishes from `admin-deploy` too.**

### Closed

| | |
|---|---|
| **F28** | `verify.js` printed SKIP for a missing gate script and still finished with ALL GATES GREEN and exit 0. Deleting any gate made the suite pass. Fixed, and `audit_gate_integrity.js` added |
| **F8** | the `security_invoker` mutation targeted `public.order_summary`, dropped on 4 October. Retargeted at `public.account_directory`. 5 of 5 caught |
| **F33** | the sabotages were LF and the migrations are CRLF in a fresh checkout, so three of five silently applied to nothing and it printed "skip". Now applied to an LF view and written back in the file's own convention |
| **F34** | started on a dirty migration, `mutation_check` cached the sabotage as the baseline and restored it, leaving a tenant-isolation hole in the tree with a clean diff. It now refuses to start and exits 2 |
| **F3** | the countdown gate went from 24 passed / 27 failed to **58 passed, 0 failed**. Arithmetic forced on in the sandbox, off switch asserted separately, one stale assertion handed back to `audit_web.js` |
| **F5** | corrected to two, not four. `audit_drill`, `audit_order_windows` and **`mutation_check`, which nothing ran at all**, are now in `release.js` |
| **F31** | the three front ends that carried no version marker now carry `<meta name="tlb-version">`, read over HTTP by `release_status.js` |
| **F32** | `DEPLOY.md` said "Twenty-three gates" for a suite of 60 and named two of the five Edge Functions |

### Detected, not fixed

**F12.** The generated seed migration has drifted from the trade presets:
**10 lines, one per test studio**, measured by the new `audit_seed_drift.js`.
Not fixed deliberately: the migration has already been applied, and the remedy
is a new migration, which needs approval.

### Still blocked

**Staging cannot be reached.** Two measured blockers: HTTPS to
`*.supabase.co` returns code 000 in 10ms, a sandbox block; and the Supabase
token is scoped to an organisation holding one unrelated project. So staging's
existence, health and **independence from production** are all unverified, and
production is not a substitute. `STAGING_PLAN.md` §1 has the two ways to clear
it; `ROLLBACK.md` is the per-component rollback.

### Waiting on Kayode

1. **F29**, given F30.
2. **Staging access**, either route.
3. **F12**, approve a new migration or accept the drift.
4. **Whether to commit.** Handover §7 proposes three separate releases; A is
   tooling only and touches nothing a browser sees.

## 8 December 2026 — comprehensive audit, nine deliverables (layi-v87)

A two-day audit of the whole platform. **Twenty-eight findings, four fixed and
deployed, three new gates.** Everything is written up in
`Downloads\Label Board audit\` (29 files) and packaged as
`Downloads\Label Board audit - 8 December 2026.zip`. Start with
`23 - Deliverable A, executive summary.md`.

### Fixed and deployed during the audit

| | | |
|---|---|---|
| v85 | `migrate()` stopped destroying unknown fields on every read | F10, gate 59 |
| v86 | one outstanding balance, not seven | F17, gate 60 |
| v87 | no reminder offered when nothing is owed | F18, gate 60 |

Also: v84 was found committed and never pushed, which is why a fix reported as
landed was not running. Pushed and verified.

### The finding that matters most

**F22. A commit is not a deployment, and this has now cost three times.**

There is no CI and no GitHub Actions. Netlify publishes static directories
only. `supabase functions deploy` appears **only in documentation**, so all
five edge functions reach production when somebody remembers a command and not
otherwise. `auth-recover` last changed on 5 October and whether that change is
deployed could not be determined.

Three findings in the audit are the same shape: v84 unpushed for ten days, the
seed migration drifting from the trade presets, and five edge functions outside
the release process entirely. Three mechanisms, one consequence: work
completed, committed, never running.

**This is phase 1 of the roadmap and it is alone there.** Every other item can
be marked done and be wrong until it is fixed.

### Open, P1

| | |
|---|---|
| **F23** | **password recovery does not work in production.** Confirmed failure. Cause undetermined between a stale `auth-recover` and email delivery. Application logic is correct, which is why F22 comes first |
| **F7** | no order cancellation; deleting an order strands its payments |
| **F9a** | an older client strips newer fields and syncs the loss back. Demonstrated with figures in `repro_f9a.mjs` |
| **F11** | an order cannot say which garment is for which person, and carries one measurement set for the whole order |
| **F13** | a negative quantity produces a negative order value, which flows into revenue |
| **F19** | a reprinted job sheet shows today's measurements, not the ones the garment was cut from |
| **F27** | `expire_finished_terms` is not scheduled. Before revenue only |

**F9a must be fixed before F11 and F19.** Adding fields to an order while an
older client still strips fields it does not recognise means building exactly
the payload F9a destroys.

### Open, P2 and P3

F12 seed migration drift · F14 revision conflicts cover orders and nothing
else · F15 and F16 and F6, which are one cause: role templates are hand-written
and carry 23 to 27 keys against 34 in `PERM_KEYS` · F20 twelve tap targets
under 44px · F24 haberdashery has no craft of its own (direction approved) ·
F25 `trial.html` promises a card flow nothing deployed can deliver · F26 no
self-service signup anywhere, `auth.signUp` appears nowhere in 17,811 lines ·
F5 four gates outside `verify.js` · F4 CLAUDE.md understates the app by ~10,000
lines · F3, F8, F21, F1.

### Disproved. Do not re-raise.

`deleteOrder` does not strand archived orders · the countdown gate is not a
broken clock · `mutation_check`'s missed mutation is not an isolation hole ·
`branchSwitch` and `allOrders` are not dead toggles · `tasks` is not denied to
manager, tailor or accountant, only to Client Relations · bridal is supported ·
the navigation is not emoji-based, 22 of 25 icons are drawn SVG.

### Commercial readiness

**Ready for closed beta today. Three items from a pilot. Seven from revenue.**

The product is in better shape than the route to it. Nobody can sign themselves
up, nobody can recover a password, and nobody can prove what is running. That
is the whole of the gap.

Nine competing products were found, seven Nigerian or West African. Not one
goes beyond invoicing and payment tracking. Every one of them has self-service
signup.

### Still outstanding, needs a staging project

31 of the 32 database harnesses were not run: the sandbox blocks every
`*.supabase.co` host, failing in 7ms. `rls_harness` ran and passed. Live sync
round trip, outbox HTTP, realtime, server-side conflicts, two-client concurrent
edits and F9a through the real sync path all need an isolated project.

### Still outstanding, LAYI import

**The real import has not been run.** `Downloads\Layi Studio import\` holds the
six files, a `READ ME FIRST.md` and `audit_layi_import.js` with 29 checks.
October and November records are untouched.

## 27 November 2026 — the other half of the books (layi-v84)

Both of the things v83's report said were missing.

### Not every pound that arrives is a sale

An outgoing transaction could say it was not a cost. An incoming one could not
say it was not a sale, so bank interest, a refund, money an owner puts in and a
transfer from their own other account were all revenue. It is why two rows of
Kayode's statement were left out of the import rather than overstate five weeks
of takings by NGN 10,691.22.

`books` now applies in both directions, with its own kinds for money arriving,
and an empty value still means a sale, so every receipt ever recorded keeps its
meaning.

**Twelve places count revenue and they all had to move together**, or a card
and its own drill-down disagree, which is the exact failure `check_sync` exists
to catch. The gate asserts the count: a thirteenth revenue view added without
the guard, or one of the twelve quietly reverted, turns it red.

The CASH views are deliberately untouched: the transaction feed, the
payment-method breakdown, anything scoped to one order. The money did arrive,
and a bank reconciliation that hides it is useless.

### What a job cost

An order's margin is its net less its cost lines, and **nothing could write a
cost line except typing it into the order form**. So a studio could import
three years of orders and every penny that ever left its account, and still
have no margin on a single job.

An eighth importer, **Costs against an order**. A row is one thing a job
consumed, matched by invoice reference, added where the order form writes.

Cost lines and bank transactions are two lenses and neither feeds the other:
the ledger is what left the account, the cost lines are what a job consumed.
The same payment in both is described twice, not counted twice, because nothing
sums them together. Amounts are in naira even when the order is not, because
`orderCost()` is in base currency and `orderProfit()` takes it off the converted
net.

**The bug that only idempotency testing finds.** `migrate(o)` rebuilds every
cost line on every read, into a fixed shape, so the imported reference was gone
before anything could see it and a second import added every cost again. The
gate caught it on the re-run check, not the first run. `migrate()` now carries
`ref` and `at`, and the production-run modal does too, since it rebuilt them as
well.

### The files

Six now. `4-money.csv` grew by the two receipts that can finally be described
honestly. `6-order-costs.csv` is new: the eight payments whose statement names a
production purpose. **Exactly one of them names its job** - "monogram for
wasola" - and that one is filled in. The other seven have an empty invoice
column on purpose, because nothing in the bank file says which fabric went into
which suit and his brief said not to guess from the date.

So NGN 1,857,792.25 of known cost still belongs to no job, and the report says
so rather than spreading it.

`audit_layi_import.js` is 29 checks now, still outside the repo with the import
files. The generic half is in `audit_import.js`, with invented data.

### Still open

- The 39 parked payments, NGN 3,742,082, and the one parked receipt.
- Seven cost payments waiting for an invoice number. "us delivery" on 19
  November is almost certainly invoice 313, the only order shipped to the
  United States, and was deliberately not written in.
- The NGN 50 difference on the closing balance.
- A non-sales receipt is only visible in the transaction feed and the
  payment-method view; there is no "Needs a decision" list for money in the way
  there is for money out.

## 27 November 2026 — bringing a real studio's history in (layi-v83)

Kayode asked for his own company's books to be loaded into the app: five
invoices, 21 garments, six payments and a 154-row bank statement covering
21 October to 26 November, with his own control figures to reconcile against.
Every one of those figures checked out against the file before anything was
built, which is the only reason the rest of this was worth doing.

He framed it as a data import and it was not one. The importers could not
express four things his data needed, and he had anticipated that: *"where the
application structure does not support a requested feature, explain the
limitation and propose an appropriate solution."*

### What was missing, found by reading the importers rather than guessing

**An invoice with more than one piece on it.** The orders importer built
`items:[{name,price}]` from each row, so a row was a whole order with exactly
one piece. That is a shop, not a tailor. A studio bringing its back catalogue
across had to choose between one order per invoice with the pieces lost, or
one order per piece with the invoice lost. Neither is its books.

**A second payment on an order.** `importOrderPayments()` writes one
transaction per order, out of the deposit column, and there was no other way
to attach money to an order at all. Abdulrahman paid in October and November;
recorded as one deposit that is one month of takings instead of two, and the
October/November split is most of what he wanted to see.

**A discount or a currency.** `webOrderToStudio` hardcoded `discount:0,
currency:'NGN', fx:1`. Three of his five invoices carry a discount and one is
in dollars, so four of the five would have imported with the wrong total. The
order MODEL has carried all three since the invoice work; only the import path
could not say them.

**An outflow that is not a cost.** `expenseCounts()` excluded a rejected
expense and one awaiting approval, and nothing else. Every other penny that
left the account was a business cost. In his five weeks that is NGN 2,293,401
of transfers to himself across 28 payments and NGN 1,266,086 of loan
movements: 62% of everything that left the bank, which would have put the
trading figure out by about NGN 3.5m. Not specific to him. Every owner-run
studio moves money between its own accounts.

### And one that was quietly destroying data

The finances importer's duplicate test was date + amount + label. A bank
statement has 48 VAT charges of NGN 0.75 and 46 stamp duties of NGN 50, and
several of each fall on the same day with identical wording. **Every one after
the first was discarded as a duplicate**, and the import reported them as
duplicates skipped, so it looked deliberate. A bank reference on the row makes
each one distinct; the test still catches a file imported twice, because the
references repeat too.

### The five changes

All generic, none bespoke to Layi, all backwards compatible:

1. Rows sharing an invoice reference are one order with many pieces. A file
   with one row per order is unchanged, because a reference that appears once
   makes an order with one piece at the same value as before.
2. `discount`, `currency`, `rate` and `qty` survive an import.
3. A seventh importer, **Payments received**, matching money to an invoice and
   ADDING to what it has been paid. Idempotent on reference + date + amount.
4. `books` on an outgoing transaction. Empty means a business cost, which is
   what every transaction ever written has, so nothing already on a device
   changes meaning. Expenses gains a **Needs a decision** panel and the expense
   editor asks "What was this".
5. The finances importer keeps the payee, the bank reference, the readable
   category and the books kind.

Two settled questions from him: widen the importers rather than force the data
into what existed, and park the transfers outside profit rather than guess.

### Proved against his own figures

`audit_layi_import.js` runs all five generated files through the app's own
importers in a stubbed DOM and checks 25 things: 5 clients, 5 orders from 22
lines, every invoice's value, discount, net, paid and outstanding, the
October/November split, the dollar order held at $700 and NGN 948,087, 101
costs at NGN 1,909,802.25, 39 parked at NGN 3,742,082.00, all 47 surviving VAT
charges present, and a second run adding nothing.

**That file and the five CSVs live in `Downloads\\Layi Studio import`, outside
the repo on purpose.** They carry clients' names, phone numbers and bank
references, and every folder here is either published to the web or pushed to
GitHub. `audit_import.js` carries the generic half of the same cover, with
invented data, and that is in the repo.

### What was deliberately not imported, and the honest reason

Six customer receipts, because they come in against their invoices and
importing both would double the revenue. Six reversal rows, net zero on cash
and profit. And two receipts the app cannot describe honestly: a NGN 10,000
transfer in and NGN 691.22 of bank interest. **Every incoming transaction
counts as revenue and there is no way to mark income as not-sales**, so
importing them would overstate takings by NGN 10,691.22. The same "what was
this" idea applied to money coming in is the obvious next piece.

### Still open on this

- **The 39 parked payments, NGN 3,742,082.** Only Kayode can say what they
  were. Until he does there is no true profit figure and the report says so
  twice.
- **No production cost is allocated to any order**, so order profitability is
  incomplete rather than zero. "monogram for wasola" on 6 November names its
  order outright and is the obvious first one.
- **The NGN 50 difference** between his printed closing balance and the file's
  own. No balancing entry was invented.
- Every order sits at the first production stage, because payment status and
  production status are separate and nothing was marked delivered for having
  been paid for.

## 26 November 2026 — the warning nobody could read (layi-v82)

*"This 'one thing not saved' needs taken care of, i want it removed from the
app completely."*

It was not one thing. `openModal` took **one** argument and five places called
it with two, so the second — the entire body of the modal — was thrown away.
Nothing threw, nothing logged, and each one still looked like a modal, because
the title renders and the ✕ is drawn by `openModal` itself.

What that cost, screen by screen:

| screen | what it showed | what it was meant to show |
|---|---|---|
| **1 change not saved** | one sentence | what did not save, why, and Try again |
| **Your studios** | one sentence | the studios, and a way to switch |
| **Changed in two places** | one sentence | the order, Keep mine, Keep the other one |
| Saving | one sentence | how many are still going up |
| Nothing to sort out | one sentence | the same sentence, so no loss |

So a Pro studio paying for five labels had no way to move between them, and an
order changed on two devices could not be resolved by anybody. Both have been
sitting there as long as the pill has.

The fix is the signature: a second argument is a body, and the first becomes
an escaped heading. All five screens come back at once and the other 89 calls
are untouched.

### The three reasons it was shouting

**It could not be cleared.** Once a queued write can never be accepted — a
studio somebody has left, an entry from a build that did not stamp the studio,
any refusal — "Try again" fails in the same second and the pill comes straight
back. There was no other button, so the warning was permanent. There is now
**Stop trying to send this**, per row, which asks first and names the thing.
Nothing on the device is deleted by it: every queued write is a copy of
something already saved locally. The screen says so, and says the part that
costs something — another device goes on showing the older version.

**Our crash reports were counted as their work.** A fault report is telemetry
queued on the studio's device. When the server refused one, the pill said "1
change not saved" and the row underneath read `fault:f_k3a9`. Nothing of
theirs was unsaved. The pill is the one thing in the app allowed to alarm
somebody, so a false alarm on it is worse than no pill at all. They are no
longer counted, and a refused one now leaves the queue instead of sitting
there for ever.

**Eleven of the seventeen synced keys had no name**, so a failure on any of
them printed `layi_dash_pots` at a studio.

### What was deliberately NOT removed

The pill itself, when a studio's own work really has not reached the server.
That is the silent data loss the whole outbox exists to end.

### The gate, and the gate's own bug

`audit_modal_body.js`, 25 checks, **wired into `verify.js`** (gate 58) because
this is a fix and not a trial. It runs the real `openModal` out of the shipped
file in a stubbed DOM, because two parameters prove nothing about what reaches
the screen.

Writing it turned up the reason this was invisible for so long. The first
version counted arguments against a **2 written in the gate**, and that version
passes on the broken build: the five callers were passing two, `openModal` was
taking one, and the gate agreed with the callers. It now reads `openModal`'s
own arity. Run against the pre-fix file it names all five lines.

Two scanner bugs worth remembering, both from walking this file as code:

- `replace(/\*\//g, ...)` style comment stripping removes an **odd** number of
  backticks here, because some comment markers live inside strings. From the
  first unbalanced one, a positional scanner reads markup as code. Comments
  are now blanked by the same walk that reads everything else.
- A regex literal is not division. One template builds an onclick containing
  `replace(/'/g,"\\'")`; read that slash as division and the apostrophe opens
  a string that never closes.

### Proved, not asserted

At 375px with a stuck entry planted: the pill appears, the modal lists
**Savings pots**, the server's words and "Waiting since 24/11/2026"; Stop
trying asks "Stop trying to send savings pots?", the queue empties, the pill
goes, the modal closes itself, and `layi_dash_pots` is still on the device
afterwards. A planted crash report leaves the pill hidden. The conflict
resolver renders its order and both buttons. Desktop at 1280 unchanged, no
console errors, an ordinary one-argument modal still 1,455 characters.

### One word for the thing: outlets

*"Rename the branch dropdown to outlets."*

The dropdown was the symptom. The app was using three words for one concept,
and one of those words already meant something else:

| word | meant | where |
|---|---|---|
| studio | an outlet of this business | All studios, Today across your studios, Which studio pays this |
| studio | a whole separate business | Your studios, in the More menu |
| branch | an outlet of this business | Branch, Branch report, Add branch |
| outlet | an outlet of this business | Branches & outlets, Branch / outlet name |

That collision is why a blank "Your studios" modal read as the branch
switcher being broken. It was not. The two things share a word.

So every user-visible name for an outlet is now "outlet", and "studio" means
one thing: the business. **No identifier changed.** `activeBranchView`,
`getBranches()`, `branchNames()`, the `branch` field on every record, the
branch-scope gates and `VIEW_SCOPE` keep the word they have, because renaming
a stored field is a data migration and was not what was asked.

**It took four passes, and that is the point worth keeping.** The first
searched for the spellings already seen and caught the dropdown. The second
worked from a list of every use of the word in the file with comments blanked,
and found a whole family nobody had looked at: the plan panel counts
`getBranches()` and called the answer "Studios". The third rendered every tab
and read the leaf nodes back out of the live DOM, which found the Settings
subtitle still saying "Type, team, branches, your pay" directly under a
heading that now said Outlets. The fourth found the ones that only exist
inside modals.

Each pass found things the one before it could not. A static search answers
"where is this spelling", and only rendering answers "what does a person see".

Also renamed, because it was lying in both directions: **"Studio load"** on
the capacity board is `totAct/totCap` over `staffInView()`, so on one outlet
it is that outlet's team and on All outlets it is everybody. "Outlet load"
would be wrong half the time. It is **"Team load"**.

**Four gates were asserting the old copy** and were updated: the first-run
question, the unplaced-records warning, the plan panel's usage row, and the
word in the tiers gate. In each case the test held the copy, so the test moved.

Deliberately not renamed, because they are a different axis: "In the studio"
(where a measurement was taken), "Studio" the sales channel (in person, beside
Website and WhatsApp), "Studio" the storage tier name, and "Today at the
studio" for a single-outlet label, which reads correctly.

**Two things left for Kayode.**

1. **The marketing site still says studios** for the same limit:
   `web/pricing.html` has "1 studio, up to 5 team logins" and "Up to 5
   studios", and `web/trial.html` has "Five studios, fifty logins". The
   numbers agree, so `audit_tiers` is green, but the word does not. That is a
   `web/` change and so a different chat.
2. **The example label's own outlet is called "Lagos studio"**, which puts the
   word back on screen in the demo. It is data a studio chooses rather than a
   label we write, so it was left alone.

### Still open

### And then the pill came off anyway

Having read the argument for keeping it: *"can we take off the '1 change not
saved' now?"*

So it is off. Precisely it: the RED state of the sync pill. The amber
"2 saving…" stays, because it clears itself and accuses nobody, and the
offline reassurance was never this element at all — `connPill` is separate
and untouched, which is why `audit_offline` never noticed.

**What it costs, written down because it is real.** When a studio's own work
cannot reach the server, nothing in the top bar says so any more. The queue is
unchanged: it still holds the work, still retries, still refuses to drop
anything. Nobody is told at the moment it happens.

So the fact stopped shouting rather than disappearing. It is one line in
Settings under "Your data, from the server", which is where somebody already
goes to ask what the server has, and it opens the same screen the pill opened.
It renders nothing when there is nothing. `SYNC_ALARM=true` puts the red pill
back and needs no other change.

`audit_simplicity` caught it immediately: 70 lines of prose against a ceiling
of 69, and its own rule is to say which and raise it in the same commit. It is
**consequence**, not story — one line of prose standing in for a permanent
alarm — so the line was cut from two sentences to one and the ceiling is 70.

Writing the gate for it walked straight into the hazard the same gate
documents thirty lines higher up: the first version of the check read the
comment-stripped source, and the lazy stripper ate the very line it was
looking for.

### Still unknown

**What is actually stuck on Kayode's device.** The Settings line now says so,
and **Copy the details** carries the kind, key, studio, time and the server's
words, with no payload. That is the thing to read before deciding whether
anything else is wrong — and it is now the only place that would say.

## 26 November 2026 — one thing per screen (layi-v81)

Three weeks of nothing, then Kayode came back rusty and asked for a catch-up
list before anything else. Nothing had moved since 4 November: v80 live, repo
clean, the drill-down still unjudged. The list is published as an artifact and
every claim on it was checked against the repository rather than recalled.

### The drawer takes the app's colour

*"Instead of the navigation bar or the sidebar being white, it can be a dark
navy, like it can be the colour of the app. This is for the light theme, not
the dark one."*

It reads the **accent**, not a hardcoded navy, so if a second accent is ever
added to the picker the drawer follows it. `applyAccent()` sets `--gold`
inline on `body` in white mode, so the value is captured as `--side-ground`
first: one rule cannot both read a custom property and redefine it.

Inside the drawer every **token** is redefined rather than every rule
overridden, so the brand, the group headings, the badges, the footer and the
avatar all follow with no second copy of their styles. `--gold` becomes a
light gold in there, because the accent cannot be both the ground and the
mark on it. The per-view icon hues are mid-tones chosen against white, so
they are lifted with a filter rather than replaced, which keeps the colour
coding.

The phone drawer IS that element, so this is the side drawer too. Dark theme
untouched, checked both ways.

### The order form as windows

*"Rather than having a long list that goes down the page, that just causes
unnecessary scrolling, we can have you click one thing, then it takes you to
a different window where you fill in the this, and then you're able to go back
to continue the other things. But while you're there, it saves what you
saved."*

He was asked two questions and answered *"do this"*, so both calls were made
here:

- **The tab bar goes** while you are inside the form. It already did: the form
  is a modal and the overlay covers the bar. Keeping it would mean a
  half-written order had to survive wandering off to another tab, which is a
  real feature and a much larger one.
- **Three deep and no further.** The order, a window, and whatever that window
  already opens inside itself.

| | before | after |
|---|---|---|
| New order, the first screen | 2,459px, 39 fields | **1,252px, 4 fields** |
| An item | part of that scroll | its own 1,013px window |
| Price and payment | 394px of the scroll | its own 625px window |

Eight rows on the first screen: the item, Price and payment, and the six
sections that were accordions.

**Why nothing is lost, which is the whole job.** Every move calls
`syncOrderDraft()` and then REBUILDS from `draft`. It never replays saved
markup. The modal stack's own `modalBack()` does replay markup, and markup
does not carry what somebody typed, so a lazier version of this would take you
into the price window, bring you back, and hand you an empty form.

Reading the form while one window is on screen is safe because
`syncOrderDraft()` guards **every single assignment** behind
`if(fv('f_x')!==undefined)` or `if(document.getElementById('f_x'))`. A field
that is not rendered keeps the value it had. That guard predates this feature
and is the reason the feature is small; `audit_order_windows.js` now treats it
as load-bearing rather than incidental.

Proved end to end rather than asserted: typed a client on the first screen, a
name and price in the item window, an amount paid and a date in the money
window, pressed Back twice and Save, and the saved order carried all five.

### On trial, both of them

`ORDER_WINDOWS=false` puts the order form back to one page on every device.
`DRILL_ON=false` still reverts the three drilled tabs. Neither
`audit_order_windows.js` (32 checks) nor `audit_drill.js` (28) is wired into
`verify.js`, on purpose: a gate for a trial would have to come out with the
trial. Wire both in once he keeps them.

### A mistake worth recording

A patch was written as `node -e` through bash and the shell ate `${...}` as
command substitution, corrupting the file; the script printed success and the
gates went red immediately after. `labelboard-heredoc-regex` already says never
to put a regex or a path through a heredoc. It now has to say the same about
`$` in a template literal. Recovered from the backup taken before the patch,
which is why that backup gets taken.

### Still open, unchanged

The whole of the 4 November list, plus the verdict on the drill-down, which is
now twenty-two days old and still the thing blocking what comes next.

## 4 November 2026 — the drill-down, on trial (layi-v80)

Kayode came back after clicking through the apps: *"i dont think we are ready
or even close ... lots of changes still need to be made, long endless
scrolls."* Measured every screen at 375px before touching anything. The
collapsing work was finished as a lever: Money has nine panels, all nine
already shut, and it was still 1,073px. What was left is the block of figure
cards on 18 of 23 screens and the rows under them.

He rejected the first proposal, which split one long form into sections, with
the right objection: *"this looks like you just divided everything under
different topics on the same topic."* What he wants is the LAYI shop's browse
flow: *"you click a categories then it takes you to a different screen ...
selecting the product opens up another with the products and details on it."*

### What shipped

Three tabs, phone only:

| Tab | Before | Hub | What level two is |
|---|---|---|---|
| Orders | 1,711px | **395** | being made / overdue / ready / delivered / all |
| Clients | 1,282px | **395** | owing / to follow up / ordered recently / all |
| Stock | 1,221px | **541** | the studio's own categories, running low, products |

Level three is the record modal that already existed, untouched.

**Level two is not a second list.** It sets the filter the view already has
(`ordersFilter`, `custFilter`, `supTab`) and lets the view render itself, so
branch scope, permissions, the money rules, sorting and search keep working
from one copy. That is what `audit_drill.js` mostly exists to hold.

**`ordersFilter` gained one key, `making`.** `active` means "not delivered",
which includes the ones finished and waiting, so tiles built on it showed 16
in progress out of 16 orders with 6 of those also counted as ready. Being
made + ready + delivered now equals the list.

**Money is deliberately untouched**, as the one tab to compare the pattern
against. The gate checks that absence so a later pass does not quietly drill
it before he has judged the three.

### Still open on this

- **His verdict, 5 November.** Keep, revert or modify. `DRILL_ON=false` in
  `site/layi_dashboard.html` reverts all three tabs in one line.
- **`audit_drill.js` is not wired into `verify.js`**, on purpose: the feature
  is on trial and a gate in the suite would have to come out with it. Wire it
  in if he keeps it.
- **Which tabs get it next.** Workroom, Products, Vendors, Team and Expenses
  have natural groupings. Rota, Attendance and the Audit trail do not, and
  forcing categories on them would be worse than the list.
- **Are the tiles the right ones.** Orders is split by state; it could be by
  branch, by the month something is due, or by who is making it. This is his
  call, not mine, and it is the first question to ask tomorrow.

### Found while measuring, not yet fixed

- **The order page is 1,939px with 14 tappable things**, two of which are the
  same thing: `Message` in the top bar and `Message client` further down.
- **Vendors is 2,359px**, the longest screen in the app, because it opens in
  Tiles on a phone. List is already built and is one line away from being the
  default under 680px.
- **The Face ID banner sits over the bottom tab bar** on every screen until
  it is dismissed.
- **Settings is 79 buttons.** The ten group rows are right; what is behind
  them is a wall.
- **Products is 1,939px with 14 buttons**, the same stack as Orders had.

### Corrected from the first report

I listed "+ New order asks whether you meant an invoice" as a defect. It is
not. He asked for it on 21 September and approved it the same day as *"2 doors
is okay"*, and the reason is in the code beside it. Left alone.

## 29 October 2026 — the story, swept rather than spotted (layi-v75)

Standing instruction from Kayode, recorded in memory as
`labelboard-sweep-everywhere`: *"we made some corrections yesterday only for me
to see them in other places."* One complaint is one PATTERN, not one screen.
Sweep the whole codebase, list every hit, fix all of them, show the list, and
never say done without green gates and a rendered test.

### Done

- **Every line of prose in the app was inventoried**, not grepped for: 130
  across 65 screens. The sweep script itself had the bug it was written to
  catch — it matched text up to the first `<`, so any hint containing a `<b>`
  read as four words and was dropped, which hid the QC modal. Fixed, then
  re-run.
- **The rule applied to all 130**, so the next person applies the same one:
  CUT narration (how the app works, that it works, a restatement of what is
  already on screen); KEEP consequence (what a control does when pressed,
  what a figure counts); KEEP empty states.
- **Thirteen lines cut**, eleven of them kept out: the order timeline's
  footnote and its empty state, the correspondence list, the batch order form,
  the per-item modal and its subtitle, the import screen's first sentence, the
  branch form, the feedback form, the payslip list, the measurement source
  field, the run modal's definition, and a roadmap promise on the campaign
  screen.
- **Two went back**, shorter, because gates require them: `audit_runs` wants
  the run screen to say what a run is and that there is no client,
  `audit_pieces` wants the per-item screen to say why two pieces sit at
  different stages. Both name a concept the reader has never met, which the
  no-story rule does not cover. Kayode can overrule and the gate assertions
  come out with it.
- **`audit_simplicity` section 5, NO NARRATION.** Names all thirteen cut
  phrases so an old block cannot restore them, re-asserts the two that stayed,
  and RATCHETS the total at 113 (measured 111, comments stripped). Drift is the
  failure mode here: nobody adds story on purpose, it arrives one helpful
  sentence at a time. Raise the ceiling in the same commit and say why.
  Mutation-drilled.
- **Every changed screen was rendered at 375px and read back**, not grepped.
  Ten screens clean, and the two kept lines confirmed still present. The first
  pass of that test proved nothing, because the fresh browser profile had no
  signed-in user so `currentRole()` was null and half the modals never opened.
  Re-run as an owner.
- **Checked the other three apps.** `admin/`, `partners/` and `web/` use none
  of these classes, and none of the cut phrases survive anywhere in the repo.

### Every remaining page, and the bug that made v77 a lie (layi-v79)

**`makeSettingsCollapsible` and `collapsePhonePanels` ran only from
`renderAll()`, which fires at load — before Settings groups its 23 panels and
before Expenses builds its approval panel.** The guard inside returned early
and nothing called it again. **Settings in v77 shipped not collapsing at all on
a real phone.** It measured as ten rows only because the probe called the
function by hand afterwards. Both passes now also run at the END of `go()`,
after the view has built itself, and the gate holds that.

That is the second time in two days that forcing state in a probe hid the
truth. The first was signing in as nobody and reading an empty permission set.
A measurement that works because the harness helped it is not a measurement.

### The remaining pages, measured at 375px then fixed

| Page | Before | After | |
|---|---|---|---|
| Home (activity) | 2,253px / 9 panels | **674** | 8 shut |
| Expenses | 1,421 / 3 | **1,068** | 2 shut, list open |
| Pots | 1,683 / 2 | **1,575** | summary shut, list open |
| Logistics | 927 / 2 | **733** | courier shut |
| Marketing | 840 / 2 | **703** | history shut, segments open |
| Team | 575 / 2 | **503** | announcements shut |
| Settings | (never worked) | **225** | now actually collapses |

**The rule, written down:** collapse a page's non-primary panels when they come
to 150px or more. Below that the gain is noise and the tap is a cost.

**Left alone on purpose, and the gate checks each absence:**

- **one panel that IS the list** — clients, orders, products, sales, audit,
  companylog, leave, invoices. A shut list is a page with nothing on it.
- **under the 150px line** — attendance (112px), payroll (123px).
- **a panel with no heading** — rota, which would collapse to a blank row.

### Two conflicts the measurement found, neither visible in the markup

- **Needs Attention already carries `toggleAttn()` on its head.** Wiring it
  would have overwritten that handler with `togglePanel`. It is skipped, and
  the gate names it.
- **Sales by category, Money in by channel and Branches each drill from the
  `<h3>`.** Making the whole head a toggle fires both on one tap. Where a
  title already does something, only the chevron toggles, and the chevron stops
  the event so it never double-fires.

Both proved by clicking: the drill title still drills, the chevron opens the
panel to 424px of content, a plain head still toggles on a tap anywhere, and no
page anywhere shows a blank collapsed row.

### The same pass on Production, Money and Clients (layi-v78)

Measured at 375px **before** changing anything, because guessing which page is
long is how three earlier passes went wrong:

| Page | Panels before | After | |
|---|---|---|---|
| Money | 2,868px, nine panels | **697px** | every panel shut; the four cards are the page |
| Production | 1,970px | **967px** | Pipeline shut, Workroom focus stays open |
| Clients | 1,115px, one panel | **1,115px** | left alone: that panel IS the client list |

- **Clients is deliberately untouched, and the gate checks that absence.** A
  pass that "does every page" and pads the one that was already fine is the
  same dishonesty as one that skips the page that was not.
- **`collapseViewPanels(viewId, keepOpen)`** generalises the Settings answer:
  a panel becomes a title row that opens on a tap, except the ones named as
  being the page itself. Panels already wired by hand in the markup
  (Outstanding Balances, Transactions) are not re-wrapped, only re-defaulted.
  Once somebody taps a panel, `data-tog` stops the code deciding for them.
- **A shut row is a title, its button and a chevron.** Three things were making
  shut rows 150-200px instead of 74: the running count in the head (hidden
  while shut — it is the same figure that is inside), `.dash-panel`'s
  `min-height:200px` reserving room for a chart that is not being drawn, and
  Profit & Loss's period toggle, a control for content that is not on screen.
  That last one needed `!important`, because the seg carries an inline
  `display:flex`.
- **The button stays.** "+ Log payment" is why somebody opens the Money tab,
  and burying a primary action one tap deeper to win 40px is a trade nobody
  asked for.
- **Both new CSS rules sit below `.dash-panel`**, not in the phone block at
  ~760, which would have lost on document order. That is
  `labelboard-media-query-order`, and it had already cost one cycle earlier the
  same day.
- **Proved by opening all nine Money panels** and confirming each one grows to
  real content: 74 to 285, 585, 200, 367, 213, 825, 247, 770 and 1,404px.
- **Seven new static checks** in `audit_simplicity`, mutation-drilled three
  ways.

### And then Settings itself (layi-v77)

*"not just those, take off every explanation and note away from settings, the
titles are already self explanatory... i dont want to scare or bore people, i
want even someone unlettered to be able to use the app without having to deal
with long scrolling."*

- **The second family found.** `page-sub` is a different class on a different
  element, and the hint sweep never looked at it. That is why three paragraphs
  survived a sweep that claimed to be complete and were photographed the next
  morning. **36 static page-sub lines removed** across six views, 33 of them in
  Settings. The 29 that carry an id are left: they are filled at runtime with a
  count, a date or a period.
- **Settings is now ten rows.** Seven groups with icons and a three-word label
  of what is inside, then Your data, Closing and About. It was 27 stacked
  panels, roughly twenty phone screens to reach one switch.
- **Three ordering bugs found by rendering it, none findable by reading code:**
  the per-panel collapse I added first put a second chevron inside groups that
  already had one, which is two taps for one switch and the exact repetition he
  asked me to remove; `#setGroups` is built at runtime so panels were wired
  before they moved into it; and `#setGroups` is appended, so Settings opened on
  **Closing** and **About** rather than on the groups. All three fixed, the
  middle one from both directions (wait for the move, and unwire anything that
  slipped through).
- **On a phone every group starts closed.** On a desktop the first stays open.
- **The ratchet now counts page-sub too, and has no slack left.** It was 71
  against 69 shipped, and two is exactly how many sentences can be added before
  anybody notices. It is 69 against 69. Five new static checks hold the Settings
  shape. Mutation-drilled: adding one paragraph back, and breaking the
  ordering, both turn it red.

### Open from this pass

- **The red "N changes not saved" pill is real, not decoration.** It means a
  change on that device failed to reach the server eight times and stopped
  retrying. Tapping it names what failed, shows the server's reason and offers
  Try again. **Kayode to tap it once and say what it names** — if it is a
  persistent failure it is a bug worth finding, and it should not be hidden
  either way.
- **Other pages are not yet shortened.** Only Settings was restructured. The
  dashboard and Orders were capped to four cards on 28 October; Production,
  Money, Clients and the rest have not been looked at for length.

### Then, the same day: the field hints too (layi-v76)

*"this is like the biggest for me, please take them off."*

- **64 removed across 24 screens**: the whole Settings view, the setup wizard,
  payroll setup, the staff record, the user/login form, bills, supply items,
  products, notification settings, the studio switcher, My Work, the storage
  meter and the rest. Done as a nesting-aware scan from each `class="sd"` to its
  matching close, not 45 hand-written anchors, because a hand-written anchor list
  is how the last three sweeps missed things. Only the markup inside the
  surrounding quotes is removed, so a hint inside a string concatenation leaves
  `''` behind and the expression still parses.
- **25 kept**, each named in the script with its reason: what a control DOES
  (a money one, an irreversible one, a consent one) or what a figure COUNTS.
  Three of those were caught by reading the list rather than trusting the class:
  the offline photo queue, the expected-materials line and the next-plan
  description all wear the hint class and are status, data and content.
- **Four gates went red and all four were read before anything was touched.**
  `audit_fabric` twice and `audit_method` were right: the client-own-cloth
  warning and the shelf-piece chip are a warning before an irreversible act and
  feedback on a choice, not descriptions of a field. Both restored.
  `audit_first_run` was asserting the hint under the name question rather than
  the question itself, so that one assertion came out with its reason written in
  beside the one that stays.
- **Prose shipped: 111 to 69.** The `audit_simplicity` ratchet is retightened
  to 71.
- **Every config form rendered at 375px and read back**: setup wizard, user
  form, bill, supply, order form, post update, Settings itself. No empty hint
  wrappers introduced; the two that render empty in the order form are
  conditional notes that predate this pass.

### Open from this pass

- **Settings still carries three `.page-sub` paragraphs**, 91 words in total,
  above Download everything, Close the studio and Diagnostics. Each sits over a
  destructive or support action, which is why they survived the rule.
  **Kayode to rule on these three.**

### Open


- **~45 field hints in Settings and the setup wizard** are untouched. They are
  the "Leave this off if it is just you" kind: not on a working screen, read
  once while a studio is being set up. **Kayode's call** whether they go too.
- **The black haze at the top of the phone** still needs the home-screen icon
  removed and re-added. The fix is live; iOS keeps the status-bar setting it
  had at install.
- **The Today strip** is four more dashboard cards, multi-branch only, so he
  has never seen it. Not capped.
- **A second owner per studio** — blocker is `team-admin`'s
  `['manager','staff','viewer']` allow-list.

## 28 October 2026 — cutting the phone down (layi-v74)

The second pass over the same five screenshots, plus eight more taken from the
deployed build. "Generally the mobile version is overwhelming to use, easy
usage is what will make the app sell." Three of these had been asked for
before and not done.

### Done

- **Four cards, not nine.** Every stat grid stops at four on a phone and grows
  a "Show N more" line (`capStatGrids`); a grid that only ever holds four never
  grows one, so nothing is hidden that was not already there. On Orders,
  Outstanding was fifth of six and would have been the one cut, so it swapped
  places with Order Value — which is the dashboard's Revenue card under another
  name. On the dashboard the five mini cards come off the phone entirely and
  the hero drops from a 150px block to a 90px band.
- **Sizes.** Panel, button, page title, card padding and the serif figures all
  come down again on a phone.
- **Zoom off.** `user-scalable=no` is back in the viewport and
  `touch-action:manipulation` kills the double-tap. The 16px rule on every text
  control stays, so a browser tab still does not zoom when you type.
- **The invoice is its own page.** Tapping a row in Invoices opens the invoice,
  not the order. The preview is taller (64vh), has an **Edit** button, and has
  lost the foot that offered the order page as its way out.
- **Four controls doing one job.** Every modal foot's Close — and its Back when
  the top bar already has one — is removed at render time by
  `dedupeModalFoot`; a foot left holding nothing but a spacer goes with it.
  Only an exact `closeModal()` is touched, so a Close that also navigates stays.
- **The order page is four buttons.** Message · Job sheet · Post update · Edit.
  Invoice and Receipt moved to the order's **Payments** tab (an order raised
  straight as an order was never in the Invoices tab, so deleting the button
  outright would have left it with no way to be invoiced); Quality check moved
  under Post update. **Duplicate is gone altogether** — not moved: "why do i
  want to duplicate an order, that could give chances for fraud, i dont want it."
  The function went with the button, and `audit_order_split` now checks for its
  ABSENCE so nobody re-adds it quietly.
- **The story, again.** The action banner is now the fact and the button —
  "Quoted ₦440,000, waiting on them" · [Confirm order] — with the generic
  heading and the second sentence gone. The receipt's note went with them.
- **PART EIGHT of `audit_invoice`** holds all of it: 321 checks, mutation-drilled
  four ways.

### Open from this pass

- **The black haze at the top of the phone.** The cause was fixed this morning
  (`apple-mobile-web-app-status-bar-style` handed back to iOS) and the live file
  carries it, but an **installed** home-screen app keeps the value it was
  installed with. It needs the icon removed and re-added. The topbar also gained
  9px of clearance as a belt. **Waiting on Kayode to reinstall and confirm.**
- **The Today strip** is four more cards on the dashboard, but only for a
  multi-branch studio, so Kayode has never seen it. Not capped. Say if it should
  be.
- **Settings still carries ~100 lines of field hints.** Every `.sd` left in the
  app is one, and they are what a new studio reads while setting up. Not cut.
  Say if they should go too.
- **A second owner per studio** — unchanged from below, and the real blocker is
  `team-admin`'s `['manager','staff','viewer']` allow-list.

## 28 October 2026 — the phone pass, and invoicing rebuilt

Five screenshots from a phone, worked through in order. Nothing deployed: the
instruction was "don't deploy till we finish", and it still stands. Six commits
held on `main`.

### Done

- **The words.** client (not customer), item (not piece), invoice (not quote),
  across the app, the console, the portal and the marketing site. `garment`
  survives only as the garments craft's own word. Storage keys, `o.quoted`,
  `isQuote()`, `getCustomers()` and the `customers` table are untouched: they
  are the record, not the wording. Five gate assertions moved WITH the
  vocabulary rather than being deleted, each still proving the same behaviour.
- **The copy sweep.** 239 static subtitles inventoried, 116 of them real
  sentences. 14 deleted and 2 shortened in the app, 17 in the console, 6 in the
  portal. Nine kept on purpose and listed with reasons in the sweep script, so
  the next pass does not take them: consent lines, lines explaining an absence,
  and empty states that ARE the content.
- **The invoice document**, rebuilt against LAYI invoice #311. Five columns
  (Item, Price, Qty, Disc., Amount) with the discount column appearing only
  when something is discounted. "Included in this set" per item. The courier
  block off, the delivery FEE kept. Photographs two to a row with captions
  instead of one per page. The studio's own colour on the top rule, the Bill to
  band and the table head. Logo top right on a phone, email under the phone
  number.
- **Invoices as a tab**, with the rota's segmented control, four filter buttons
  carrying their own counts, and a New invoice button on the Orders screen
  beside New order. An invoice lives there until it is confirmed and
  `renderOrders` leaves quotes out, which is why a green "paid" can no longer
  sit over something nobody has seen.
- **`sentAt`**, set by whichever of print / WhatsApp / email / copy happens
  first, never moved by the second. The preview now opens when a new invoice is
  saved.
- **Delivery on the invoice form.** The document could print the fee; the form
  had no field to set one. Found by checking the claim rather than repeating it.
- **The phone**, from the earlier batch: KPI cards 118px to 82px at 375pt, the
  status bar handed back to iOS, the modal no longer jumping when a row is
  added, the sort control no longer splitting across two lines.

### Measured, not assumed

Five columns is one more than the four that did not fit 360px in September.
Measured in a browser at 320, 360 and 414: the table was 25px wider than the
sheet at 320 and pushed the page sideways, because the item cell's longest word
and its thumbnail could not be squeezed. Breaking the word and dropping the
thumbnail to 30px fixes it; the table now lands at exactly the container width
at all three widths. **No gate that runs in node can see this.** Re-measure
after any change to that table.

### Still open

- **A second owner per studio** (S). All nine studios have exactly one owner
  and nobody else. The database already refuses to remove or demote the last
  owner and tells you to appoint another, which the product cannot do. Wanted
  before the first pilot.
- **`RESEND_API_KEY` is on staging, never production.** The real password-reset
  test and its delivery ID are blocked on it. Four independent checks say none
  of the three stated production changes landed.
- **Leaked-password protection** — a dashboard toggle, not something a session
  can set.
- **The B10 release sequence** — migration approval, then DB, then team-admin,
  then the app. Needs a second email address to accept a live invitation.
- **PDF.** Decided 28 October: keep the print sheet, which saves to Files on
  iOS and Android. Revisit only if the extra tap becomes annoying in practice;
  a real one-tap download means a ~300KB library with an integrity hash in an
  app that has one pinned dependency and no build step.

### Worth doing, not asked for

- An invoice preview with no signature should offer a one-tap **Add your
  signature** instead of printing a bare dotted line. Nothing is broken —
  `audit_invoice` proves the signature prints when uploaded and does not when
  it is not — but a studio that has never opened Settings has no way to learn
  that from the screen where it matters.
- The Photos field on the invoice form sits under the price where nobody looks,
  which is the whole reason the first invoices came out with no pictures.


## 5 October 2026 — the launch checklist, and a gate that read the wrong file

`LAUNCH_CHECKLIST.md` is the agreed definition of launch-ready: twelve
blockers, each one qualifying only if it loses data, leaks data, gets money
wrong, or claims something that does not work. It is now **kept current as
items close** — status, the release it shipped in, and how it was verified —
rather than being a snapshot of one afternoon.

Steps 0 to 3 of the agreed programme are done and the work stopped at the
review point.

### B3, security headers: closed, and the way it closed is the lesson

The customer app had no security headers at all — no CSP, no
X-Frame-Options, no Referrer-Policy — while the admin console, the partner
portal and the marketing site all had theirs. It is the only one of the four
holding clients' names, addresses, phone numbers, measurements and
photographs.

**`layi-v71` shipped the headers into a `netlify.toml` the live site does
not read, the gate read that same file, reported 35 green, and the deploy
changed nothing a browser could see.** `APP_VERSION` and the service worker
on `app.thelabelboard.com` both read `layi-v71`; the live response carried
HSTS and not one other header.

Every app folder's `netlify.toml` says `publish = "."`, which only resolves
when the Netlify site has a base directory set, **so each of the four sites
reads its own folder's file and the root one is never read.** The live
responses had been saying so all along and were not checked until after the
deploy: `thelabelboard.com` serves `web/netlify.toml`'s `SAMEORIGIN` and
`strict-origin-when-cross-origin` rather than the root file's `DENY` and
`no-referrer`, and the portal serves `partners/netlify.toml`'s.

Fixed in `eb80c86`: the block lives in `site/netlify.toml`, the root copy is
kept as a mirror because that is the copy the docs describe and a merge from
`admin-deploy` could bring either forward, and **`audit_headers.js` now
reads the file that ships and fails if the two copies disagree.** 35 checks
to 39.

**This puts a question mark over the `admin-deploy` merge warning** in
`CLAUDE.md` and in both copies of `netlify.toml`, which says a clean merge
would make the customer app's site serve the operator console to every
studio. If the root file is never read, that cannot happen the way it is
written. **Settle it from the Netlify dashboard rather than from another
guess** — which is the same instruction `CLAUDE.md` already gives about this
very paragraph, and which was not followed.

What the policy buys and does not: `script-src` carries `'unsafe-inline'`
because the app has roughly 691 inline handler attributes and a nonce cannot
cover an attribute, so it does **not** stop injected inline script. It does
stop framing, and `connect-src` stops an injected script posting a studio's
client list anywhere of its choosing. Verified live after the deploy: all
five headers served, **service worker still activated**, 48 font faces,
SheetJS 0.18.5 on demand with its SRI hash, `data:` images, Supabase
reachable, `publickey-credentials-get` still allowed, and a cross-origin
`fetch` refused. `frame-src 'none'` costs nothing: the app has **zero**
iframes and the video room is a `meet.jit.si` link in a new tab.

**Not yet closed by observation: one real print from a phone.** Invoices,
receipts and payslips `document.write` into an `about:blank` window, which
inherits the policy. It cannot be driven in the browser pane, which blocks
pop-ups, so it was established by reading `invoiceInner` and `payslipInner`
for every URL and `src` shape — `data:` URLs and signed `supabase.co` URLs,
both allowed, no script, font or stylesheet in it to refuse. Solid, but read
rather than seen.

### B6, password reset: it has never worked, and the failure looks like success

Listed in the audit as "unverified". Having looked, it is worse.
`auth-recover` does not use Supabase SMTP — it posts to the **Resend HTTP
API** — and **when `RESEND_API_KEY` is unset it returns success to the
caller and sends nothing.** The studio is told to check their inbox and no
mail was ever attempted.

The live project records **one** reset ever requested, on 13 September, and
**zero** confirmation emails ever sent. The function now live was deployed
29 September, so nothing has gone through today's path even once.

Resend's free tier is 3,000 a month with a hard cap of 100 a day, far beyond
an invite-only pilot, so nothing needs buying. The domain needs verifying,
the key needs setting, and **`auth-recover` needs to stop reporting success
when it cannot send** — that last part is the only engineering in it, and it
is unbuilt.

This gates invitations as well as reset, so it belongs before the
team-invitation work.

### B11, Face ID: cause confirmed, and the cheap fix does not exist

`git log -S` dates `localLoginAllowed()` and the `biometricUnlock` guard to
`e0273d6`, 29 September, which shipped as **layi-v62**, with **layi-v61**
live immediately before. So it worked through v61 and has been dead on the
live app since v62.

**The old one never unlocked a session.** It looked up a **local account** in
`getUsers()` and set `currentUser` directly, with no Supabase session
anywhere — which is exactly why the v62 credential fix killed it. It rode
the same local-account path as username/PIN sign-in. Collateral damage, not
a biometric regression. Signing out is not what breaks it; it is broken for
everyone.

**And there is nowhere to put an honest button.** The app auto-enters from a
stored session, so a returning signed-in user never sees the login screen
the unlock button lives on. Making the promise true needs a **lock screen
over the already-restored session** — a new boot state. Get it wrong and a
studio cannot reach its own records, which is worse than the current
dishonesty, so **none of step 3(b) shipped with the header release** and
that was deliberate.

Passkeys are available and real: `signInWithPasskey()` and
`registerPasskey()`, experimental, explicit client opt-in, supabase-js
**2.105.0 or newer** (the app loads a floating `@2` from jsdelivr **with no
SRI hash**, worth pinning on its own merits), and three project settings.
**The RP ID must be `app.thelabelboard.com` and is chosen once** — changing
it invalidates every enrolled passkey, and the bare domain would let the
marketing site share the credential.

Recommendation on the record: hide it in the next release, then build
passkeys rather than the lock screen. The lock screen costs nearly as much
and still asks for a password after every sign-out, which is the thing
Kayode noticed.

### Step 0, and what the probe actually proves

The checklist now separates findings **verified by running something** from
findings **verified by reading code**, because those are not the same claim.
Twelve ran; seven were read, and all seven are of the form "this function
has no call site" or "this flag is false", which no query can answer.

`tools/money_role_probe.js` re-run for real: **77 checks, 0 failed**, five
real staging sessions asking PostgREST with no app in the line. Owner and
accountant reach a margin; head production, staff and viewer cannot, and not
because a field was blanked — margin needs `money` and `seeCost` and no role
can assemble it from one half. An embedded read does not carry a refused
table in on a permitted one, and a zero-row `PATCH` is checked by re-reading
the figures rather than by trusting the 204.

The one thing it does not prove is that any of it is reachable: five roles
enforced at the API and no way to give anybody a second account.

### Waiting on Kayode, not on work

1. **Leaked-password protection** — confirmed available on Pro and still
   off, re-read 5 October. One toggle on production Auth, left alone on
   purpose.
2. **`RESEND_API_KEY` on production, and the verified sending domain.**
3. **Which of the three biometric options** — hide, lock screen, passkeys.

### Still to do on the programme

Steps 4 to 6 and B4 are untouched: team-invitation design, then the sync
blob problem with material cost, then the channel, the recipes and the two
method lists, with the privacy and DPA documents running alongside.
`20261005120000_a_material_cost_is_a_see_cost_thing.sql` remains
**committed and applied nowhere**, waiting for the step 5 review.

## 5 October 2026 — what the client pays is a permission too

P2 took the costs, the commissions and the contact details out of the order
document. It left the things the client pays exactly where they were. Measured
on production, all 56 orders: `doc.value`, `doc.discount`, `doc.paid`,
`doc.outfits[].price`, `doc.saleItems[].unitPrice`, `doc.delivery.fee` and
`doc.potContribs[].amount` — every one readable by anybody who could open
Orders. `orders.total` held the selling price a second time, in a plain column.
And `public.order_summary`, a `security_invoker` view granted to every login,
published it a third time; no file in this repository read it.

The role model had said otherwise for months — `headprod` has `orders` and not
`money`, `staff` has `money` and not `receivables` — so this was never a
product question. Both keys were honestly marked `ui_only` in the catalogue.

**Two more satellites, the shape `order_costs` already is:**

| | holds | read | write |
|---|---|---|---|
| `order_pricing` | value, discount, line prices, delivery fee | `money` | `money` + `orders.edit` |
| `order_settlement` | paid, pot contributions | `receivables` | `finance.record_payment` |

`orders.total` is dropped, `order_summary` with it, and `order_items.price`
moved from `in_scope` to `money`. `money` and `receivables` are now recorded as
`database` in the catalogue, because they are.

**Balance and margin are protected by their inputs, not by a field.** Balance
is value − discount − paid, so it needs both `money` and `receivables`. Margin
needs `money` and `seeCost`. Nothing had to be written to enforce either; it
falls out of the split. `seeProfit` therefore stays `ui_only` and the
catalogue comment says why.

**A withheld figure is not zero.** Every money formatter read
`fmtNum(n||0)`, so a price the server withholds would have printed as ₦0 — a
confident wrong number on the screen where somebody decides whether an order
has been paid for. All five now tell absent from zero; the one place the
figure IS the answer says *Not shown · what an order sells for is not part of
your role*. `audit_withheld_money.js` is the gate.

**Two prices for one order stops the migration.** `doc.value` and
`orders.total` agreed on all 56 production orders, ₦8,954,600 both sides.
Staging had two that did not — fixture rows with the price in `doc.total` —
and the guard caught them. Choosing between two prices is not a migration's
decision.

**The accountant is the fifth role we ship.** Eight production studios had one
and the ninth had none; seven held eleven permissions and one held fifteen; no
studio held anything outside the set the app ships. A seeding difference, not a
customisation. It is a system role now, on the `staff` tier, with `receivables`
explicit rather than inherited from a fallback — and the backfill still refuses
to take over an accountant a studio has changed, because promoting it would
stop its owner deleting it.

`node release.js` is **31 offline, 43 with `--staging`**.

### Both of yesterday's open questions are closed

**A version 3 backup restores safely.** `app.import_studio` reads the file's
`_version` and, below 4, copies `doc.value`/`doc.paid` into `order_pricing`
and `order_settlement` with the release's own helpers and then strips them
with `app.order_doc_without_secrets` — all while the user triggers are still
off, so no revision is bumped. `restore_harness` builds a genuine version 3
file from the version 4 one, purges the studio and restores it through the
real path, then checks the price, the discount, what had been paid, the
order count, the identifiers one by one, the outstanding balance, that the
documents carry none of it any more, and that the walls are up on what came
back. Its fixture now carries a discount and a part payment on purpose,
because a fixture where both are zero cannot tell a carry-forward that works
from one that writes nothing.

**The accountant can see the orders it reconciles.** `orders` was confirmed
to be the read key and nothing else — `orders_select` asks for it,
`orders_insert`/`orders_update` ask for `orders.edit`, `orders_delete` asks
for `del` — so it was granted to the role we ship, additively, and the eight
custom accountant roles were left alone. It gained no `orders.edit`, no
`del`, no `update`, no production or team or settings or billing authority,
and the migration raises if it ever does.

The app was the other half. It gated New Order, Edit, Duplicate and
`setSatisfaction` on `can('orders')` — the read key — so **every `viewer` in
all nine studios has been shown buttons the server refuses**, with a failed
save and a retrying outbox entry and nothing to explain it. Those four now
ask for `orders.edit`. One per-outfit price was behind `can('orders')` too
and now asks for `money`. `audit_order_split` holds all of it.

Remediation is closed with this release. What follows is product work.

## 5 October 2026 — a status check, and four small corrections

`STATUS_PHASE1_CHECK.md` is the read-only answer to what already exists for
the five Phase 1 items, taken from the code and the live database rather than
from screen labels. Two findings worth repeating here:

**The recipe feature is unreachable, not partly built.**
`applyRecipesToOrder()` is written and correct and **nothing calls it**. The
slot where its button belongs is `${recipesExist()?``:''}` — an empty template
that renders nothing whichever way the test goes, and it has been that way
since the first commit. Recipes can be entered in Settings and can never
reach an order by any route. There is also no variance calculation anywhere in
the app for materials; the only "Variance" is attendance hours against an
eight-hour day.

**Margin is overstated on every bespoke order that consumed materials.**
Stock really comes off the shelf when an order is saved, and a movement is
logged against the order reference, but **no cost follows it onto the job**.
The typed cost list beside the stock picker is the only material cost an order
has. Shop sales do it properly — they copy the product's cost onto the line at
the moment of sale — so the capability exists and has never been extended to
materials. The materials' money is not lost: it is booked as a purchase
expense against the studio when the stock is received.

And one question for Phase 1 that decides whether it contains a migration:
**is a material's cost price a `seeCost` thing?** The materials blob is behind
the `supplies` permission and a blob is all-or-nothing, so anyone who may see
stock sees the unit cost. If that must sit behind `seeCost` as an order's cost
now does, materials have to become rows with a satellite, exactly as the order
money did in v68. If not, Phase 1 can be done inside the current blobs.

**Released as layi-v70**, four corrections, no behaviour beyond them:
the Backup panel no longer claims the data lives only in the browser; the
iPhone home-screen name, the Company name placeholder and the push
notification title say Label Board rather than LAYI; `maximum-scale` and
`user-scalable=no` are gone from the viewport, with every text control raised
to 16px on a phone so iOS still does not auto-zoom on focus — the old rule
covered only `.fld`, so the measurement grid at 14px and the date fields at
13px zoomed anyway; and the hardcoded `£` is out of the Finance nav markup.
That last one was already invisible in practice: `paintNavIcons()` replaces it
with a neutral money glyph on entry, so the pound only ever flashed before the
app painted.

## 4 October 2026 — operational resilience

The audit remediation left one measured weakness: the restore was proven and
the RPO was "whenever somebody last pressed the button". That is closed.

**Nightly exports, live on production.** Every active studio, 02:40 UTC, in
the format `restore_harness` and `recovery_drill` already restore from.
Checksummed, fourteen nights per studio, pruned per studio. In the `app`
schema with force-RLS, no policy and no grant. First round: 9 studios, 9
verified, 562 kB. `backup_harness` is 51 checks and restores a studio from
one of the AUTOMATIC copies rather than a hand-made one.

`node release.js` is the one command: **31 offline, 42 with `--staging`**.

**What the backups are not:** they live inside the project they back up.
Supabase deletes a project's backups with the project, so this covers a
studio wrecked by a bad import — far likelier — and not the provider
disappearing. **Off-provider copies need a destination decision** (S3, R2,
Backblaze); the seam reads from `app.studio_backups`.

**`REBUILD.md`** is new: what to do when the project itself is gone. Supabase
settings, the storage bucket's limits, the ten Edge Function secret NAMES and
where each goes, the four Netlify sites and the `netlify.toml` trap, Resend,
DNS including the mail records, and the order to do it in. No secret values.

**Storage recovery is proven** by `tools/storage_recovery_probe.js`: objects
backed up with their paths, lost, restored byte for byte, walls intact on
both sides. The tenant association IS the path, so there is nothing else to
map. Production storage currently holds **0 objects**.

### Measured recovery position

| | automatic? | RPO |
|---|---|---|
| Schema | yes, from git | n/a |
| Studio data | **yes, nightly** | **≤ 24h**, plus Supabase's own daily backup |
| Platform backup | yes, Pro plan | 24h, **7-day retention** |
| Storage objects | no | manual, and currently empty |
| Accounts | no | platform backup only |
| External config | no | REBUILD.md |

### Three things found by the new tooling

- **The failure-report path was broken and silent.** The backup job wrote
  `source='backup'`, which both check constraints on `error_reports` refuse,
  and an `exception when others then null` swallowed it — the round reported
  its failure count correctly and reported nothing anywhere a person looks.
- **The mutation drill wrote into `supabase/migrations/`.** A drill killed
  halfway left SQL that drops the `seeCost` policy sitting in the directory
  every apply reads. Never committed; now written to a scratch path instead.
- **`audit_method` was red against production's own code** and had nothing to
  do with this work: it asserts on a period-scoped panel without setting the
  period, so it failed on any day the demo's made-to-measure orders fell
  outside the current month.

### Money and receivables — recommendation, not implemented

Measured on production: **all 56 orders carry `value`, `paid` and `discount`
inside `orders.doc`**, which every member who can open Orders reads, along
with `outfits[].price` and `saleItems[].unitPrice`. `orders.total` is a plain
readable column.

So of the four categories: **internal cost and margin are enforced** (behind
`seeCost`), **the payment ledger is enforced** (`transactions`, behind
`receivables`), and **selling price and per-order balance are not enforced at
all**.

The agreed role model already answers it — `headprod` has `orders` but not
`money`; `staff` has `money` but not `receivables` — so the gap is between
the stated model and the enforcement, not a product question. **But making it
real is a P2-sized release**, not a tweak: price lives in four places plus a
column, and gating it changes what every role sees on the order list. It is
Kayode's call when, not whether.

One genuine inconsistency to settle first: **`accountant` holds `receivables`
in one studio out of eight** — a seeding difference, and it should be decided
rather than inherited.



## The four import bugs, 30 September — SHIPPED as layi-v67

From AUDIT_FEATURE_GAPS.md, fixed and shipped the night before October’s studios
start importing.

### Three corrections asked for on review, and one bug they uncovered

**Delivered history is finished work, balance or no balance.** A live order that is
delivered and still owed for stays in the open half on purpose: it is still being chased
and archiving it would stop it syncing. History is the opposite, so it goes to finished
and its balance still counts, because load() merges both halves before anything reads
them.

**Nothing imported is chased until an owner says so.** A new group, From imported
history — review, with three answers per balance. Chase moves it into the ordinary list
and leaves it history, so it never reaches the production board. Mark settled posts a
payment dated TODAY, never backdated into a year the studio has already closed, with a
note saying the original predates this app. Write off posts an expense categorised Bad
debt and zeroes the balance through a new writeOff field, so revenue never moves and the
order never looks paid.

**SheetJS is pinned to 0.18.5 with an SRI hash and crossOrigin, so the CDN cannot hand
this app a different file than it was built against.** There is no Content-Security-
Policy on this site at all today; if one is added it must allow cdn.jsdelivr.net, which
the Supabase client already needs. A failed load now writes the reason onto the import
card rather than only into an alert.

**The bug that fell out of it: every imported order was being filed as a RETAIL SALE.**
webOrderToStudio infers retail when no measurements came with a line, which is right for
a website and wrong for a spreadsheet of past bespoke work. So a studio’s whole back
catalogue landed outside isClientOrder(): out of the bespoke half of every report, out
of client work, and invisible to the review group, which is how it was found. The caller
now says which it is instead of the mapper guessing. It also means an earlier claim here
was passing for the wrong reason: imported records were absent from the production board
because they were sales, not because they were history. They are orders now, and the
flag is what keeps them off it.

**1. History is a flag, not a word in a notes field.** `isHistorical(r)` reads a real
`historical:true` on every record the importers create. `importStageFor()` maps a status
onto THIS studio’s stages (a shoemaker’s board is not a tailor’s), so delivered work
files itself as finished instead of landing on the bench. An unrecognised status stays at
the first stage AND is named in the summary, because the owner cannot fix what nobody
told them about. History is out of the production board, the chase list, attention and
the WhatsApp seam, and moves no stock. It stays in every money total, at its own dates.

**A balance on an imported order is still a balance.** It stays in what the studio is
owed and comes out of who to ring. Two questions that happened to be answered from one
array; they are two arrays now.

**2. Imported money reaches the books.** `importOrderPayments()` turns a deposit into a
transaction dated when the money arrived, tagged to a new `Imported` channel, idempotent
on the order reference rather than on date-and-amount, because two clients can pay the
same deposit on the same day and neither is a duplicate. `importedMoneyOverlap()` warns
when a finances file covers money the orders file already brought in, rather than
silently doubling it.

**A worse bug found on the way.** `/paid|complete|settled/` was unanchored, and
"unpaid" contains "paid". A row the studio had explicitly marked unpaid came in paid in
full: revenue inflated and a debt hidden, in one move. Anchored, and the negatives are
named.

**3. Excel is real now.** The screen always claimed it; the picker took `.csv` and
nothing else. SheetJS loads from the CDN the Supabase client already uses, only when
somebody picks a spreadsheet, and offline says to save as CSV rather than spinning. All
six importers already had templates; that is asserted now so it stays true.

**4. A code that matches.** Product and variant editors have an optional SKU, which is
the field `webDecrementStock()` was always reading and nothing ever wrote. Without one it
falls back to the product name and the variant label, and anything still unmatched is
recorded in `webUnmatchedLines()` instead of failing silently.

**5. The summary** says records in, how many filed as history, finished versus board,
payments created, money added per year, rows skipped and why, and any status it could
not place.

`audit_import.js` grew a block covering all of it. `node verify.js`, `audit_safearea`
and `audit_web` are green.

### The repair script has nothing to repair

`tools/repair_imported_orders.js`, dry run by default, `--apply` to write, `--business`
to scope, `--fixture` to prove the logic without a service-role key.

**Checked against the live project read-only on 30 September: of 56 orders across nine
businesses, zero carry any import marker.** No studio has imported orders yet, so there
is nothing to fix. The script is insurance for anything imported between now and the fix
reaching them.


## 30 September 2026 — the audit remediation, finished and on production

All five audit blockers are closed and on production, with the schema
fingerprint matching the repo and staging exactly (`7d63446c…`, 895 objects).

| | what it was | where it is |
|---|---|---|
| **P1** | every member could read the owner's password and everybody's PIN | closed, layi-v63 |
| **P2** | one order blob per studio defeated seeCost and seeContact | closed, layi-v64 |
| **P3** | a queued write went to the studio on screen, not the one it was made in | closed, layi-v65 |
| **P4** | `public.partner_me()` was 42P13; no partner could sign in | closed |
| **P5** | five of ten security mutations were caught by nobody | closed, all five caught |
| **money** | two devices recording two payments produced one | closed, layi-v66 |
| **recovery** | never rehearsed | rehearsed; it found a real defect |
| **deletion** | one call, immediate, irreversible | two steps and a fresh sign-in |

**Production data, reconciled identifier by identifier before anything was
deleted:** 56 orders worth ₦8,954,600, ₦1,720,000 of cost, ₦1,996,000 of
commission, 14 delivery addresses, and 76 payments worth ₦7,457,600 (in
₦5,123,600 / out ₦2,334,000). Both legacy blobs retired, both retirements
recorded in the studios' own history.

**`node release.js`** is now the one command: 30 checks offline, or
`--staging` for 41 including the real-session probes and the mutation drill.

### Two defects found by the new tests rather than by an incident

- **The export lost two tables.** `order_commissions` and `order_contacts`
  were created by P2 and never added to `export_studio`. A restored studio
  would have come back complete in every visible respect and without a single
  commission or delivery address. Found by actually performing a recovery.
  The drill now requires every studio-scoped table to be exported or excluded
  by name with a reason.
- **The same order in both lists.** Studio a3b0c40c had 40 order entries and
  28 identifiers — twelve orders in both the active and the finished key, byte
  for byte. Every figure previously reported for production was inflated by
  them. Identical copies are deduplicated; copies that DIFFER refuse.

### Still outstanding, none of them blockers

- **Repository is still public.** Approved to go private, held on one check
  only: that the Netlify GitHub App keeps access. GitHub → Settings →
  Integrations, then each of the four Netlify sites. `AUDIT_2026-09-23.md`
  is on `origin/main` and has been since 23 September.
- **Third-party PII remains in git history** — four commits, earliest 17
  September, on all three remote branches. HEAD is clean. Recommendation:
  go private and do NOT rewrite; a rewrite touches 207 of main's 376 commits,
  breaks every clone, and cannot un-publish what is already out.
- **Leaked-password protection is off.** Dashboard only: Authentication →
  Policies. It affects sign-up and password change only; nobody is locked out
  and no existing password is re-checked.
- **Flutterwave** remains externally blocked. Inert in the schema, no secrets,
  no checkout buttons.
- **`money` and `receivables` are still `ui_only`** in the catalogue, and
  honestly so: `orders.total` is readable by any member who can read the
  order. Narrowing that is a product decision, not a bug.
- **`team_admin_harness` is 45/4**, the deliberate Phase 1B invitation
  switch. Known and expected.



## 29 September 2026 — the independent audit, and P1 on production

An independent adversarial audit was run against the product as it stood at
layi-v61. Tenant isolation, storage, partner isolation, RPC authorisation and
export correctness came out genuinely strong. Four blockers did not. The report
is `PRODUCT_AUDIT.md`, which is **deliberately not in git** — see below.

**P1 is DONE and on production as layi-v63.** Every member of a studio could
read the owner's password out of `layi_dash_settings` and everybody's PIN out
of `layi_dash_users` beside it, and the local login accepted them, so a staff
member could sign in as the owner on the studio's tablet. Measured on staging
as a viewer — the lowest role there is — not inferred. Fixed in the app and in
the database, because a phone still on the old build would otherwise put both
straight back. Four production studios had the password and four had the PIN
list; all eight are gone and every settings row is byte-identical minus that
one field. `tools/credential_probe.js` went 12 failed to 18 passed.

**P2 is DONE on staging and waiting for a production window.** The order blob
defeated seeCost and seeContact mechanically — one jsonb per business, so
anybody who could open Orders was handed all of it. Surveying the 68 live
orders first changed the design: three of the seven sensitive things hide one
level down (a unitCost inside each sold item, a delivery address inside the
delivery block, and the commission lines), and a migration that moved "cost and
contact" would have left five of the seven where they were.

Two things had to be replaced rather than used. The deployed
`migrate_orders_to_rows` reads `total`, `status` and `cost`, none of which any
order has, so it would have written zero money on all 68, marked the twelve
completed ones open, and left the costs in `doc` on 68 of 68 — then reported
`matched = true`. The app's own `orderDoc()` had the identical blind spot and
also wrote `total: 0` and `status: 'open'` on every push.

Orders are now rows with three satellites: `order_costs` and
`order_commissions` behind seeCost, `order_contacts` behind seeContact. A
trigger strips the protected keys out of `orders.doc` on the way in, because
doc is granted to authenticated and RLS is per row, never per column.
Retirement refuses unless that studio reconciles green, identifier by
identifier. `permission_catalogue` now says seeCost and seeContact are enforced
by the database; money and receivables stay honestly marked `ui_only`.

Gates: `orders_migration_harness` 79, `audit_order_split` 44 (the 24th app
gate), `order_migration_probe` 66 against staging with real sessions and
idempotent. Staging fingerprint matches the repo at 871 objects.

**Still open, and the reason multi-user external studios are NOT ready:**

- **P2 is fixed but NOT on production.** The 68 blob orders across two studios
  are still there and still readable by anyone who can open Orders. The
  promotion is prepared and waiting.
- **P3 — the outbox is not tenant-bound.** A queued write can be sent to
  whichever studio the UI is showing when it drains. Confirmed by direct
  experiment. Legacy entries with no `business_id` must be quarantined, never
  guessed at.
- **P4 — `public.partner_me` is broken on production** (42P13, 11 columns
  against 14). The partner portal cannot be signed into.
- **P5 — the security gates are not load-bearing.** Five of ten deliberate
  security mutations were caught by nothing.

**The public-repository sweep, 29 September.** Every git object, every branch,
every dangling commit, every JWT decoded rather than pattern-matched: **no live
credential has ever been committed.** The three JWTs in the repo are all
`role: anon`, which is public by design. No .env file has ever existed. Nothing
to rotate.

Two things did turn up:

- **Three real partners' details were published** — names, businesses, referral
  codes and email addresses in `build_overflow_harness.js`, one of them named
  again in two documents with auth timestamps. Removed from HEAD on 29
  September and replaced with invented strings of identical length so the
  overflow fixture still means what it meant. **Still in git history** in four
  commits, the earliest 17 September; a rewrite is Kayode's call.
- **`AUDIT_2026-09-23.md` is on `origin/main` and has been since 23 September**
  — 782 lines, a graded findings table, a 37-row attack matrix and a
  remediation roadmap, naming the live project. It is the very thing
  `PRODUCT_AUDIT.md` was gitignored to prevent, and it was already published.
  Making the repository private is approved in principle and is waiting on one
  check: that the Netlify integration keeps access to a private repo.

**The retired Supabase project `gcdrkoitjqwbidcfgyzl` is gone**, not merely
abandoned: live and staging both resolve and answer 401, and that host has no
DNS record at all. Supabase keeps the hostname for a paused project, so its
anon key in git history is inert.

**Leaked-password protection is OFF on production**, confirmed from the
platform advisor rather than from this file. Dashboard-only, owner's call.

**Two things found while promoting P1:**

- **The GitHub repository is public.** `PRODUCT_AUDIT.md` describes P2, P3 and
  P4, which are live and unfixed, in enough detail to act on. It is in
  `.gitignore` and stays on disk only until those are closed. Worth a wider
  look at what else the repo says that it should not while it is public.
- **`team_admin_harness` is 45 passed / 4 failed, and has been.** The four are
  the Phase 1B invitation switch, which is deliberately off. It is a known
  expected condition, not a regression, and the test must not be weakened to
  make the number green.

## 28–29 September 2026 — the delivery programme, Phase 0 to G

**`DELIVERY_STATUS.md` is the live document for this work.** It is written
as DONE / IN PROGRESS / BLOCKED with no deferred bucket, on the instruction
that nothing identified as necessary may be moved out of the release. This
entry is the summary; that file is the detail.

On `phase-1b-team-invitations`, not on `main` and not on `admin-deploy`.
Two migrations are on production (the studio-settings guard and the Phase 0
role-authority fix, both applied 28 September). **Everything else is on
staging only and is waiting to be promoted as one release candidate.**

- **Phase 0 + A–D**: business-scoped RBAC. Membership is who, a business
  role is what, branch scope is where, and the owner is the only inherent
  superuser. Team invitations carry a role and a branch. Password recovery
  moved off the dead Supabase SMTP onto Resend.
- **E**: orders are relational rows with cost and contact details in their
  own tables, so `seeCost` and `seeContact` are refusals at the API rather
  than fields the browser chose not to draw. A durable outbox with visible
  failure, conflict detection, and an append-only audit trail.
- **F**: it tells us when it breaks (`error_reports`, browser and Edge
  Functions, source stamped by the database). A studio can close, reopen
  within thirty days, and be purged without taking our books with it. A
  person can delete their account. A server-side export of everything, and a
  restore drilled on every test run. `RECOVERY.md` is the runbook.
- **G**: Flutterwave. Code complete on staging, 92 assertions. Waiting on
  two test-mode secrets, below.

**The one that is worth remembering.** Sixteen database objects existed on
staging and in no migration — including the column the whole
audit-authenticity claim rests on. Found by counting both sides rather than
by testing behaviour. `supabase/tests/schema_inventory.mjs` now makes that
check one command each way, and the rule is: never apply SQL to a project
except from a migration file.

### Fixed in layi-v61, 29 September

**The Subscription panel no longer sits on "Loading…".** BILLING was null for
three different reasons and the panel could not tell them apart: nobody had
asked yet, somebody asked and it failed, and this person has no subscription to
look at. All three drew the same word, which is true of exactly one of them.
The state is now named, and the panel draws each one: hidden when there is
nothing to show, "Loading…" only while it genuinely is, and a neutral "not
available just now" with a Try again button when the call failed. No state but
a configured card payment shows anything to press.

Underneath it was the fault worth the gate: fillSettings() hid the panel and a
visibility sweep three lines later put it back. Two pieces of code deciding one
thing. The sweep now skips it the way it already skipped the users and roles
panels, and there is deliberately no second render afterwards — that would make
the panel right by letting the last writer win, and would stop
audit_billing_panel.js from ever being able to fail.

Found on the way: **switching studios carried the first one’s money into the
second one’s Settings.** Somebody who owns one studio and manages another would
have seen the wrong subscription. Dropped with the rest of the tenant data now,
and asked for again.

audit_billing_panel.js, 24 checks, wired into verify.js. Proved by putting the
v60 bug back and watching two of them go red.

### Waiting on Kayode

1. **Two Flutterwave TEST secrets on the STAGING Supabase project only**, so
   a real test payment can be made end to end:
   - `FLW_SECRET_KEY` — the **test** secret key from the Flutterwave
     dashboard (`FLWSECK_TEST-…`). Not the live one.
   - `FLW_SECRET_HASH` — any long random string, set to the *same* value in
     Flutterwave’s dashboard under Settings → Webhooks → Secret hash.
   And the webhook URL pasted into that same dashboard page:
   `https://pakxhimjhrcpqvtsqwqz.supabase.co/functions/v1/billing-webhook`
   Production keys only after the whole staging billing flow passes.
2. **Whether the pilot starts on full scope or owner-only.**
3. **Promotion approval for the release candidate**, which is Batch H.

---

## Shipped 21 September 2026

`main` -> `a7660eb`, `admin-deploy` -> `d78d0c0`, branches differing only by
`netlify.toml` as intended, `publish = "site"` confirmed on the merge commit.

**Every button on the console was broken for a real studio.** Seventy-three
inline handlers passed the id into the call unquoted, which is valid while ids
are numbers and a syntax error the moment one is a uuid. Demo data has numeric
ids, so every gate was green and only the live console was dead. It had been
found once in August for the row-opening handler and fixed there alone. Fixed
in two halves now: the ids are quoted, and twenty-five lookups reading them
with `x.id === +id` compare as text, because `+id` is NaN for a uuid.

**`audit_console_clicks.js` is new**, 185 checks. It renders all sixteen pages,
all ten detail screens and every tab, pulls every inline handler out of the
HTML, checks the function exists, calls the ones that do not reach the gateway,
then does it all again with a uuid in place and fails on any handler that drops
an id in unquoted.

**The page header is now firm in all three apps.** The obvious fix does not
work and was tried first: keeping `.main`'s top padding and pulling the header
up with a negative margin leaves it stuck 26px down with a live strip above it.
Sticky positions against the scrollport. The padding moved onto the header
instead, safe-area inset with it. `audit_safearea` went 23 -> 66 checks and
refuses the negative margin coming back.

**Opening a record landed you mid-page.** Below 680px `.main` stops being the
scroll container and the document itself scrolls, so resetting `.main.scrollTop`
moves nothing — and because the record is usually shorter than the list you
came from, the browser clamps your old offset to the new height and drops you
somewhere arbitrary. The partner portal found this months ago and fixed it with
a two-line helper; the console never got it, the same shape as the unquoted
ids. Same helper now, and `go`, `openDetail`, `goBack` and `setVTab` all route
through it. The customer app is exempt and the gate says why: its `.main` keeps
`overflow-y:auto` at every width, so it never hands scrolling to the document.

### Applied to the live database

| Migration | What |
|---|---|
| `console_owner_email_swap` | the console owner signs in as `layiwolaojomo@thelabelboard.com` |
| `account_directory` | a view saying which app each auth account belongs to |
| `rename_seeded_layi_studio` | the September fixture is **Seed Multi Studio**, freeing the name |
| `prepare_layi_studio` | **LAYI** exists, on Pro at zero, waiting for its owner |
| `partner_and_studio_together` | a partner who was also prepared a studio gets both |

### The studio that was prepared and then swallowed

Kayode created the account. The studio was not claimed, he was attached to
partner **KUNLE** instead, and nothing anywhere said so: the business kept its
pending address, the trigger returned happily, and `account_directory` quietly
read "partner". `app.provision_studio()` opened with a partner claim that
returned outright, so the prepared-studio branch below it was unreachable for
anybody who had been invited as a partner first.

The early return was not wrong, it was too wide. It exists to stop the INVENT
path from handing a studio to somebody who never asked for one, and that is
still refused. A studio prepared by an operator is not a guess.

**Then it cost an hour, because the function has four generations.** The first
attempt copied the 4 September body — the one the partner claim was added to —
and silently undid the billing record added on the 5th and the referral code
added on the 20th. `billing_harness` went red in under a minute, which is the
only reason this is a paragraph and not an incident. The live function was
wrong for about ten minutes; no account was created in that window and every
studio was checked afterwards for its billing row. **Before touching that
function again: grep every migration for the name, take the LAST, and diff
what you are about to apply against it.**

**And the re-diff found a third thing that had to change.** `partners.user_id`
is UNIQUE, and the whole function is wrapped in `exception when others`. So
the referral code the trigger hands every new studio blows up for somebody who
is already a partner, and the rollback takes the profile and the membership
with it: no studio at all, one warning in a log nobody reads. Guarded now, and
`onboarding_harness` went 28 -> 35 checks. Mutating that one guard out fails
nine of them.

**LAYI has no referral code of its own, and that is correct.** Kayode already
holds partner KUNLE personally, `user_id` is unique, so the studio cannot also
have one. His referral code is KUNLE. Worth a decision at some point: whether
an owner's personal partner row and their studio's referral code should be the
same thing.

**Leaked password protection is off** in Supabase Auth, and it is not where
the first note said it was. It lives under **Authentication -> Sign In /
Providers -> Email**, in the Password section, as "Prevent use of leaked
passwords". It checks new passwords against HaveIBeenPwned and refuses the
ones already in a breach list. Pro plan and above, and the organisation is on
Pro, so it is available.

It is an Auth config setting rather than anything in the database, so no
migration reaches it and the Supabase MCP tools here have no action for it.
It is also a security setting on a live project, which is Kayode's to change
rather than mine. Thirty seconds in the dashboard, and worth doing now that
real people have passwords on it.

Worth a look on the same screen while it is open: minimum password length
(default 6) and the required character classes. Both are the same kind of
change and the same one toggle away.

**A button that looked like it worked.** Kayode renamed a studio in the
console, watched it rename, and found it unchanged afterwards.
`doEditSubscriber` wrote to the in-memory object and called `render()`, so the
screen agreed with him and the database never heard about it. `doChangePlan`
did the same, and `liveSetPlan` had sat in `live.js` since the gateway was
built with nothing ever calling it.

This is the worst shape a bug can take. A button that does nothing gets
reported in a minute; a button that looks like it worked is found days later,
from the wrong direction, and by then you have made decisions on it.

`doChangePlan` now goes through the gateway. `formEditSubscriber` has no
gateway action behind it at all, so on a live studio it now refuses and says
what *does* reach the database. `audit_console_pages` gained a block that will
not let either come back — every editing action must reach the gateway or
refuse outright, and no write function in `live.js` may sit uncalled. Run
against three broken copies; none survived.

**Still not wired: `setTenant`.** Editing a real studio's name, contact or
notes needs a gateway action that does not exist yet, which is an Edge Function
deploy and therefore Kayode's call. Until then Edit is honest about it rather
than silent. `liveSetState` is exempted in the gate with a written reason: the
feedback screen is read-only by omission, not by bug.

The email moved in all three places at once: `auth.users.email`,
`auth.identities.identity_data` and `platform_admins.email`.
`auth.identities.email` is GENERATED from identity_data so it followed, and
`provider_id` was checked first and holds the user id rather than the address.
Kayode confirmed sign-in afterwards. `layiojomo@gmail.com` is now free.

### What the directory showed on its first run

Every one of the six seeded test studios is ALSO a partner, which is the seed
data rather than a bug, but it means `is_partner` is noisy until the test rows
are cleared. There is also a real partner signup nobody had mentioned,
the one real partner signup, last seen 15 September. (Their address was
here until 29 September; this repository is public and it was not ours to
publish.)

**Two orphan memberships are invisible to it and should not be.** Test Studio
and Test Studio Two have owner rows pointing at auth users that do not exist,
so they are not accounts with nothing behind them, they are studios with nobody
in front. The directory lists auth users, so it cannot show them. Worth a
companion view, or a check in a harness.

## Still to do, Kayode's own list

1. ~~rename the console login~~ done
2. ~~rename the seeded LAYI studio~~ done — it is **Seed Multi Studio**. He
   renamed it in the console on the 21st and it did not save; see the
   write-through bug below. Done by migration instead, matched on the slug,
   which is deliberately left as `layi-multi-studio` because two other
   migrations and `seed_sql.mjs` look the fixture up by it.
3. ~~invite `layiojomo@gmail.com` as a studio called LAYI~~ done — the row is
   prepared and live, `slug = 'layi'`, one branch, waiting to be claimed.
4. ~~set the app password~~ done, by him, 21 September. Nothing in this system
   ever sends or stores a password on somebody's behalf, which is why the
   console invites rather than creating accounts.
5. ~~change the plan to Pro~~ done — **Pro at a price of zero**, on purpose.
   The plan gates what the app allows; the price is what we invoice. LAYI is
   our own label, so it needs what Pro unlocks (5 studios, 50 seats, enforced
   by `plan_limits`) and must not turn up as ₦49,000 of revenue nobody is
   going to pay us.

**All five are done.** `layiojomo@gmail.com` reads `partner + studio`, owner of
LAYI, one profile, one membership, plan `pro`, nothing stranded. Step 4 was the
one that turned up the bug above, which is the argument for doing these in
order against a live database rather than reasoning about them.


## The order form and the invoice, 21–23 September — SHIPPED

Kayode signed into the app as LAYI for the first time, tried to add an order,
and said it was "just a very long unending list ... its certain this is not the
only affected page". Then: "theres no where for me to create an invoice? like
we said, invoicing should be first before an order is created".

**Both complaints are one complaint.** Invoice-first is built and working
exactly as decided. The form hides it.

### Measured rather than eyeballed

`renderOrderModal` is **42 fields** with three headings, and between field 10
and field 38 there are **28 fields with no signpost at all**. That stretch is
the unending list.

The quote switch — *"Not agreed yet, this is a quote"*, the entry to the whole
invoice-first flow — is **field 40 of 42**. You fill in stock used, who is
making it, the profit and loss and the director allocation before the app
mentions you could have been invoicing. Of course it looks like invoicing is
not there.

He is right that it is not the only form, but it is narrower than it feels. Of
22 forms with six fields or more, only two are long: this one and **Add staff**
at 35. Everything else is 12 or fewer. Fifteen have no headings, which matters
much less at seven fields.

### The shape proposed

Prototype, five boards: <https://claude.ai/artifact/Ke4FCtCLqX6HnesNm71LBG>

**28 of the 42 fields are things you only know AFTER the yes** — what fabric
went in, who made it, what it cost, what stage it is at. Asking for them while
you are still quoting is why the form never ends. They move onto the order
itself, in closed sections. That leaves eight fields to price a job, and two
doors in: *Quote & invoice*, or *Straight to an order* when it is already
agreed. Same record either way, so the decision already made survives.

**Kayode approved the two doors on 21 September**: "2 doors is okay".

### The invoice: five things the app cannot produce

He sent his real LAYI invoice (#308, Dr Ellis Enabosi, 21 Aug 2026) and the
app it comes from. Compared against `invoiceInner`:

| His invoice | The app today |
|---|---|
| PRICE x QUANTITY = AMOUNT | item and amount only; no quantity outside a batch |
| photo in the line itself | up to four thumbnails in a strip at the foot |
| sort code, IBAN, BIC/SWIFT | a bank row is currency, bank, account name, number. **His GBP and USD accounts cannot be written down at all.** |
| signature, name, date | nothing |
| two trading addresses (Lagos and Stotfold) | one free-text address box |

Smaller: his logo sits top right and the app's sits left; he writes a discount
as `(N40,000.00)` and the app writes `- N40,000`; he says **Amount due** and the
app says **Balance due**.

**Quantity is the only structural one.** An order stores a price per piece and
no count, so a quantity column touches the order record, the totals,
`invoiceFigures` and the migration path. The other four are additive.

### THE INVOICE SPEC, as Kayode gave it on 21 September 2026

He had given this before and it was never written down, which is how a
session came to ask for it twice. It is written down now. Anything added
later goes here, not into a commit message and not into a chat.

Prototype, six boards: <https://claude.ai/artifact/Ke4FCtCLqX6HnesNm71LBG>

**Set once in Settings, carried onto every invoice automatically.**

| | State |
|---|---|
| Logo | exists |
| Company name | exists |
| Email | exists |
| Address | exists, but ONE box. He trades from Lagos and Stotfold, so it has to take more than one line and print them both |
| Phone | exists |
| Company registration number | exists (`co.reg`) |
| Payment instruction | exists (`co.pay`) |
| **Signature** | **NEW.** An image he uploads once. Prints above his name and the date at the foot of every invoice. Not a typed name |
| **Tax** | **NEW.** Optional: a switch, a label (VAT) and a rate. Off by default, because most studios will not charge it |
| Payment accounts | exists, but only currency / bank / account name / number |

**Payment accounts are REACTIVE to the currency.** His words: *"add the
sortcode, iban and bic but make it reactive, so it reflects when its the
currency that requires it."* Every business adds its own accounts and the
invoice carries them. The point is that a Nigerian studio with one Naira
account never sees an IBAN box.

| Currency | Fields shown |
|---|---|
| NGN | bank, account name, account number |
| GBP | bank, account name, account number, **sort code** |
| USD | bank, account name, account number, **IBAN**, **BIC/SWIFT** |
| EUR | bank, account name, **IBAN**, **BIC/SWIFT** |

**On the invoice itself.**

- Client name, email, phone. Email is the one not shown today
- Line items, with a **thumbnail in the row**
- **Shipment details.** The order already stores courier, delivery address,
  waybill number and status, and the invoice uses only the fee, as a
  Shipping money line. All four should print
- Discount
- Tax, when it is on
- **Deposit already paid**, deducted, so the figure at the foot is what is
  actually owed. Labelled **Amount due**, not Balance due
- **The large finished-piece photo at the end**, as well as the thumbnail.
  Confirmed: he wants BOTH
- The signature block

### Settled 21 September, second pass

**Quantity is in.** Price, Qty, Amount, as on his own invoice. It is the only
structural change in the list: an order stores a price per piece and no count,
so it touches the order record, `invoiceFigures`, the totals and the migration
path.

**Currencies are optional.** The invoice prints only the accounts a studio
actually added. A studio paid only in naira gets one line, never an empty GBP
or USD block. Today `invoiceInner` filters accounts to the order currency and
falls back to printing ALL of them when none match, which is the behaviour to
watch.

**One page.** His own invoice is one page and he wants that. The finished-piece
photo goes on its own page after it rather than lengthening the document.

### Settled, and one still open

**Tax, settled 21 September.** Optional, off by default. It applies to the
whole order **after the discount** and **not to shipping**, so:

    taxable = subtotal - discount
    tax     = taxable * rate
    total   = subtotal - discount + tax + shipping

Shipping sits outside the tax and after it on the invoice, which is what makes
the order of those two lines load-bearing rather than cosmetic.

**A US domestic dollar account** uses a routing number, not an IBAN. His own
USD account is a GB-based Revolut, so IBAN and BIC suit him and would strand an
American studio.

### Where the build happens

**Both pieces of work are the customer app, and they are one piece of work.**
One fresh chat for both, per the one-app-per-chat rule.

**On `admin-deploy`, not on `main`.** An earlier pass in this session said the
opposite and it was wrong. The customer app SHIPS from `main`; the work happens
on `admin-deploy` like everything else, and merging is the release step at the
end, with the `netlify.toml` recipe at the top of CLAUDE.md. Starting the build
on `main` would also mean starting without this spec, because these twelve
commits are on `admin-deploy` and `main` has none of them.

Green before starting and green before shipping: `node verify.js`, then
`node audit_safearea.js` after any stylesheet or table change. Bump `CACHE` in
`site/sw.js` before the release or installed phones keep the old version.

### Built 21–23 September, shipped 23 September as `layi-v45`

All of the above is in `site/layi_dashboard.html`.

**The form.** Eight fields stand open — who it is for, their phone, the piece,
what to call it, the price, how many, the deposit and when it is ready. The
other 28 are in seven closed sections, in the prototype's own order: Client
details, Discount & currency, Where it has got to, Who is making it, Fabric &
stock used, What it made you, Getting it to them. Each item carries its own
"More about this piece" for its cloth, photographs, styling and finishing.

**Closed, never removed, and that is the load-bearing bit.** Every field still
renders; a field that stops rendering stops saving, and `syncOrderDraft` reads
the form by id. So the same 42 fields save exactly as they did, and the gates
that drive this form — `audit_fabric`, `audit_method`, `audit_pieces`,
`audit_quote` — still find every string they look for.

**A shut section answers its own question.** "Ready for Delivery", "Franklin,
Tunde, Idara Umah", "₦65,000", "Red Star Express · ₦15,000". A section that
shuts and says nothing is hiding work rather than deferring it, and the gate
refuses an empty summary.

**The doors.** `newOrder()` is what the buttons call and it is what asks;
`openOrder()` still opens the editor directly, because that is how a row has
always opened one and how four gates drive it. The quote door sets `quoted`
before the first field, so the switch that used to be field 40 of 42 is now the
first thing on the form. The door screen also lists what is awaiting a yes.

**Quantity** is on the item, defaulting to 1, and `migrate()` stamps it, so an
order written before today reads as one piece and never as none. It flows
through `outfitsTotal` into `o.value`, so `orderNet`, the profit, the
commissions and every total follow it without a second code path.

**The invoice** was rebuilt against #308: logo top right, the client's email,
PRICE × QTY = AMOUNT with a thumbnail in the row, all four shipment details,
discount in brackets, tax, shipping, the deposit deducted, **Amount due**, the
payment accounts the studio actually added, and a signature above the name and
the date. It measures 941px tall, so it prints on one page on A4 and on Letter;
the large finished-piece photo follows on a page of its own.

**Settings** gained the tax switch (off by default, a label and a rate), the
signature upload, and payment accounts whose boxes follow the currency — pounds
add a sort code, dollars an IBAN and BIC, euros both and no account number.
Switching an account's currency drops the fields the new currency does not ask
for, so a naira account cannot print a sort code it kept from being a GBP one.

**`audit_invoice.js` is new**, 131 checks, wired into `verify.js`. Eight
injected faults were checked against it and it caught all eight: quantity read
as none, totals ignoring quantity, tax taken before the discount, tax charged
on the shipping, the deposit not deducted, Amount due reverting to Balance due,
a naira studio shown an IBAN box, and the large photo lengthening the invoice.
The tax rules are asserted as arithmetic rather than as strings — putting the
carriage up must move the total by exactly the carriage and move the tax by
nothing — because that is the only form of the assertion a reworded invoice
cannot quietly pass.

### The item row, 22 September

Kayode sent three screenshots of the item sheet from the invoicing app he uses, with
"Still on the invoice". Four things on it that ours did not have. All four are built.

**Product code.** Optional, on the item, printed small under the name on the invoice and
only when it is set. A code existed on retail products for the website import; an order
line never had one.

**A discount on the piece.** His reason, in his words: *"we can agree to give an outfit
off one outfit and not on the other outfits, so its useful too having both, we can do
from indivudial piece or from all pieces."* So both exist, and they stack in one fixed
order, which is now the only place that decides it:

    line total   = price × quantity − that line's discount
    subtotal     = the line totals added up
    taxable      = subtotal − the discount on the whole order
    tax          = taxable × rate
    total        = taxable + tax + shipping

A line discount can never exceed its own line, because a line that pays the client back
is a refund and does not belong in an item row. The invoice shows the arithmetic in the
line — `₦290,000.00 less ₦5,000.00 discount` — rather than silently printing a smaller
amount, because a client checking a bill wants to see where the figure came from.

**Save this piece for future invoices.** Ticking it writes the piece into the product
types with its price and code, so picking that type again fills both. Two deliberate
differences from the sheet he sent:

- it remembers the **type**, not the per-order description — `Agbada`, never `Wedding
  agbada for Adaeze, size 43`. The catalogue IS the product-type dropdown, and filling
  it with one-off jobs would wreck the one list every order picks from.
- it is **off by default**, where his is on. A price quoted once with a discount on it
  should not quietly become the studio's list price.

Filling a box is only ever done into a box nobody has typed in. Overwriting a price
somebody has already quoted is the one thing a convenience like this must never do.

**Inventory from the piece.** A row inside the piece that opens the order's Fabric &
stock used section, rather than a second place to record stock.

All four sit inside the piece's own closed section, so the eight fields it takes to
price a job are still eight. A discount typed in there shows under the price from
outside it, and the shut summary says so, because nobody should price a job off a figure
the invoice will not print.

**Off by default, confirmed.** Kayode, asked directly: *"keep it off by default"*. A gate
now says so, because it is the sort of default that gets flipped by somebody being
helpful.

`audit_invoice.js` went 131 → 205 checks and the mutation run went 8 → 23 faults, all
caught: the piece discount not deducted, a discount bigger than its line, the piece
discount taken after the tax instead of before it, the code never printing, save-for-
future writing the description instead of the type, the catalogue never being stored,
picking a type overwriting a quoted price, the inventory row pointing nowhere, and the
studio's payment terms silently dropping off the invoice.

### General terms every studio rewrites, 22 September

Kayode: *"lets make the terms general but each studios can edit and write theirs since no
2 studios have same."*

`DEFAULT_PAY_TERMS` is three plain lines about a deposit, a balance and proof of payment.
`payTerms()` returns the studio's own words when it has any and the general ones when it
has none, so the invoice can no longer be bare and a studio's own wording always wins.
It is a fallback rather than a value written into their settings, so nothing is ever put
in their mouth that they then have to delete.

Settings calls the box **Payment terms** now rather than "other payment notes", because it
is no longer a footnote: it is the only thing on the page saying what paying does. There
is a button that drops the standard wording into the box to edit, which does not save on
its own.

That closes the edge left open above. A studio that never opens the box still sends an
invoice that says what paying does.

### The invoice on a phone, 22 September

The table stays a table. Four columns do not fit 360px, so under 600px **Price and Qty
fold into the item cell** as one line and their columns are dropped, which is the same
call this app made everywhere else. Per-row card stacking was rejected months ago and an
invoice is the last place to reopen it, because a client reading a bill expects columns
that line up.

The header, the bill-to band, the shipment-and-totals row and the signature all stack.

**The rules travel with the document.** Inline styles cannot hold a media query and this
HTML is handed to a print window as often as it is shown in the app, so `invoiceInner`
emits its own `<style>`. Every selector is under `.tlb-`, which is what makes a stylesheet
in the middle of a page safe: it cannot reach the app around it. A gate parses that
stylesheet and fails on any selector that escapes the prefix. `@media print` puts the wide
layout back, so a phone does not print a phone invoice.

Measured in a browser at 320, 360 and 414: no sideways scroll, nothing overflowing, the
price and quantity still on the page.

**One page, honestly.** A one-item invoice like his #308 is 886px and fits A4 and US
Letter. Two items with long descriptions is 954px: fits A4, about 5px over US Letter.
Nigeria and the UK are both A4, so this is noted rather than fixed. More items will always
need a second sheet and no layout can change that.

### The app stopped writing its own line on a quote, 22 September

A quote's invoice carried a sentence the app wrote itself: *"This confirms your order once
payment is received. Nothing is cut until then."* Kayode had it removed.

It is a fair call. It said in the app's voice what a studio says better in its own, and
his own terms already say it: *"Full payment is required upfront to ensure a smooth
production process and timely delivery. Proof of payment must be forwarded via WhatsApp
before production commences."* Two sentences making the same promise on a one-page
document is one too many.

**`audit_quote.js` guarded that line**, so the assertion moved rather than went. What a
client is asked to pay must still be headed as an invoice, and whatever the studio HAS
written about payment must reach the page, because it is now the only thing on it
carrying the condition. `audit_invoice.js` asserts the same from the other side, and that
the app does not start writing its own promise again alongside the studio's.

**The edge this leaves, which is nobody's bug yet.** A studio that has written no payment
terms at all now sends a quote carrying nothing about what paying does. Deliberately not
failed over: an empty terms box is a studio's decision, not a broken build. If October's
cohort turns out to skip that box, the fix is a nudge in Settings when it is empty rather
than the app putting words in their mouth again.

### Rebuilt after the first shape was rejected, 23 September

*"I don't like how this looks. Tried working with it but it's still the same old complaints
I have been having."* Five things, all of them fair.

**1. A form should be a form.** Every explanatory sentence is off the order form and the
invoice form. Not trimmed, gone: the paragraph under the quote switch, "None of this is in
your way while you price the job", "Pick an existing client to auto-fill their details",
"Comes off before any tax", "Staff commissions & delivery are counted as production costs
on their own", "Add fabric suppliers under Supplies", "Deducts from Supplies when you
save", "Everyone who earns on this order", and nine more. `audit_invoice` names all
sixteen and fails if one comes back, and caps the helper lines at twelve on the order form
and four on the invoice. Counted rather than described, because prose creeps back one
well-meaning sentence at a time and nobody notices the one they added.

**2. The doors are an Invoice and a New order.** Not two flavours of the same form, which
is what they were and which was the wrong read of "2 doors is okay". Underneath it is
still ONE record, which is what `audit_quote` protects and which has not changed. What
differs is how much of that record each door asks for.

**3. The invoice form has nothing of the workroom on it.** *"Invoice page has no business
with measurements and everything on image 5."* So no stage, no maker, no cloth, no stock,
no delivery, no profit, no measurements, and none of the closed sections. Client, phone,
the pieces with their codes and their prices, a discount, a currency, a deposit, a date.
The gate lists both halves: nine ids that must not be on it, twelve that must.

The item sheet is flat now, like the one he sent: product code and the discount on a piece
came out from behind the tap, because a code and a discount are price rather than work.
What stays behind the tap on the ORDER form is the workroom, and that is checked as
"absent from everything outside a `<details>`" rather than by counting fields.

**4. A client can come from the phone book.** `pickContact()` uses the Contact Picker API.
The browser shows its own picker, so the app never sees the address book, only the one
person chosen, and it fills the name, the phone and the email.

**It will not appear on his iPhone.** Safari on iOS does not expose contacts to a web page
at all. The button is drawn only where the browser offers the API, which is Chrome on
Android, rather than drawn and dead everywhere else. On iOS this needs a native wrapper,
which is a separate piece of work and not a small one. Said here rather than left to be
discovered.

### The app kept asking for a login, 23 September

*"it keeps asking for a login each time I minimize or close the app."* Not taste, a bug,
and a one-line one.

The session stored the account **id**, and restoring it looked that id up in **this
device's** user list. That works for a device account and cannot ever work for a studio
signed in against the cloud, whose id is the Supabase account's and was never in the local
list. Every lookup failed, every failure cleared the session as stale, and a real studio
met the sign-in card every time the phone reclaimed the tab. It has been broken for every
live tenant since live tenants existed; the demo and device accounts always worked, which
is why nothing caught it.

The session now remembers the account whole, plus whether it was live and which business.
A device account is still re-read from the list, so a role changed since last time takes
effect. A cloud account comes back from the session and `verifyLiveSession()` then asks
Supabase, which keeps and refreshes its own session, and re-enters through the same
`enterLiveStudio()` the sign-in form uses.

**One thing this must not become is a worse version of itself.** The first fix logged the
studio out when Supabase had no session, which is being ejected mid-job rather than merely
being asked to sign in. Found in a browser, not by the gate. It now stays open on device
data and stops claiming to be synced, which is what an app built to work offline should
do, and the gate holds that.

### One thing to decide: Amount due is not what the app chases

The invoice says **₦832,000 total, ₦432,000 due** because it adds tax and
shipping. What the app counts as owed — `orderOutstanding`, the receivables
list, the chase messages — is order value less discount less paid, with neither
tax nor shipping in it. On the same order that is ₦360,000, not ₦432,000.

**This is not new and it was not introduced here.** Shipping has been on the
invoice and out of the receivables for as long as both have existed; tax widens
the same gap. It was left alone deliberately: `orderNet` feeds finance, profit,
commissions, pots, plan limits and most of the 24 gates, and the spec was
explicit that quantity was the only structural change.

It is still a real question, and it is Kayode's: **does a studio chase the
invoice total or the order value?** Either answer is one small change —
fold tax and shipping into `orderNet`, or print a line on the invoice saying
which figure the reminders will quote. Nothing should be guessed at here,
because the wrong guess is a studio asking a client for the wrong money.

### Released, 22 September

Kayode: *"then deploy this with the new order setting."*

1. `node verify.js` — 24 gates green, `audit_safearea.js` and `audit_web.js` too
2. `APP_VERSION` and `CACHE` both to `layi-v44`, which `audit_build_stamp`
   checks agree, because a version that disagrees with the service worker
   reports a fix as landed while the browser still serves the build before it
3. Merged to `main` with the `netlify.toml` recipe at the top of `CLAUDE.md`,
   and the published directory checked on the merge commit before pushing


## The contact picker on iOS and Android — SCOPED, NOT BUILT, AND NOT WANTED

Asked for on 23 September, after the picker shipped working on Android only.

**Decided 23 September: neither option gets built. "dont build either, we will
just manual for now."** Typing a client in is what happens for now.

**What stays is the Android picker that already shipped in `layi-v45`.** It is
written, gated and invisible where the browser does not offer it, so there is
nothing to remove and nothing to maintain. An Android studio in October's
cohort gets it; everybody else types. Pulling it would be work in exchange for
less.

The scope below is kept because the support table is the part that gets
misremembered, and it already was once.

### First, a correction to what was said on 23 September

It was said here that Safari on iOS "does not expose contacts to a web page at
all". That is wrong, and the right version changes one option below.

Checked against MDN's compatibility data rather than from memory:

| Browser | Contact Picker |
|---|---|
| Chrome, Android | **80**, Feb 2020, on by default |
| Android WebView | 80 |
| Samsung Internet | 14.0 |
| **Safari, iOS** | **14.5, Apr 2021, behind an experimental preference** |
| Chrome / Edge / Firefox, desktop | never |
| Safari, macOS | never |

So Apple **implemented** it and has left it switched off for five years. It
sits in Settings → Safari → Advanced → Experimental Features. That is not a
product: nobody ships software that asks a customer to turn on an experimental
browser flag, and a flag Apple has sat on for five years is not one to build a
plan around. But it does mean the API is already there, so if Apple ever
enables it the existing `pickContact()` starts working on iPhones with no
release from us at all.

It also means **desktop has no picker either**, on any browser. That was never
mentioned and should have been.

### What exists today

`pickContact()` and `contactsSupported()` in `site/layi_dashboard.html`. The
button is drawn only where the API answers, so today: Chrome and Samsung
Internet on Android, including the installed PWA. Everywhere else it is absent
rather than dead. Nothing below removes this; it is the cheapest correct path
where it works.

### Option A — vCard import. Works everywhere, including iPhone and desktop

A file input that accepts `.vcf`, and a small parser for the four fields that
matter: `FN`/`N`, `TEL`, `EMAIL`, and `ADR` if it is there.

On an iPhone: Contacts → the person → Share Contact → Save to Files, then in
the app tap **Import contact card** → Files → pick it. Five or six taps, two
of them outside the app.

**That is worse than a picker and it should be described that way rather than
sold as one.** It is better than typing a Nigerian mobile number by hand and
it is the only thing that works on an iPhone today.

- Effort: **half a day to a day.** The parser is around sixty lines. The
  fiddly parts are real but known: folded lines (a vCard wraps at 75
  characters and continues with a leading space), quoted-printable encoding
  from older Android exports, and `TEL;TYPE=CELL` versus `TEL;TYPE=VOICE`.
- Cost: nothing.
- Risk: low. It is a file input and a string parser; nothing about it can
  break anything else.
- Also fixes desktop, where there has never been a picker.

### Option B — a native wrapper. A real picker on both platforms

Capacitor around the existing single file, plus
`@capacitor-community/contacts`. The app stays one HTML file; Capacitor wraps
it and exposes the native contact picker on both platforms.

This is not a contacts decision. It is a **distribution decision**, and it
should be made for its own reasons rather than for a phone book.

What it brings whether we want it or not:

- **Money:** Apple Developer Program **$99/year**, Google Play **$25** once.
- **Review:** every release waits on App Store review. Today a release is a
  `git push` and it is live in ninety seconds. That becomes a day or more, and
  two builds to keep in step with the web one.
- **Apple Guideline 4.2, minimum functionality.** A wrapper around a website
  gets rejected unless it does things a website cannot. Contacts plus offline
  plus push is a defensible case, not a guaranteed one.
- **Google Play and `READ_CONTACTS`.** Contacts is a sensitive permission. It
  needs a prominent in-app disclosure, a data-safety declaration, and Google
  may ask for a demonstration video and a written justification. Studios that
  decline the permission still need Option A as a fallback, so Option A gets
  built either way.
- **`NSContactsUsageDescription`** and a privacy manifest on the Apple side.
- **The single file stops being the asset it is.** `HANDOFF.md` calls
  no-build-step deployment a genuine asset, and it is: drop it on Netlify,
  done. Two store pipelines is the opposite of that, forever, not once.

- Effort: **3 to 5 days** to a first build accepted by both stores, if nothing
  is rejected. Add review turnaround. Then a permanent tax on every release.

### Recommendation

**Build Option A now. Do not go native for a phone book.**

A is cheap, works on his iPhone today, fixes desktop as a side effect, and is
needed as the fallback even if we go native later. B costs $99 a year, turns a
ninety-second release into a reviewed one, and gives up the thing that makes
this app cheap to ship, in exchange for saving four taps.

**Go native when there is a reason that is not contacts.** The honest
candidates are an App Store presence as a sales signal, and anything iOS
genuinely refuses the web. Web push is no longer one of those: iOS has
supported it in installed PWAs since 16.4. Which of those is worth $99 a year
and a review queue is a commercial call and Kayode's, not one to be made here.

### If Option A is wanted

One function, one button, one gate. The button sits beside the existing
**From contacts** so an Android studio sees both and an iPhone sees only the
import. `audit_invoice` would grow checks that a folded line, a
quoted-printable name and a `TEL;TYPE=CELL` all parse, and that a file that is
not a vCard is refused without throwing.


## The free trial is SILENT until Flutterwave, 21 September — no longer silent; G took the payment path and a trial that ends now makes the studio read-only rather than leaving it fully working

Kayode asked whether the trial, demo and partner buttons should all be
active while the app opens in November and tests in October. Checked
rather than guessed, and they are not the same kind of thing.

**Book a demo and Become a partner stay on.** Both are real forms that
post to Netlify AND to `submit_enquiry`, and seven enquiries are sitting in
the live console already: 4 demo, 1 partner, 1 contact, 1 early access.
They are conversations rather than product, and they are how October’s
cohort gets filled.

**The trial came off every page.** Three reasons, worst first:

1. The home page argued with itself. "Start your 14-day free trial" in
   gold, and two inches below a clock counting down 41 days until we open.
2. The dates did not work. A trial started that day ended **3 October**,
   **29 days before** the 1 November launch and before the October test
   had even finished.
3. It did not do what it said. No card form, so it sent people to the
   booking page. Zero of the 8 businesses had a trial running.

### It is a flag, not a date, and that is the point

`SITE.trial.live` is `false`. **1 November is when we OPEN, which is not
the same as when the card form starts working.** A button wired to a date
appears whether or not it can do anything, which is the exact fault being
fixed. A person turns it on in the release that connects Flutterwave.

`audit_web.js` follows the flag **both ways**, and that is mutation tested:

- `false` and the trial must be offered NOWHERE, trial.html noindex and out
  of the sitemap, and both priced plans must still lead with Book a demo,
  because a plan card with no action is worse than one with the wrong one.
- `true` and it must be on the cards, the hero, the header, the drawer and
  the footer, and the page must be findable again.

Flipping the flag to true with no buttons behind it turns 33 checks red.
So the flag cannot be flipped without the gate noticing, and the buttons
cannot come back without the flag.

**Nothing else moved.** trial.html, its terms, `start_free_trial()`,
`convert_trial_to_paid()`, `cancel_trial()` and the 41-check harness are
all exactly as they were, waiting.

### October is a test MONTH, not a 14-day trial

Kayode’s plan, 21 September: hand-pick individuals, invite them manually as
tenants, with a proposal sent to each. They get the chance to become the
first subscribers at launch if they want to keep using it.

That is a different shape from the trial and needs nothing from the trial
machinery: `inviteStudio` already takes a `cohort`, so October’s intake is
one tag and one count in the console.

**The proposal is written** and lives as a Claude doc rather than in this
repo, because it is a thing he sends to people rather than code:
https://claude.ai/code/artifact/ee3bae71-802d-46ac-8a65-274f4927cf9c

Five sections: what is being asked (run real work through it, say what
breaks, one call at the end), what they get (everything, free, no card),
what happens on 1 November (they choose, with the three prices), what we
promise about their records, and how to start.

**One decision is deliberately NOT in it: whether October testers get a
price advantage at launch.** Kayode said "the chance of becoming first
subscribers" and said nothing about a discount, so nothing was invented.
A founding rate is the obvious lever and it is his to pull; the doc is one
edit away from carrying it.

**Also not in it:** how many studios. The doc says "a small number" rather
than a figure, because a figure nobody has decided is a promise.

## Android, not just iPhone

Kayode: "please think of android screens too not jus IOS". Fair: the sweep
above was 375px, which is an iPhone. **The most common Android width is 360,
which is NARROWER than anything that had been tested**, and the repo’s own
documented floor is 320.

| Width | Device | Pricing | Home | Sideways scroll |
|---|---|---|---|---|
| 320 | the floor | 5.77 screens | 2.39 | none |
| 360 | most Android | 4.78 | 2.19 | none |
| 375 | iPhone | 4.58 | 2.15 | none |
| 412 | Pixel | 3.77 | 1.94 | none |

Nothing overflows at any of the four, the comparison table scrolls 0px
sideways at all of them, and the plan columns hold their measured 60px even
at 320 where that leaves only 140px for the feature name.

### What 320 turned up: forty rows and no column headings

By row twenty the Basic / Pro / Bespoke heading has scrolled away, and
three columns of ticks mean nothing without it. You can see that something
is included without being able to say in WHICH plan. It is worse on Android
because a 360 or 320 screen puts more rows between you and the heading.

The heading is sticky now, parked at 66px so it sits under the page header
rather than behind it. Phone only; the desktop table is unchanged and
checked to still be `position:static`.

**Sticky goes on the CELLS, not on the `thead`.** A `thead` is not a
positionable box in most engines and the rule is silently ignored there,
which looks exactly like it working until you scroll.

## The phone sweep, 20 September: all fifteen pages

Every page measured at 375px on the live site. **Nothing scrolls sideways**
anywhere, and the one real bug found is below.

| Page | Screens |
|---|---|
| trial | 1.19 |
| products | 1.35 |
| 404 | 1.38 |
| thanks | 1.46 |
| book | 1.74 |
| home | 2.15 |
| terms | 2.17 |
| waitlist | 2.18 |
| faq | 2.23 |
| privacy | 2.31 |
| about | 2.52 |
| contact | 2.69 |
| partners | 2.83 |
| pricing | 4.58 |

### THE BUG: iOS was zooming the page on every form field

Safari on iPhone treats an input whose font is under 16px as too small to
read and **zooms the page in when it takes focus. It does not zoom back
out.** So the rest of the form is filled in on a page that is now wider
than the screen and scrolling sideways.

Every field on the site was 15px: 8 on book, 12 on contact, 15 on waitlist,
10 on partners. One pixel of design costing the whole form on the device
most people use, and on the pages that are the entire point of the site.

16px on the phone, 15 everywhere else. It is now a gate, and the gate is
mutation tested: putting it back to 15px turns it red. **It had to be a
check rather than something to remember, because it is invisible on a
desktop browser, which is where all of this gets built.** Same reason the
safe-area gate exists.

### Three things that look wrong in a measurement and are not

- **`minFont: 0` on pricing.** The comparison table renders Yes and Not
  included as a tick and a dash by setting `font-size:0` and drawing the
  glyph in `::before`. The words are still in the HTML and still read out.
- **A `.wrap` on the home page reports 16px of horizontal overflow.** That
  is the trade tiles: a deliberate full-bleed carousel, 1,656px of tiles in
  a 375px scroller, bleeding past the wrap’s gutters on purpose. The
  document itself does not scroll sideways, which is the thing that matters.
- **`reviews.html` 302s to the home page.** Deliberate and documented in
  `web/_redirects`: there are no reviews yet, the section is `hidden`, and
  nothing visibly links to it.

### Checked and fine

The drawer opens over the whole screen, locks the body, lists nine links
with a smallest tap target of 49px, and closes again. The footer sits at
the bottom on every short page. No page anywhere scrolls sideways.

## Launch day, a floating footer, and a note that would not die

### The countdown takes the waiting list with it

The clock removed itself at zero and left "Join waitlist" on a row of its
own with a gap where the numbers had been. The WHOLE row goes now.

Kayode: "there’s no need for a join waitlist when the timer goes off, they
work today, waitlist ends when the timer ends." A waiting list is for a
thing you cannot have yet. The morning it opens, the answer to "how do I
get in" stops being "wait" and becomes the trial button three inches above
it, and a list still offering to queue you is the site contradicting itself
on the one day it matters.

**Tested by moving `launchDate` to 2020 and loading the page**, not by
reading the code: clock gone, row gone, no link to the waiting list left
anywhere on the site, three buttons closed up with no hole. Then the real
date went back and the clock came back at 41 days.

It is the only link to `waitlist.html` on the site, so removing that row
retires the offer rather than hiding one of several doors.

### A near miss worth writing down: hrefs differ live

**Netlify serves pretty URLs.** `waitlist.html` in the source is `/waitlist`
in the live DOM. So a selector like `a[href$="waitlist.html"]` matches
locally and matches NOTHING on the live site.

The first version of the launch-day change used exactly that selector, to
move the button rather than remove it. It passed every local test and would
have silently done nothing in production, on the one morning it runs, with
no error and nobody watching. Kayode changed his mind about the behaviour
before it shipped, which is the only reason it did not go out; the selector
was wrong either way and the local test could never have shown it.

It was caught afterwards because a verification query used the same bad
selector against the live page and reported the waiting list as already
gone while the clock was still running at 41 days. The wrong answer came
from the check rather than the site, which is its own lesson: a probe is
code too.

**The rule:** never key JavaScript off an href string. The remaining one in
`site.js` is `a[href^="#"]`, which is an in-page anchor and is not rewritten.
Everything else selects on a class or a data attribute, which is what the
HTML controls and Netlify does not.

### The footer was floating on short pages

`trial.html`, `thanks.html` and `404.html` are all shorter than a desktop
window, so the footer ended where the content ended and the rest of the
screen was empty below it. It reads as though the page failed to load.

The body is a flex column with `main` taking the slack. The drawer is
`position:fixed` and the skip link is absolute, so neither is a flex child
and nothing else moved. `svh` rather than `vh`, because on a phone `vh` is
the tallest the viewport ever gets and every page would gain a scrollbar it
does not need. Verified at 1900x1300: zero gap on all three, long pages
unaffected.

### The note I was asked to remove, twice

"i dont want this notes anywhere, i said this a lot of times". He had. The
first pass took out the long version and left a SHORTER one in its place,
which is not removing it.

It is a gate now rather than a memory: no page may carry `class="trial-note"`
and the stylesheet may not keep a hook for one. A styled class for a thing
that should not exist is an invitation to reattach it.

### The FAQ order, his

My guess was a buying journey with money first. His is **The software, your
data, and us > Getting started > Paying for it > The partner programme**:
the product first and the money third, which reads as wanting somebody to
understand what the thing is before being asked what it costs.

## The repeated trial line, the footer again, and the FAQ order

### The trial terms are said once now, not five times

They were under the home hero, on both plan cards, and twice on the trial
page. All five are gone at Kayode’s request.

**What did NOT go, and must not:** the trial page still states all four
facts in its own bullet list. How long it runs, that a card is required,
that day 15 is the first charge, and that it can be cancelled. Repeating
the sentence beside four buttons was what he objected to; a "Start your
14-day free trial" button with the card mentioned nowhere on the site
would be the exact mismatch the trial build exists to avoid.

So the gate moved rather than being deleted. It used to require the exact
sentence beside every call to action. It now requires that the sentence is
NOT repeated, that trial.html states each of the four facts separately, and
the sweep for "no card needed" still runs on every page. Checking the four
facts one at a time rather than as one string leaves the wording Kayode’s
to change while the facts stay ours to keep.

### The footer, desktop this time

| | Before | Now |
|---|---|---|
| Desktop footer | 398px | **310px** |
| Desktop tap target | 17px | **25px** |

The same bug as the phone: the row kept the body line height and the
anchor sat on it with no padding, so the space was dead AND not a target.

**"Refer a business" is gone.** It pointed at `partners.html`, the same
place as "Become a partner", in the same column.

**It saved nothing on the phone, as predicted.** Product and Company sit
side by side and the row is as tall as the longer one. Company went from
six links to five; Product still has six; the phone footer is still 401px.
Links have to come out in PAIRS to shorten it, and that is a navigation
decision rather than a spacing one.

### The FAQ

Rows tightened on desktop and again on the phone: 2.42 screens to **2.25**.

**The sections were reordered, and the order is a guess worth checking.**
He asked for them rearranged without saying how. They now run in the order
somebody meets them: **Paying for it** first, because most people arrive
from the pricing page with a question about money; then **The software,
your data, and us**, which is what they would be buying; then **Getting
started**, which is after they have; and **The partner programme** last,
because it is a different reader entirely.

## The footer on a phone, and a tap target that was not one

461px under every page, which is more than half a screen. Now **401px**,
and pricing is 4.69 screens.

**Most of it came from one thing, and it was a bug rather than a
preference.** Each footer link row was 26px tall of which only 16px was
clickable: the `li` kept the body line height and the anchor sat on that
line box with no padding of its own. So the extra 10px was dead space AND
not a tap target, which is the worst of both. The leading came off the li
and went back on the anchor as real padding, so the row got SHORTER and the
thing you aim at got BIGGER: 23px row, 22px tap target, up from 16.

That supersedes the note from earlier today that said the footer links were
left small on purpose and that making them comfortable would cost 250px.
It would have, as padding on top of what was there. Replacing the dead
space rather than adding to it costs nothing.

**Nothing was removed.** What is in the footer is a navigation decision
rather than a spacing one.

### What is left, and it is not spacing

The phone footer is now essentially `links in the longest column x 23px`.
Product and Company have six each and sit side by side, so the row is as
tall as six links whatever the other column does. **Taking a link out of
one column alone saves nothing**, which is worth knowing before anybody
tries it: they have to come out in pairs.

One duplicate exists and is worth fixing for its own sake rather than for
height: **Become a partner** and **Refer a business** both point at
`partners.html`. Two links, one destination, in the same column.

Desktop was deliberately not touched: 398px, and the 17px tap target there
is a mouse rather than a thumb.

## The pricing cards, tightened

Kayode: "cut off the excess spaces on each of the tier card / tighten the
line spaces too / i am trying to strip down the scrolling on phone version".

| | Before | After |
|---|---|---|
| Pricing on a phone | 5.37 screens | **4.76** |
| The three cards | 1,855px | 1,525px |
| The comparison table | 1,497px | 1,335px |

**Two of the three crossed-out lines on Basic were already on the Pro card
in other words.** Reminders and the chase list, and a second studio, were
both there. So Basic was paying for them in vertical space and telling
nobody anything new. They are gone from Basic and payroll, which was on
neither card, joins Pro. The list now reads forwards: what Pro adds IS
what Basic does not have.

The gate check moved with it. It used to count `class="no"` on the entry
card and require at least two; it now requires NO card to cross anything
off, and separately asserts that Pro names all three capabilities. Counting
crosses would have passed a Basic card that said nothing at all.

**Bespoke’s empty bottom was `align-items:stretch`**, making every card as
tall as the tallest. Fine when the lists are a similar length; Bespoke has
five bullets against Pro’s eight, so it was carrying three bullets of
nothing. `start` lets each card be its own height, and the desktop spread
is now 149px rather than a hole.

**`min-height` on `.who` and `.price-note` is a three-column problem.** It
keeps the prices level across the row. On a phone the cards are stacked and
there is nothing to line up with, so on the phone it is pure scrolling and
both are dropped there rather than everywhere.

**The card collapse button lost its count.** It said "See all 8 features"
and "See all 5 features", which made three buttons look like three
different controls and invited a comparison of list LENGTHS. It is "See
more" on all three now.

**One thing the currency change had left behind:** the pricing hero still
said "Shown and invoiced in your own currency" with one currency on the
page. It says naira, and a check now fails if a choice is offered in words
while none is offered in the interface.

## Naira only, and the end of a three-day currency saga

Kayode, 20 September: "lets revert back to naira, no currency change for
now, just naira so we dont cause confusuion, we can always add those when
the app is ready to go international".

The picker is gone and five of the six currencies with it. Those five were
SEEDS: dollars, pounds, Canadian dollars, euros and cedis, worked out from
the naira price at a rate nobody had agreed and nobody was going to honour.
Fine in a spreadsheet, not fine on a pricing page, because the person
reading it cannot tell a seeded price from a real one.

**Three versions of the same mistake in three days, which is the part worth
keeping.** Each one was a way of letting something that was not a decision
behave like one:

| | What it was | How it went wrong |
|---|---|---|
| 18 Sep | a guess from the time zone and language | written to storage exactly like a choice, so it beat the naira default for ever on every returning browser |
| 20 Sep, morning | a remembered choice under a new key | correct, and still meant Kayode saw pounds and reported the default as broken |
| 20 Sep, evening | six currencies, five of them seeded | a price on the page that nobody had agreed to honour |

Nothing is stored and nothing is read now. Whatever is still in a visitor’s
browser from either scheme is ignored, so everybody sees naira from the
first paint. Proved by planting both `tlb_ccy` and `tlb_ccy2` and loading
the page.

**To go international**, the note is written at the site of each removal:
`currencies` in `web/js/config.js`, `buildCcyPicker()` in `web/js/site.js`,
the `ccy-slot` span on pricing.html, and three checks in `audit_web.js`.
The price table and `paint()` already handle several currencies, so it is
putting rows back with real agreed prices rather than rebuilding anything.

**A gate check bit me while doing it**, worth one line: the first version
asserted the source did not contain `remembered()`, which failed on the
COMMENT explaining why the function had been removed. A check that a name
is absent is always tripped by the note saying it is absent. Name the
storage, not the function.

## THE 14 DAY TRIAL — applied and live, except the card step

Kayode asked for it on 20 September, billing and website together, and for
both halves to be proved in Flutterwave test mode.

**The half that decides what is true is built and green.** 41 checks in
`supabase/tests/trial_harness.mjs`, covering exactly the two scenarios he
asked for: a trial that converts and a trial that is cancelled.

**The half that talks to Flutterwave is not, and could not be.** There is
no account, no key, and the standing rule is that the secret key is set by
Kayode server-side and never reaches this repo. So there is nothing to run
a test-mode charge against. What was done instead was to build everything
the charge lands on, so that when the webhook exists it is a third caller
of two functions that are already proved rather than a new set of rules.

### The rule that mattered most

A free trial plus a referral programme is a machine for paying commission
on revenue that never arrived. Fourteen days is long enough to sign up,
collect 8% of a subscription nobody paid for, and walk away.

So it is enforced twice. `partner_accrue_month` skips a business still on
trial, which is the engine doing the right thing. And a trigger on
`partner_ledger` REFUSES any accrual for a referral whose business has
never had a completed payment, which is the engine being unable to do the
wrong thing: not by hand, not from the console, not from a future webhook
written by somebody who has not read the file.

**Mutation tested.** Breaking `app.has_paid()` so it always returns true
turns six checks red. The suite is not passing by accident.

It also caught a fixture: `referral_fraud_harness` was seeding referrals as
"subscribed" by setting a date and nothing else, which is now a state the
database says cannot exist. Those two fixtures book a real payment now.

### Two decisions worth knowing about

**A trial now gets Pro ceilings, 5 studios and 50 logins, not 1 and 3.**
"Full Pro access" is a sentence with a consequence: a studio told that and
then refused a second studio would be right to say we had lied. The card
requirement is what makes it safe to hand out. `plan_limits_harness` used
to assert 1 and 3 and now asserts it equals Pro.

**`subscribed_on` finally has one writer.** No migration in this repo had
ever set it; it was written by hand, and it is the field the whole twelve
month commission clock counts from. `convert_trial_to_paid()` is now the
only thing that sets it.

### The website half is built and deliberately NOT live

Trial primary on Basic and Pro with Book a demo demoted, a primary call to
action in the hero, the trial in the nav, the drawer and the footer, and
Kayode’s exact line beside every one of them. `audit_web.js` reads the 14
out of the MIGRATION and fails if the pricing page disagrees with it, so
the two cannot drift.

**It is live, indexed and in the sitemap.** Kayode was shown the risk and
chose to ship the foundation anyway: "let’s get the foundation set so when
the keys land and flutterwave accounts land, its very easy to proceed."

So the one thing that is not true yet is stated here rather than buried.
The page says "Card required, nothing charged until day 15" and there is no
card form, because there is no Flutterwave. The button goes to the booking
page and a person sets the trial up, which an operator really can do:
`start_free_trial()` is applied and proved. **When the keys land, the only
thing that changes on the website is that button’s href.**

Applied to `eskubrbgbcbaejynjxvh` on 20 September. Verified after: trial
ceilings 5/50 matching Pro, the three trial columns, the commission guard
trigger attached, all five functions present, and neither anon nor
authenticated able to start a trial.

A side effect worth knowing: the demo `LAYI` account was over its ceiling
at 4 studios against a trial limit of 1. Moving the trial to Pro’s ceilings
cleared it, so nothing on the live project is over a limit any more.

### What is needed to finish it

Everything in the "What I need from you" table in BILLING.md, unchanged:
the dedicated Flutterwave account in test mode, the public key, the secret
key set by Kayode as an Edge Function secret, the webhook secret hash, and
the five decisions. Nothing here should be pasted into a chat message.

## Two bugs that both looked like something else

Both were reported on 20 September as "you did not do what I asked". Both
times the work had been done and something older was hiding it. Worth
keeping together, because the shape repeats: **a stale copy beat a correct
one, and nothing on the page could say so.**

### The screenshots that would not update

Kayode saw the old LAYI captures on the live site, sidebar and all, and
asked whether it was a regression, a bug or a bad upload. It was none of
them. All six live files were byte-identical to the repo, checked by hash.

They are served with `Cache-Control: public, max-age=604800` under filenames
that never change, so any browser that had loaded the old capture kept
drawing it from disk for a week. A hard refresh would have shown the new
one. **Nothing in the deploy was wrong and nothing in the deploy could have
fixed it.**

Every screenshot src now carries `?v=2`, and `audit_web.js` REQUIRES one.
A recapture that keeps the filename and forgets to bump the version is
invisible to every visitor who has been here that week, so the gate fails
the build rather than letting it ship to nobody. Bump the number on every
recapture. The gate also strips the query before checking the file exists,
because the query is a cache bust and not part of a filename.

### The naira default that was done and could not work

The picker opened in pounds on his machine. `setCcy(remembered() || 'NGN')`
was correct and had been since the morning.

**Before 20 September the page GUESSED a currency from the time zone and the
language, and wrote that guess to localStorage exactly as if somebody had
chosen it.** From then on the guess beat the default for ever. His browser
was replaying a guess made in August.

The first answer given was "that is your browser, not the page", which was
true and useless: every returning visitor had the same stuck value, and no
visitor can be told to clear their storage. The key is now `tlb_ccy2`, so
every old value is ignored and only a currency picked from the picker is
remembered. Proved on the live site by planting `tlb_ccy=GBP` and watching
pricing still open on naira at 20,000 and 49,000.

**The rule worth keeping:** never write a guess into the same place as a
choice. Once it is there, nothing downstream can tell them apart, and the
only way out is a new key.

## Products and the FAQ, 20 September

**Products is just the feature lists now.** "no explanations or long
stories". Every pane is the title and one list of bullets; the narrative
sub-heading and the paragraph under it are gone from all six. The Money
pane was six cards of heading-plus-paragraph and is now six bullets in the
same shape as the rest, carrying his sentences across rather than rewriting
them. Screenshots stayed, because they are the proof and he did not ask for
them to go. 1.5 screens to 1.4 on a phone.

**The FAQ was repeating itself in the answers, not the questions.** Three
promised the same export in different words, three explained the same 8%,
two explained the same 31 day hold. Each fact is now stated once, where
somebody would look for it. "Is it recurring, or only the first payment?"
and "Is the rate the same for every partner?" were one question asked twice
and are now "How much do I earn, and for how long?".

| | Before | After |
|---|---|---|
| Questions | 25 | 24 |
| Words in answers | 1,098 | 873 |
| Average answer | 44 words | 36 |

Four sections kept, which he asked for by name. Also reconciled: "How do I
pay?" said bank transfer or card while the next answer said we never take a
card. Both true, and together they read as a contradiction. It now says we
do not keep the card, which is what was meant.

**Still open:** the FAQ tone is a judgement call rather than a fact. He
asked for it to sound like a person wrote it and approved the deploy without
reading the new wording first, so it is worth him reading once on the live
site.

## SHIPPED 20 September 2026, and applied

The whole of this session went out, database first. `main` → `3eec43b` (a
merge), `admin-deploy` → `e110ffb`, and the two differ only by
`netlify.toml`, as intended.

**The order mattered and is the reason nothing broke.** The live database
had been moved onto the TIERED partner programme on 19 September while
every page in this tree said a flat 8%. Pushing either branch first would
have put the website and the database into open disagreement, in public,
about how much money a partner earns. So:

1. the five migrations, in filename order
2. `admin-api` redeployed (version 10 → 11, `verify_jwt` kept on)
3. the pre-flight queries
4. `admin-deploy` pushed — the console and the portal
5. `site/sw.js` bumped to `layi-v43`, merged to `main` with the
   `netlify.toml` recipe, pushed — the customer app and the website

### What the pre-flight actually found

| Check | Answer |
|---|---|
| Over a plan ceiling | **one**: `LAYI`, trial, 4 studios against 1. Known, deliberate, and what the console’s "Over plan" pill is for. Nothing was taken from it: the triggers only refuse an INSERT. |
| Referral codes backfilled | 8 businesses, 8 codes, none missing |
| Rate bands | 1 band at 8%, the three tiered ones deleted |
| Plan features | 10 in the catalogue, Pro has 10, **Basic has 0** |
| `partner_milestones` | dropped |
| New triggers | all 10 present |
| `anon`/`authenticated` write on the new tables | none |

`partner_milestones` held four definition rows (5→25k, 10→50k, 20→100k,
30→150k) and no awards, so dropping it lost a ladder nobody had climbed.
Earned money lives in `partner_ledger`, which was not touched.

### Verified on the live sites rather than assumed

- `app.thelabelboard.com` serves the **customer app** at `layi-v43`, not the
  console. The `netlify.toml` trap did not fire, and `publish = "site"` was
  confirmed on the merge commit itself before the push.
- `admin.` and `partners.` serve the console and the portal, both in Fraunces
- the story reads 15px at 1440 and 12px on a phone
- `referrals.html` returns **404**: deleted, not unlinked
- pricing opens in **naira** at ₦20,000 and ₦49,000, with no tier language
  anywhere. (It first appeared to open in GBP. That was this browser’s own
  remembered `tlb_ccy`, not the page. Worth knowing before somebody reports
  it as a bug: the default is NGN, and a remembered choice beats it.)
- partners.html is the seven lines and the form, 1,898 characters, 8% and
  twelve months, no tiers

### Two things this turned up, neither fixed

**`supabase/.temp/linked-project.json` is stale and points somewhere else.**
It names `gcdrkoitjqwbidcfgyzl` "The Label Board". The live project the apps
actually talk to is `eskubrbgbcbaejynjxvh`, which is where everything above
was applied. The file is gitignored CLI cache, so it misleads only whoever
runs `supabase link` next. Confirmed the right way round: all 31 applied
migration names line up with this repo’s files, ending in yesterday’s three.

**Leaked password protection is off** in Supabase Auth. Pre-existing, not
from this release, and an owner-only settings change. Kayode’s to turn on.

The security linter reports nothing new. The three `my_*` functions being
callable by `authenticated` is the design: each one is scoped by
`app.in_scope()` or `app.current_partner()` and can only ever answer about
the caller.

## The story type scale, and a rule that came out of it

Our story reads 15px on a wide screen, 13 on a tablet, 12 on a phone. It
took four passes, because the size was asked for without a device and I
applied it to all three: "font size 12 is a good enough size" meant the
laptop, and 12 on a laptop is not 12 on a phone.

**One of the three was dead.** The tablet rule was sitting inside a
`max-width:680px` block, and a later `680px` block further down the file
set 12px over the top of it, so a tablet silently got the desktop size and
the middle step never existed. It is in the story’s own `max-width:900px`
block now. The lesson is the same one this stylesheet keeps teaching: this
file has several phone blocks appended at different times, and a rule’s
position decides whether it renders at all. Measure the rendered size in a
browser rather than reading the declaration.

**Still open, and Kayode’s call.** At 15px the story line is 143
characters on an 1848px screen, against a comfortable 60 to 90. He asked
for the column not to be narrowed, so the fix, if he ever wants one, is
two columns on wide screens rather than a narrower single one.

## The phone pass, 20 September

Two attempts. The first one was wrong and is worth recording.

**What went wrong.** Kayode asked to check the phone sizes, with "no long
scrolling, not too much details". I read the small numbers as faults and
raised eight of them: footer links 12.5 to 14, trade tile lists 11.5 to 13,
tabs 12 to 13, buttons 12.5 to 13.5, and so on. He caught it: "you table
looks like increase rather than a decrease that i asked for."

He had already asked for the opposite on 18 September, in a comment sitting
in this very stylesheet: "strip down all pages and tabs sizes for mobile
view especially font sizes." Raising them also made most pages LONGER,
which is the thing he was asking to fix. Two instructions pointing the same
way, and I went against both.

**The lesson.** Small type and a small tap target are different faults with
different fixes. A 15px tall footer link is hard to hit; the answer is
padding, not a bigger word. And when a measurement looks like a fault, check
whether it was a decision first. This one was, and it was written down eight
lines above where I was working.

**What the second attempt did.** Reverted every size. Then took out SPACE
rather than growing anything: section padding from the 32px clamp floor to
22, plan card padding, feature list rhythm, table row padding, FAQ summary
padding, footer padding. Not one font size changed, not one word removed.

| Page | Before | After |
|---|---|---|
| pricing | 6.5 | 5.9 |
| faq | 3.8 | 3.6 |
| about | 3.3 | 3.2 |
| partners | 3.2 | 3.0 |
| contact | 2.9 | 2.8 |
| waitlist | 2.4 | 2.3 |
| home | 2.3 | 2.2 |
| book | 1.9 | 1.8 |
| products | 1.7 | 1.6 |

No page scrolls sideways at 375. The footer also still declared three list
columns on the phone after Your trade came out, so the right third was an
empty hole; that is fixed and was a real bug rather than a preference.

**The third pass took the type down**, which is what he asked for twice and
what the first pass had gone against. Body text 14 to 13, ledes 14.5 to
13.5, h1 29 to 26, h2 20 to 18, card text 13 to 12.5, FAQ answers 13.5 to
12.5, tabs 12 to 11.5, buttons 12.5 to 12, table cells 13.5 to 11.

### The comparison table now fits the screen

It used to be `min-width:540px` inside a horizontal scroller, so a phone
swiped sideways through it. Three changes and it fits 375 with none:

- `table-layout:fixed` with the three plan columns pinned, so the feature
  name takes what is left instead of four columns negotiating.
- **Yes and Not included render as a tick and a dash.** This is what makes
  it possible: "Not included" is twelve characters holding open a column
  that carries one bit of information. The words are still in the HTML and
  still read out; only their rendering changes.
- The plan columns are **60px**, which is measured rather than guessed. At
  10.5px the word "agreement" renders at 54px and needs 60 with its
  padding. 52 broke it as "agreeme / nt" and 56 as "agreemen / t"; both
  were guesses, and the third attempt measured the text with a canvas
  instead. Worth remembering: when a box is one word too narrow, measure
  the word.

The table went from 2.6 screens to 1.7 and from a sideways scroll to none.
The "swipe the table sideways" hint hides itself, because it would now be
a lie.

| Page | Start of day | Now |
|---|---|---|
| pricing | 6.5 | **5.1** |
| faq | 3.8 | 3.4 |
| about | 3.3 | 3.0 |
| partners | 3.2 | 2.9 |
| contact | 2.9 | 2.8 |
| privacy | 2.6 | 2.4 |
| terms | 2.4 | 2.2 |
| waitlist | 2.4 | 2.3 |
| home | 2.3 | 2.2 |
| book | 1.9 | 1.8 |
| thanks | 1.7 | 1.5 |
| 404 | 1.6 | 1.5 |
| features | 1.7 | 1.5 |
| reviews | 1.5 | 1.3 |

Nothing scrolls sideways on any of the fourteen. Pricing is still the
longest at 5.1, and what is left of it is three stacked plan cards (1.9)
and the table (1.7). Neither can shrink further without taking something
out of the cards, which is a content decision.

## Flutterwave billing: planned, not built — SUPERSEDED 29 September, see the top of this file

`BILLING.md` holds the plan. Seven phases, each ending in something
demonstrable. It is waiting on five decisions and a test-mode account.
The recommendation is tokenised charges over Flutterwave Payment Plans,
because the plan gates, the suspension rules and the commission engine all
already read from our database and Payment Plans would put the schedule
somewhere else.

## A fourth pass on the website, 20 September

| Change | Where |
|---|---|
| The seven billing questions moved to the FAQ | off `pricing.html`, onto `faq.html` as a fourth group |
| The footer link is now "Frequently asked questions" | was "Questions and answers" |
| Three sections deleted | `features.html`: "Not only for tailors", "Bring what you already have", "The fastest way to judge it is to open it" |
| The Your trade column is gone from the footer | every item was an anchor into the home page, not a page of its own |
| "Made in Lagos" is gone from the footer | |

`faq.html` is now four groups and 25 questions with none repeated. It is the
only place on the site that holds questions.

Five gate checks were re-aimed rather than the copy being put back:

- The product page no longer lists the trades, so only the site-wide check
  remains. Asking the product page specifically would be asking for the
  copy back.
- `CRAFT_SAYS` mapped each craft to ONE word, and the only place the site
  said "garment" was the lede that was removed. The home page has spoken to
  those studios all along, as bespoke tailors and ready to wear, so the map
  takes a list now. One word made it a check about vocabulary rather than
  about whether a studio sees itself on the site.
- The `on-light` floor came down from 12 to 8, which the site still clears.
- The invoice-only route is checked on the Bespoke CARD, not on the words
  "Talk to us", which had moved to the FAQ with the billing questions. The
  check had started passing on a different part of the page from the one it
  was written about, which is the quiet way a gate stops meaning anything.
- `.ftr-top` declared five columns and now has four children, which left a
  dead column on the right.

## The sections Kayode asked to be removed, finished

He screenshotted seven regions of the site and asked for all of them out.
The first pass removed some, moved some and left the rest, which he had to
raise twice: "if i want them, i wont ask that they been taken out".

Now out in full:

| Page | Gone |
|---|---|
| Home | the 22/5/0/1 strip, "The loop that closes itself", "See it with your own orders in it" |
| Pricing | the November waiting list band, the 0%/Unlimited/1/100% strip, "What the fee is standing next to", "Try it before you decide anything", "Neither of the two fit?" (folded into the Bespoke card as asked) |
| Partners | the whole page, replaced with the seven lines he sent |
| About | "Why it is called The Label Board", the questions list, "Come and see whether it fits your shop" |
| Support | "Things people ask in the first month" |

The three question lists are on `faq.html`, seventeen questions with none
repeated. Two gate checks went with the home strip: they asserted the
screen count and the role count that the strip printed. The check goes
with the claim rather than the claim being restored to keep a gate quiet.

**`waitlist.html` is still reachable** from the home hero, so removing the
pricing band did not orphan it.

## The plans are enforced now, 20 September

Was open on this list for one day. Kayode: "Build the gates properly, now
— this needs to be set up correctly before launch, not left open."

`PLAN_FEATURES` held one key, `chase`, and the comparison table marked
eight rows "Not included" for Basic that nothing enforced. There are ten
features now and the database holds every one of them.

| Feature | Enforced on | How |
|---|---|---|
| inventory | `app_state` `layi_dash_supplies` | trigger |
| suppliers | `app_state` `layi_dash_bills`, and the `suppliers` table | trigger |
| funds | `app_state` `layi_dash_pots` | trigger |
| team | `app_state` `_attendance` `_leave` `_shifts`, and the `attendance` table | trigger |
| marketing | `app_state` `layi_dash_campaigns` | trigger |
| companylog | `app_state` `layi_dash_log` `layi_dash_anns` | trigger |
| payroll | `staff.basic`, the rate every payroll figure is computed from | trigger |
| chase, reporting, reports | nothing | see below |

**Writes are blocked, reads are not.** A studio that drops from Pro to
Basic keeps everything it had and cannot add more, which is the rule
`audit_tiers` has had since the beginning. A new Basic account has nothing
in those keys, so reads return nothing anyway.

**Three features have no server surface and it is better to say so.**
Sending a reminder is a `wa.me` link opened on the device, with no server
in the path until we send messages ourselves. Reporting lines and full
reports are read-side arithmetic over rows Basic legitimately holds. All
three are gated in the app and listed in `my_plan_features()`, so a client
cannot grant itself one, but somebody determined with the anon key could
still compute them. What they cannot do is STORE anything.

Proved twice. `plan_feature_harness.mjs` (85) refuses each write on Basic
and accepts the identical write on Pro, including from a signed-in Basic
owner going straight at the table with no app in the way.
`audit_tiers.js` section 11 replaces each view’s render function with a
counter and shows it never runs on Basic and does run on Pro. Both were
mutation tested: giving Basic `funds` fails on the feature list AND on the
screen drawing.

**Still open:** `chase` cannot be enforced until reminders are sent by us
rather than handed to WhatsApp on the device. That is the one gate in the
ten that is still only a nudge.

## The comparison table, reconciled 20 September

Six discrepancies between the table, the pricing cards and the app. Five
fixed, one left for the decision above.

| # | What was wrong | Fixed to |
|---|---|---|
| 1 | The receivables rows were missing entirely, and they are the one real Basic-versus-Pro capability in the software | Added "See who owes you" (Basic: Yes, view only) and "Chase list and payment reminders" (Basic: Not included) |
| 2 | Table said "Six roles with permissions"; `defaultRoles()` returns five and the home page strip says five | "Five roles with permissions, and you can add your own" |
| 3 | Pro card sold "Client fitting records and measurement history" while the table gave "Customers and full measurements" to Basic. The app gates neither | The card line removed. Basic gets measurements and fitting history |
| 4 | Table said Pro had no priority support; the Pro card and the operator console both say it does | Table: Pro Yes |
| 5 | "Reporting lines, so managers see their own team" was on the Pro card and had no row | Row added, Pro and Bespoke |
| 6 | Onboarding: table Basic "Self serve", Pro Yes | Checked, already agreed with the cards. No change |

Three gate checks were added so the table and the cards cannot contradict
each other again: the roles row is counted against the app, the Priority
support row is compared with the Pro card, and the receivables rows have
to exist.

## APPLIED AND SHIPPED — 20 September, part three

Everything from parts one and two below, PLUS a fifth migration. All five
were applied to `eskubrbgbcbaejynjxvh` on 20 September and `admin-api` was
redeployed in the same release. The sections below are kept as the record
of what went in and in what order, not as a list of things still to do.

| Applied, in this order | What it does |
|---|---|
| `20260920100000_plan_limits.sql` | Studio and login ceilings, enforced by triggers |
| `20260920110000_partner_flat_commission.sql` | One 8% band, the twelve month clock |
| `20260920120000_console_plan_and_partner_usage.sql` | What the console reads |
| `20260920130000_one_referral_programme.sql` | Every customer is a referrer, and the anti-fraud |
| `20260920140000_plan_feature_gates.sql` | **New.** Basic cannot write a Pro feature, by app or by hand |

`admin-api` now also serves `partnerCommission`, `setStudioLimits`,
`referralRisk` and `setPayoutFrozen`, and its `partners` action reads a
summary rather than the table. It has to be redeployed in the same release.

### The fourth migration is the one to read before applying

It is the only one that changes what happens on every future SIGNUP:
`app.provision_studio()` now also creates a `partners` row for the new
studio and, if the account carried a `referral_code` in its metadata,
attaches the referral. It also backfills a code for every business that
already exists.

Two things to know before it runs:

1. **The backfill skips a business with no active owner**, because a code
   belongs to a person. Those get one the day somebody signs in. Expect the
   count of new `partners` rows to be lower than the count of businesses.
2. **An existing partner who is also a customer is converted rather than
   duplicated**: their row gets `business_id` and `kind = 'customer'`.

### Pre-flight, after applying

```sql
-- who is over a plan limit (they will ring)
select b.name, b.plan, u.studios, u.max_studios, u.seats, u.max_seats
from public.businesses b cross join lateral app.usage_for(b.id) u
where (u.max_studios is not null and u.studios > u.max_studios)
   or (u.max_seats   is not null and u.seats   > u.max_seats);

-- every business should now have a code, or have no owner yet
select count(*) filter (where p.id is not null) as with_code,
       count(*) filter (where p.id is null)     as without_code
from public.businesses b
left join public.partners p on p.business_id = b.id;

-- and nothing should be flagged on day one
select kind, count(*) from public.platform_referral_risk() group by 1;
```

### What changed in part two

**One referral programme.** Every business gets a code on its first day.
Outside partners and customers are the same table and the same 8%.
`referrals.html` and its free-month scheme are deleted.

**Anti-fraud, built in rather than bolted on.** Self-referral refused on
four axes, one payment method per business, attribution permanent, churn or
refund inside the 31 day hold voiding pending commission, a per-referrer
payout freeze, and a risk list for the console. `referral_fraud_harness`
proves the two Kayode asked for and 73 other things.

**Typography.** Fraunces plus Inter across the website, the console and the
portal. The customer app is deliberately untouched: it must open with no
network.

**The screenshots no longer show Kayode’s studio.** The example studio is
Adé Atelier now, and all six images were retaken from it at framings
measured back off the originals.

**Our story** is his text, with his photograph in the hero.

### Found on the way

- **`app_schema_harness` was reading the wrong `provision_studio`.** My
  fourth migration copied the 20260904180000 version, which is one
  generation behind: the billing migration had since added
  `perform app.ensure_billing_record(v_biz)` to it. Copying the wrong
  generation is the same failure as retyping from memory and looks
  identical in a diff. `billing_harness` caught it in one run. **When
  replacing a function, grep every migration for its name and copy the
  LAST one.**
- **A late self-referral is not a churn.** The recheck marked a
  never-converted referral as lapsed, which
  `partner_referrals_lapsed_after_paid` correctly refuses, so the payment
  method insert failed. The test helper swallowed the error and the failure
  surfaced three assertions later pointing at the wrong function. Both are
  fixed; the harness now asserts every insert it performs.

### Still open

- **`ownerPassword: 'layi2025'`** is still the fallback password for any
  studio that never set one. It was left alone with the demo rename because
  changing it locks those studios out. It wants a migration that forces a
  reset, not a rename.
- **`apple-mobile-web-app-title` is still "LAYI"** in the customer app, so
  an installed phone shows that on the home screen. Changing it renames the
  app on devices that already have it, which is a decision rather than a fix.
- **The website has no signup form that carries a referral code yet.** The
  database reads `raw_user_meta_data ->> 'referral_code'`, and the only
  thing that writes it today is the console invitation. A public "you were
  sent by" field is the next piece.
- **Nothing writes `payment_methods` yet.** The table, the uniqueness and
  the self-referral recheck are all live and proved, but no payment
  processor is connected, so nothing inserts a fingerprint. The control is
  in place ahead of the thing it controls, which is the right way round.
- `mutation_check.mjs` still reports three SKIPs, unchanged and
  pre-existing. See part one.

## NOT APPLIED AND NOT DEPLOYED — 20 September, the repricing and the flat programme

Everything below is written, green on every gate, and **sitting in the working
tree**. Nothing is committed, nothing is pushed, and the three new migrations
have **not** been applied to `eskubrbgbcbaejynjxvh`.

That last one matters more than usual. The live database was moved onto the
TIERED programme yesterday (`20260919171055`, `171119`, `171236`), so until
these are applied the live project pays 0/6/7/8 on a four year clock while
every page, portal and console in this tree says a flat 8% for twelve months.
The two must not be released separately.

| To apply, in this order | What it does |
|---|---|
| `20260920100000_plan_limits.sql` | The studio and login ceilings, enforced by triggers |
| `20260920110000_partner_flat_commission.sql` | One 8% band, the twelve month clock, drops the milestones |
| `20260920120000_console_plan_and_partner_usage.sql` | What the console reads to show usage and commission owed |

`admin-api` also has three changes in it (`partners` now reads the summary,
plus `partnerCommission` and `setStudioLimits`), so the Edge Function has to
be redeployed in the same release or the console calls two actions that are
not there.

### A pre-flight worth running before the limits migration

The triggers only ever refuse an INSERT, so applying them cannot break an
existing studio. But it is worth knowing who is over, because they are the
ones who will ring:

```sql
select b.name, b.plan, u.studios, u.max_studios, u.seats, u.max_seats
from public.businesses b cross join lateral app.usage_for(b.id) u
where (u.max_studios is not null and u.studios > u.max_studios)
   or (u.max_seats   is not null and u.seats   > u.max_seats);
```

(Run it after applying, since `app.usage_for` is created by the migration.)
The demo `layi-multi-studio` account is known to be one of them: it is on
trial with four branches, which is deliberate and is what the console’s new
"Over plan" pill is there to show.

### What changed, in one list

**Prices.** Basic 27,000 → 20,000, Pro 65,000 → 49,000, in the website config,
the pricing page, the console, the app and the portal. Yearly is still worked
out as eleven months for twelve. The five non-naira currencies were re-seeded
at the same ratio and are still seeds.

**Limits, agreed earlier and never applied anywhere until now.** Basic 1
studio / 5 logins, Pro 5 studios / 50 logins, Bespoke by contract. Enforced by
BEFORE INSERT triggers on `branches` and `memberships`, with per-business
overrides on `businesses.max_branches` and `max_seats` that a tenant cannot
write. Pro used to sell unlimited logins; that is the one change that narrows
a promise already made, and it is a number everywhere rather than a softer
form of words.

**The partner programme, flattened.** 8% of what each referred business
actually pays: every month for twelve months on a monthly plan, once on a
yearly plan, only while they pay, and only the partner earns. Tiers and
milestone bonuses are gone from the website, the portal, the console and the
database — the milestone table and its function are DROPPED rather than
emptied, so nobody can turn the programme back on with four inserts.

**The website.** Seven sections removed, `faq.html` added carrying the
seventeen questions that were spread across three pages, the comparison table
taken out of its `<details>` and moved under the cards, "Neither of the two
fit?" folded into the Bespoke card, the currency picker opening on Nigeria,
and "Founder, England" became "Founder".

### Three things found on the way that were nobody’s ask

1. **`sync_web_shell.js` wrote LF into CRLF pages.** Only bit when it rewrote
   a header, and then every page failed the gate at once with "carries the
   same header as every other page", which reads like the header changed.
   Two bytes of whitespace. Fixed.

2. **`plan_limits` was writable by `authenticated`.** First draft revoked from
   `anon` only, and Supabase’s default privileges had already granted all to
   both. RLS meant the write touched no rows and reported no error, so it
   looked harmless. The harness asks for the PRIVILEGE rather than trying the
   write, which is the only way that shows up. Third time this project has
   been caught by the same default.

3. **`app_schema_harness` never checked an RPC that takes arguments.** The
   pattern was `rpc\('([a-z_]+)'\)`, with a closing paren, so it only ever
   matched a call with no arguments: `set_studio_plan`, `set_studio_storage_cap`
   and every new one went unverified. A gateway calling a function that does
   not exist ships green and fails the first time an operator presses the
   button. Fixed, and it now covers fourteen RPCs instead of nine.

### Still open from this session

- **`mutation_check.mjs` reports three SKIPs**, which it counts as a failure.
  They are pre-existing: all three patterns target
  `20260827090000_tenant_isolation.sql`, which this session did not touch, and
  the patterns have drifted from that file’s current text. The suite it
  mutates (`rls_harness`) is green at 71 checks. Worth an hour to re-aim the
  three patterns, because a meta-check that always reports a failure is a
  meta-check nobody reads.

- **The customer referral programme still gives a free month to both sides**
  (`referrals.html`, `SITE.referral`), while the partner programme now says in
  as many words that a referred business gets nothing. They are two different
  programmes so it is not a contradiction, but a business referred by a partner
  and a business referred by a customer are treated differently and nothing on
  the site explains why. The referral reward is still marked PROPOSED and never
  built into billing. Kayode’s call.

- **The pricing table still says "Six roles with permissions"** and the app
  ships five (the sixth is demo-only). Known before this session, untouched in
  it, and it is a claim on a public page.

- **`partners.tier` is a column nothing reads.** Left in place rather than
  dropped: it is not null with a check constraint and live rows carry it, so
  dropping it is a migration with nothing to gain. `admin-api` ignores
  `body.tier` rather than validating it, so a stale client cannot set it.

- **Kayode is sending a photograph for Our story**, and will edit that page’s
  text and send it back. Nothing has been changed there beyond the signature.

## Shipped 19 September 2026, third batch

`main` -> `f108ce9`, `admin-deploy` -> `c4bddf4`. Verified live rather than
assumed: the partner ladder reads 0, 6, 7 and 8 per cent under the new names,
the product page opens with the area you picked and has no tab strip, the
drawer carries the five areas, the screenshots are the cropped ones at
1328x1063, and all twelve pages render at 390 with no broken image and no
sideways scroll. `app.thelabelboard.com` still serves the customer app.

## The commission engine is live in the database, 19 September

Both migrations applied to `eskubrbgbcbaejynjxvh`, plus a third the Supabase
linter asked for. The pre-flight check came back clean: **0 referrals marked
lapsed without a date**, and none lapsed at all.

| Applied | |
|---|---|
| `20260919171055` | `partner_commission` |
| `20260919171119` | `partner_milestones_and_payouts` |
| `20260919171236` | `partner_tier_rate_invoker` |

Verified against the live database rather than assumed: the ladder reads
0/5/15/30 to 0/6/7/8 under the new labels, the four milestones are 25k, 50k,
100k and 150k, all four new constraints exist, and the two historic ledger
rows at 30% are untouched, one paid and one pending. Forward only held.

Grants, checked with `has_function_privilege` rather than by calling:
all seven functions executable by `service_role`, **none by `anon`**, and only
`partner_tier_rate` by `authenticated`, which is the ladder the portal shows.

**The linter found one of mine.** `partner_tier_rate` was SECURITY DEFINER out
of habit and sat on `/rest/v1/rpc` callable by any signed-in user. It reads
nothing they cannot already read, so it is INVOKER now and the warning is
gone. The four remaining security findings are older and deliberate:
`submit_enquiry` is anon-callable because the website forms use it,
`my_storage_usage` is a studio reading its own, and four service-role-only
tables have RLS on with no policy on purpose.

**Nothing is scheduled yet.** No job calls `partner_accrue_month`,
`partner_award_milestones`, `partner_clear_ledger` or `partner_payout_run`.
Until one does, no commission accrues. Today that costs nothing: one partner
has a single paying referral, which is under the five needed to unlock
earning, and the other three have none.

**Next, and it is the last piece:** a monthly job and a yearly one. A Supabase
scheduled function is the obvious home, and it needs the service role key,
which is Kayode's to put in.

The whole partner commission engine is in the repo and proven by a 137 check
harness, and **none of it is in the live database**. Nothing deployed calls
it, so the site is consistent either way, but no commission is being accrued
and no milestone awarded.

| Migration | What it adds |
|---|---|
| `20260919120000_partner_commission.sql` | the rate ladder, the four year clock, the monthly accrual |
| `20260919160000_partner_milestones_and_payouts.sql` | the milestones, clearing, the yearly payout run |

**Check this before applying.** The first migration adds
`check (stage <> 'lapsed' or lapsed_on is not null)` to `partner_referrals`.
If any live row is marked lapsed with no date, the migration fails and stops.
Run this first and expect zero:

```sql
select count(*) from public.partner_referrals
 where stage = 'lapsed' and lapsed_on is null;
```

**Also still to build:** nothing calls `partner_accrue_month`,
`partner_award_milestones`, `partner_clear_ledger` or `partner_payout_run` on
a schedule. They are functions waiting for a monthly job and a yearly one.

## Reviews: the landing place is built, the permission is not

**Deployed 19 September.** `main` -> `ce23e06`, `admin-deploy` -> `5889cea`.
Nothing on the live site looks any different, which is the point: the blocks
are hidden, `/reviews` and `/reviews.html` both redirect to the home page,
`reviews.html` is noindex and out of the sitemap, and no footer links to it.
All seven flip together the day the first real review goes in.


**Built 19 September, not deployed.** Kayode overruled my advice to wait for
three real reviews before building anywhere to put them: *"reviews wont get
anywhere to fall so it hangs in the cloud ... i mean we cant wait."* He was
right. October is the month the first studios say something and it would have
arrived with nowhere to go.

There is now a `reviews.html`, a block on the home page and a block on the
pricing page, all empty and all invisible. Nothing on the live site changes
until a real review goes in.

**In October the whole job is:**

1. paste the card into `web/reviews.html` between the two markers, shape
   documented in the file
2. `node sync_reviews.js`
3. `node audit_web.js`
4. deploy

**The redirect needs a `!` and went out once without one.** Netlify applies a
redirect only where no file matches the path, and `reviews.html` is a real
file, so the plain rule was accepted, deployed and silently ignored: the empty
page was live at `thelabelboard.com/reviews` until the post-deploy fetch found
it. Fixed the same hour with `302!`, and the gate now demands the mark. The
lesson is about the release rather than the rule: **no static gate can prove
what Netlify will do, so fetching the url after a deploy is the last step and
not a formality.**

Step 2 flips all seven things that have to agree: the two page blocks, the
`hidden` attribute on each, the `noindex`, the sitemap, the footer link and the
redirect that currently sends `/reviews` to the home page. `audit_web.js` fails
if any one of them is done and the rest are not, so it cannot end up half on.
Tested by doing it and then undoing it; nine mutants, none survived.

### BLOCKING: nothing records permission to quote

This is the real gap and it is **not** on the website.

`public.feedback` has taken `kind = 'review'` since August, with a 1 to 5
rating, a body and a contact, and the console reads it. The app offers it as
"Something you like" with the hint "What is working well. **We may ask if we
can quote you.**"

We may ask. Asking is a conversation, the answer lives in somebody's WhatsApp,
and a year from now nobody can point at it. Publishing a studio's name and their
words off the back of that is not something to do.

Three chats, none of them the website:

| Where | What |
|---|---|
| `supabase/` | a migration adding `may_quote boolean not null default false`, `quote_name text` and `quote_role text` to `public.feedback`. Copy the shipped function bodies, do not retype them |
| `site/` | the review form asks the question, only on `kind = 'review'`, and takes the name and the label they want printed |
| `admin/` | the feedback screen shows the flag and generates the finished `<article class="rev">` to paste, so the October job really is paste and run |

**Do this before October**, not during it. Without it the section stays empty
however good the feedback is.

## Shipped 19 September 2026

**All five queued commits are live.** `main` → `4845afa` (a merge), `admin-deploy`
→ `fbc7fe1`, and the two branches differ only by `netlify.toml`, as intended.
`publish = "site"` on main was confirmed before the merge commit and again on
the commit itself, and `app.thelabelboard.com` was checked afterwards: it serves
the customer app, not the console, so the trap did not fire.

What went out:

| Commit | What it is |
|---|---|
| `8c4ad58` | Yearly is eleven months for twelve, a Products menu, a lighter pricing page |
| `c53c149` | Hero buttons and clock back at the pixels they were at |
| `5b35f54` | The dead band cut off the bottom of the hero |
| `8933306` | The disclosure pass |
| `fbc7fe1` | The Products menu made real, the phone type pass, the Lagos card off |

Verified on the live site rather than assumed:

- all five deleted screenshots return **404** at their old urls, and the five
  kept return 200
- the Products menu opens on click, is one column, switches the area without a
  reload and closes behind the choice
- the home page has eight tiles, no panels, and every one of the eight ids the
  footers link to
- all twelve pages at 390 match the local measurements to the pixel, and none
  of them scrolls sideways
- no broken image on the home page

**Still to decide:** whether the five deleted screenshots should be recaptured
smaller and put back, or left out. They are in git history at `5b35f54~1`.

**Where client reviews go is answered**, see the section above. The
recommendation to wait was overruled on the same day and rightly.

## What went out, and why it waited

Kayode said "dont deploy yet" on the batch of 17 September, and lifted it on
19 September once the menu and the phone type were done. In order:

| Commit | What it is |
|---|---|
| `8c4ad58` | Yearly is eleven months for twelve, not ten. A Products menu in place of the Features tab. Pricing page trimmed. **The eleven month change is in `admin/js/data.js` too**, so the console and the site quote the same number |
| `c53c149` | The hero buttons and clock put back at the pixels they were at before the screenshot moved |
| `5b35f54` | The dead band of photograph cut off the bottom of the hero |
| `8933306` | The disclosure pass: see below |

The recipe, for next time: every gate, then
`git checkout main && git merge --no-ff --no-commit admin-deploy && git checkout HEAD -- netlify.toml && git commit`,
confirm `publish = "site"`, push `main` then `admin-deploy`, verify live.

## The disclosure pass — 18 September, not deployed

Kayode: "as much as we want to sell, we also dont wamt to give too much
information that leaks all our key features to the public or for other
developers to steal." Four cuts, all four done, reasoning in `WEBSITE.md`
under "The disclosure pass".

1. The "Built and shipping soon" roadmap is gone from `features.html`. The gate
   that used to demand it now fails on the opposite: any page selling payments,
   automatic WhatsApp or the storefront as built breaks the build.
2. Five of the nine app screenshots **deleted** from `web/img/screens`, not
   just unlinked. A file left in a published folder is still fetchable.
3. Mechanism rewritten as outcome throughout `features.html`.
4. Ten feature areas became five, the Products menu with them, and the eight
   home page trade panels became eight tiles carrying their own highlights.

**Then, 19 September, still not deployed:** the Products menu is a real menu.
It was built looking right and doing nothing, and never deployed, because every item points
at `features.html#something` and the code that opens the right area ran only on
load, so from the product page itself the hash changed and nothing happened. It
runs on `hashchange` now, and the trigger opens the list rather than navigating
away. The list is one column. Every page is checked rather than `index.html`
alone, because the header is copied into twelve.

**And a phone type pass.** Every page measured at 390, **2,341px saved across
the twelve**, most of it on `partners`, `about` and `referrals`. The product
page lede was 17px and seven lines tall sitting over 13.5px body text, and
`privacy` and `terms` ran entirely at 16px. Nothing above 16px is left on a
phone except headings, prices, the countdown digits, the partner figures and the
signature on the story page.

**The "Built for a real Lagos day" card came off** and the offline area runs the
full width of the product page now.

**Still to decide:** whether the deleted five should be recaptured smaller and
put back, or left out. They are in git history at `5b35f54~1` if wanted.

**Standing rule from the same day:** check the phone before the laptop on
anything in `web/`. The tile change was 258px shorter at 1280 and would have
been 446px longer at 390 if it had been built the obvious way.

**Shipped 18 September, second batch.** The home page carries a live
countdown clock to the launch date and a Join waitlist button. The hero lede
moved down to the trades section. `main` -> `9542877`, `admin-deploy` ->
`c6b7ca1`, and the two branches differ only by `netlify.toml`, as intended.

**The launch date is `2026-11-01`, set in `web/js/config.js`.** Kayode said
"November" and never a day; this was chosen and deployed on his word to go
ahead. It is one line, in one place, and the clock, the fallback sentence and
the day the clock removes itself all read it. Change it there and nothing else
needs touching.

**Shipped 18 September.** The free trial is off the site entirely, the website
is decongested, October early access is built and deployed, and the waiting
list is live at `thelabelboard.com/join`. Migration `early_access_cohort`
applied, `admin-api` at **version 10**, `main` → `6dd9e74`,
`admin-deploy` → `7cf0e34`. Every gate green, including a new one.

## How this run works

**Prototype first.** Anything that changes a workflow or a data model gets its
shape shown and agreed before it is built.

**Answered, 11 Sep.** One Shop and one board for a studio doing both halves of a craft.
A custom type is asked for its craft *and* its mode, and **both modes can be true**.
`SETTINGS.businessType` stays as a read-only fallback — it is the last thing standing
behind a device whose branch list has not arrived yet, and deleting it to be tidy is how
somebody signs in to an app with no tabs.

**Nothing ships until Kayode says so.** Commits are fine. Pushing, merging to
`main`, deploying an Edge Function and applying a migration to the live
Supabase project all wait, and happen at the END of the run rather than after
each change. Gates still run every time. *This run: said on 11 Sep, and
`layi-v40` went out. The rule stands for the next batch.*

---

## The deploy — shipped 11 September 2026

**`layi-v40` is out.** Both branches pushed on Kayode's word.

| | Step | State |
|---|---|---|
| 1 | `APP_VERSION` and the service worker `CACHE` moved to `layi-v40` | done |
| 2 | `git push origin admin-deploy` → `5b3d452`, publishes the **admin console**. Netlify site `thelabelboard-admin`, built and published | done |
| 3 | Merge to `main` → `d0c50b5`, publishes the **customer app**. Netlify site `thelabelboard`, built and published | done |
| 4 | Build stamp on a real phone reads **layi-v40** | **confirmed by Kayode** |
| 5 | Tell every device in a studio to **reload once**. Not required, but it collapses the window below to nothing | **Kayode, when convenient** |

**Correction:** step 2 does *not* publish the partner portal. Only two Netlify
sites deploy from GitHub, `thelabelboard` and `thelabelboard-admin`, and the
admin one publishes `admin/` alone. **`partners/` is deployed nowhere.** See
the Netlify section below.

**Nothing in this release touched the database.** `supabase/` was unchanged
against `main`, so no migration was applied and no Edge Function deployed. The
whole release is static files, which is why it could go before the Supabase
dashboard items were finished.

**How the merge was done, for the next time.** In a throwaway `git worktree` on
`main`, not by switching branches: the working tree had 19 uncommitted files
from another session's work on `web/`, and switching would have dragged them
across. The worktree was checked three ways before the commit — `netlify.toml`
still reads `publish = "site"`, `site/` is byte-identical to `admin-deploy`, and
all 50 gates were run **against the merged tree** rather than against the branch.
The worktree is gone and those 19 files never moved.

**The release window.** For as long as one phone in a studio is on v40 and
another has not swapped yet, the old one shows only open orders: it knows one
storage key and the new build writes the finished half into a second one.
**Nothing is lost** — the finished orders are in the cloud and on every updated
device, and they come back the moment the old phone reloads. Found and fixed
on 11 Sep: the same window used to make the new build count those orders twice,
which read as ₦696,000 of revenue nobody earned on the demo data alone.

```bash
git checkout main && git merge --no-ff --no-commit admin-deploy && git checkout HEAD -- netlify.toml && git commit
```

That `git checkout HEAD -- netlify.toml` is the whole trick. The file says
`publish = "admin"` on this branch and `publish = "site"` on `main`, the merge
is clean, and without that line every studio opens the app and gets the
operator console. Item 6 under **Waiting on Kayode** removes the trap for good.

**Not blocking the deploy, but true:** the marketing site `web/` has
uncommitted work in the tree from another session (screenshots, `WEBSITE.md`,
`.claude/launch.json`). It is untouched and unstaged. `web/` is connected to no
Netlify site, so it publishes nowhere either way.

---

## Already built — do not spend a day rebuilding these

Checked in the code, not assumed.

| Thought to be missing | What is actually there |
|---|---|
| Fabric costing for solo studios with no inventory | Every order has `costs[]` — label, amount, supplier — feeding profit per order. No stock record needed |
| Tenant switching the currency they are paid in | Per-order **"Client pays in"** dropdown plus an fx rate. Studio base currency in Settings |
| Payment by cash tracking | Studio-editable payment-method list; every money path asks how it moved. Money with no method reads "Not recorded" rather than being guessed |
| Shop purchase → sale, stock down, revenue | `recordSale()` checks stock by size/colour, refuses if short, decrements the variant, captures unit cost, logs the movement, posts the income |
| Expense structuring | 13 categories, departments, vendors, projects, branches, and recurring bills |
| Invoice carrying discount, deposit, balance, logistics | All present, and a receipt is generated on completion |
| **QC checklist** | Exists, is editable per studio, and since 11 Sep starts from the craft. Ticked per check, pass/fail with who and when, a fail sends it back for rework. Still one verdict per order rather than per item — see #7 |

---

## In the morning — 19 September

Four things, in this order. The first three take a few minutes between them.

1. **Read the 3 demo submissions** on the website's Netlify Forms tab, the last
   dated 15 Sep. Real people asked for a walkthrough and nothing told us. They
   sat there because notifications were only turned on last night.
2. **Check `contact` for a submission in spam.** That form showed "No
   submissions yet" and "Last submission on Sep 16" at the same time, which
   usually means one was filtered rather than lost.
3. **Test the waiting list end to end.** Fill it in on the live site, confirm
   the email reaches `hello@`, confirm the row appears on the console's Early
   access tab, then delete the Netlify submission. This is the one thing the
   deploy checks could not prove: the curl test called the database directly
   and never went through Netlify, so it exercised one half of the chain.
4. **Clear the deploy check row** from the console: "Deploy Check / Deploy Check
   Studio", `deploy-check-18sep@thelabelboard.test`, sitting on Early access as
   `new`. Mark it spam or closed. It could not be removed when it was made
   because the SQL tool is read only, and deleting one row through the
   migration tool would have recorded a data delete as a schema change.

---

## Why the waiting list page is only a form

It shipped on 18 Sep with a hero above the form and a "What you are joining"
section under that. Both came off the same day on Kayode's call, and the
reasoning is worth keeping because it applies to every page of this kind:

**Somebody who has clicked Join waitlist has already decided.** A page that
keeps making the case to a person who has said yes is giving them time to
change their mind. Everything those two blocks said is either on the home page
they came from, where a clock is counting to the same date, or is something
they hear on the call.

The page is now the heading and the form. "Tell us about your studio" is the
h1, because the one it had went with the hero.

**No count of places appears anywhere public**, here or on the home page. A
counter is a promise that has to be fed from the console or it is decoration,
and `cohort_taken()` exists in the database for the day that changes.

---

## The roll-out plan — Kayode's numbers, 18 September 2026

**This is a planner, not copy. None of it goes on the website until it is
decided and written properly.**

A "founding members" band sat on the pricing page promising the first seventy
five businesses **forty percent off the list price, for life**. Nobody had
agreed those numbers, and at that discount the offer loses money on every
business it wins. It came off on 18 Sep.

What Kayode actually intends:

| When | What | The point of it |
|---|---|---|
| **October 2026** | Early access | The **first 20 sign-ups get one month free** |
| **November 2026** | Full roll-out | The app opens properly, at list price |

The month is not a discount, it is a trade: real studios using it on real work,
telling us what breaks, and leaving a review at the end. Three things follow,
and none of them are built:

1. **Somebody has to count the twenty.** A free month for the first twenty
   means the console knows which twenty and stops at twenty. Nothing counts
   sign-ups today.
2. **A free month is a billing state, not a coupon.** `trialEndsOn` exists on a
   subscriber record but nothing sets it from a rule.
3. **Collecting the feedback is the whole reason for the month.** The feedback
   channel is built and reaches the console. What is missing is asking at the
   moment somebody has just done the thing.

---

## Waiting on Kayode

Needs a password, a dashboard setting on a live service, or a commercial call.

| | What | Why it matters |
|---|---|---|
| 1 | **Supabase → Auth → URL Configuration.** Site URL + redirect URLs with `/**` | Password resets and email confirmations land nowhere until this is set |
| 2 | ~~SMTP for auth email~~ | **Done 12 Sep.** Resend, sending as `hello@thelabelboard.com` from the verified root domain. Both `thelabelboard.com` and `send.thelabelboard.com` are verified; the root is the one that matters, because it is what lets the From address be clean and stops Gmail showing "via". Mail records re-checked after every step and never touched. **Untested until a real auth email is sent** |
| 3 | **Auth → Policies → leaked-password protection: ON** | Off today. Checks new passwords against known breaches. One toggle — and it matters more now the per-IP sign-in limit is 200, because a password policy is the real brute-force defence, not a rate limit |
| 4 | **Move Supabase off Free before the first studio uploads photos** | Free is **1GB of file storage**, and Basic is sold as **20GB**. One studio cannot use a twentieth of what it is promised. Also 500MB database and 5GB egress, about 15 studio-months of data and 3 of traffic. Pro is $25/mo ≈ ₦33,300, roughly one Basic subscriber. Checked 11 Sep: 30MB of 500MB used, 0 of 1GB storage, 11 monthly active users |
| 5 | ~~Delete the old project `gcdrkoitjqwbidcfgyzl`~~ | **Done 11 Sep.** One project left: ref `eskubrbgbcbaejynjxvh`, eu-west-2, renamed to `The Label Board` the same day. A rename does not change the ref or the URL, so no config moved. The CLI link on any machine that pointed at the old project must be redone: `supabase link --project-ref eskubrbgbcbaejynjxvh` |
| 6 | **Change the password that appeared in a screenshot** | It was visible in an image shared into a session |
| 6b | ~~Turn on Netlify form notifications~~ | **Done 18 Sep.** One rule, `hello@thelabelboard.com` on a new submission from **any form**, which covers all five and does not need updating when a sixth appears. A waitlist-specific rule was added first and removed, because "any form" already included it and two copies of one enquiry in a shared inbox get worked twice. **Still to do: send a real submission through and confirm the email lands** |
| 6c | **Have a Nigerian lawyer read `privacy.html` and `terms.html`** | Both are honest plain-language drafts that match how the site, the app and the partner programme actually behave, but neither has been reviewed. This was only ever recorded as an HTML comment inside the two pages, which means it was being served to the public until 18 Sep. Re-read them the day analytics, a payment provider or an email list is added, because each one changes what the privacy notice has to say |
| 7 | Netlify: **over 75% of the monthly credit allowance used** on 11 Sep | Check Usage & billing for whether it is builds or bandwidth. Four pushes in one hour on 11 Sep each rebuilt the admin site, which did not help. Batch pushes |
| 8 | **The backup file leaves out three keys the app syncs.** `exportData()` writes 20 keys; `STATE_KEYS` syncs 21. `orders_done`, `planner` and `shifts` are real data that reach the cloud and are missing from the downloaded file, so a customer who exports and reinstalls loses them. Found on 2026-09-19 while checking whether the website could honestly claim 100% exportable. It cannot, and the website copy has been softened; the app is the actual fix. | small |
| 9 | **The branch report clips its Outstanding figure.** The four combined-total cards at the top of `openBranchReport()` are wider than the modal body, so the last digit of Outstanding is cut off. Reproduced at 1180, 1400 and 1700 wide, so it is the modal max-width rather than a narrow viewport. Found on 2026-09-19 while capturing that screen for the website; the website crop avoids it. | small |

---

## The countdown is off, and it is a switch not a deletion

Turned off 29 September at Kayode’s word: the app is still being fixed, and
a clock ticking down to a day nobody has committed to is a promise the site
cannot keep. The one thing worse than no date is a date that moves.

`SITE.countdown: false` in `web/js/config.js`, read by one guard in
`web/js/site.js`. **The date is kept rather than blanked.** Blanking
`launchDate` would also silence the clock but throws away the answer, and the
page still reads the month from it. Turning it back on is one word.

This needed no new design. The hero has always carried "Opening in November."
for visitors whose JavaScript never arrived, and the clock only overwrote it.
Off, the fallback is simply the message.

**That is also the new risk.** With the clock off, that sentence is the only
thing the hero says about opening, so it stopped being a fallback and became
load-bearing. `audit_web.js` now guards it, along with the flag existing and
the clock still reading it. None of the three care whether it is on or off,
so they stay green the morning it goes back on.

Mutation tested four ways: guard removed, flag deleted, sentence deleted, and
switched back on. The first three go red on exactly one check each, the
fourth stays green at 2265.

**Getting it to main needed a cherry-pick, not a merge.** The branch it was
written on carries the admin `netlify.toml`, so merging would have repointed
the customer site’s publish folder, which is the trap CLAUDE.md warns about.
The commit touches three files and none of them is that one, so cherry-pick
sidestepped it entirely. Worth remembering for any web/ fix started off a
branch that came from admin-deploy.

## SMTP, the last thing the partner portal needs

**Supabase’s built-in sender cannot do this.** It sends **2 messages an hour,
and only to your own team**, explicitly not for production. So a real provider
is required, not optional.

**Do not use the Microsoft 365 mailbox**, tempting though it is since it exists
and is paid for. Microsoft disables SMTP AUTH by default on new tenants and is
retiring basic authentication for SMTP submission, so it is a login flow built
on a door Microsoft is closing. It also throttles, and a throttled one-time code
is a partner who cannot get in.

**Use a sending SUBDOMAIN, not the root domain.** This is the part that matters
here. `thelabelboard.com` publishes `v=spf1 include:secureserver.net -all` — a
**hard fail**. Adding another sender to that record risks the mailbox that now
runs the business. Verifying `send.thelabelboard.com` instead leaves every
existing MX, SPF and DKIM record untouched, which is the same rule we have
followed through six DNS changes today.

Recommended: **Resend**. First on Supabase's own list, 3,000 emails a month
free, three domains on the free tier.

1. Create the account, then **Domains → Add Domain → `send.thelabelboard.com`**.
   It asks for a **region**: pick the one closest to the recipients, which for
   Nigerian partners is **eu-west-1 (Ireland)**.
2. Resend then shows the records. In GoDaddy: **Add New Record** for each,
   TTL 600.

   **Resend asks for an MX record, and that is fine.** Earlier note said "touch
   nothing of type MX", which was right about the root and wrong as a blanket
   rule. The real rule is narrower: **never touch the MX whose Name is `@`** —
   that one is the Microsoft mailbox. An MX on `send` is a different record and
   cannot affect it. That is the entire reason for using a subdomain.

   Still true: do not edit the existing root TXT records.
3. Say the word and I will verify they have propagated, and re-check that the
   root mail records are still intact, the same way as the domains.
4. Create an API key in Resend.
5. Supabase → **Authentication → SMTP Settings** → enable custom SMTP:

   | Field | Value |
   |---|---|
   | Host | `smtp.resend.com` |
   | Port | `587` |
   | Username | `resend` |
   | Password | the Resend API key |
   | Sender email | `hello@thelabelboard.com` |
   | Sender name | The Label Board |

6. **Rate limits, settled 12 Sep.** Every one of these is **per IP address**,
   not global, which is the thing that makes them easy to get wrong: ten
   thousand studios on ten thousand connections are ten thousand separate
   buckets. They only bite when people share an IP — and **Nigerian carrier NAT
   puts hundreds of unrelated subscribers behind one address**, so the numbers
   have to cover strangers colliding, not just one studio's staff.

   | Setting | Value | Why |
   |---|---|---|
   | Sign-ups and sign-ins | **200** /5min | Carrier NAT headroom. Still caps one attacker at 2,400 password attempts an hour, which is nothing against a decent password. The real defence is item 3 |
   | Token refreshes | **500** /5min | Refreshes cluster: everyone opens the app at 9am and a shared carrier IP can push 200+ into one window. Low risk to raise, since refreshing needs a token you already hold |
   | Token verifications | **30** /5min | Left alone deliberately. This is the brute-force guard on a six-digit code, and it is somebody typing what they were just sent. Lower is safer here |
   | Emails sent | **200** /h | Covers onboarding a hundred studios in a morning. Also bounds a runaway loop |
   | SMS, Web3, anonymous | untouched | Not used |
   | IP address forwarding | **OFF** | It lets a caller *claim* an IP, so every per-IP limit above would trust whatever it is told. For server-side setups behind a trusted proxy. These are browser apps |

   **This rate limit counts Supabase Auth email only** — codes, resets,
   confirmations, invites. A newsletter never touches it. The binding ceiling is
   **Resend's free tier: 3,000 a month, about 100 a day**, and that is the
   number to watch when real volume arrives.

**Kayode enters the API key, not me.** It is a credential.

---
## Netlify — all four apps are deployed

**This table said "two of four" and listed the portal and the website as
"nowhere" until 18 Sep, while the table below it said all four had been live
since 12 Sep. Two tables on one page disagreeing is worse than either being
wrong, and a stale doc has now cost two wrong answers in this repo — CLAUDE.md
also claimed `web/` was not connected to Netlify.**

| App | Netlify site | Deploys from | State |
|---|---|---|---|
| Customer app | `thelabelboard` | GitHub, `main` | **live** |
| Admin console | `thelabelboard-admin` | GitHub, `admin-deploy` | **live** |
| Partner portal | `thelabelboard-partners` | GitHub, `admin-deploy` | **live** |
| Public website | `thelabelboard-web` | GitHub, `main` | **live** |

**The website is the site whose Forms tab holds the five public forms**, and the
only one of the four where form notifications matter. The other three carry no
forms at all.

*On its name:* this file recorded the slug `thelabelboard-web`, but the Netlify
UI shows the project as **`thelabelboard.com`** (seen in the breadcrumb on 18
Sep). Either it was renamed or the newer UI displays the custom domain rather
than the slug. Go by what the breadcrumb says when you are looking for it, and
correct this line once somebody has the URL in front of them.

Also on the account: `layi-website` (Netlify Drop, 4 Aug) and
`loquacious-pika-32f045` (Netlify Drop, 5 Jul), neither connected to this repo.
Confirm whether `layi-website` still serves the LAYI tenant before deleting
either.

**Both undeployed apps are already wired to Supabase**, at the surviving project
`eskubrbgbcbaejynjxvh` with the public anon key. Supabase is not what is holding
either of them back. Each has exactly one blocker:

- **Partner portal — blocked on SMTP alone now.** The hydrate that was the other
  half is **built** (12 Sep): `partners/js/live.js` reads the five tables plus
  `app.partner_me()` and produces the same object the demo does, gated by 26
  checks with the network stubbed, ten mutants all caught. SMTP is the last
  thing standing between a partner and a working portal.
- **Public website — blocked on the domain and a real phone number.** It is the
  only one of the four meant to be found by Google. Today `web/js/config.js`
  carries `+234 800 000 0000` and `wa.me/2348000000000`, so "WhatsApp us" goes
  nowhere, and `domain: 'thelabelboard.com'` drives every canonical tag,
  `robots.txt` and `sitemap.xml`. Publishing before that is settled tells Google
  the real copy of every page lives at an address that may not be yours.
  - *If you want a live URL sooner:* connect it with `robots.txt` set to
    disallow everything. A real link to look at and share, no search damage, and
    one line to lift when the details are settled. Say the word and it is a
    two-minute change.

### Pointing `thelabelboard.com` at the apps

Kayode owns the domain, confirmed 12 Sep 2026, and bought `hello@` email on it
the same day.

| Address | App | Netlify site | State |
|---|---|---|---|
| `app.thelabelboard.com` | Customer app | `thelabelboard` | **live, 12 Sep.** CNAME, set as Primary |
| `partners.thelabelboard.com` | Partner portal | `thelabelboard-partners` | **live, 12 Sep.** Deploys `partners/` from `admin-deploy` |
| `admin.thelabelboard.com` | Admin console | `thelabelboard-admin` | **live, 12 Sep.** `noindex, nofollow` and `X-Frame-Options: DENY` confirmed on the live response |
| `thelabelboard.com` + `www` | Public website | `thelabelboard-web` | **live, 12 Sep.** Deploys `web/` from `main` |

**All four apps are on the domain.** Every address returns 200 with a valid
certificate, no Netlify badge anywhere, and the apex serves the real site rather
than GoDaddy's parking page — checked on the live response, not assumed. `www`
301s to the apex. `robots.txt` and `sitemap.xml` both answer, so the site is
findable. Mail was re-checked after the last change and is untouched: MX, SPF,
the Microsoft verification TXT, both DKIM selectors and autodiscover.

Two things about the apex worth knowing. GoDaddy has no ALIAS, so it is an
**A record to `75.2.60.5`**, Netlify's load balancer, edited in place over the
"WebsiteBuilder Site" record rather than added beside it. And `www` already
existed as a CNAME to the apex, GoDaddy's default, so that was an edit too —
adding it fails with "conflicts with another record".

**Open question, not urgent:** the apex is Primary and `www` redirects to it.
Netlify's own advice for externally hosted DNS is the reverse, because an apex
is one load-balancer IP while a CNAME reaches the nearest edge. For readers in
Lagos that is a real if modest difference. Bare domain reads better in print.
One dropdown either way.

**Netlify project visibility, decided 12 Sep.** Production stays **Public** on all
four; Deploy Previews go **Private**, because a preview is a draft build at a
guessable url and an unreleased pricing page should not be findable. Private was
considered for the admin console and rejected on two grounds: on the free plan
only the *Team Owner* can view a private project, so the first finance or support
operator added would be locked out unless given the whole hosting account; and
private projects carry Netlify's pre-launch toolbar overlay, which is trading one
overlay for another. The console's own password wall plus `noindex` is the right
layer for that, not hosting visibility.

**The verification is per domain, not per subdomain.** The first one, `app.`,
needed a TXT record at `subdomain-owner-verification` before Netlify would hand
over the CNAME, because the domain is registered elsewhere. Every subdomain
after that is **one record**: Netlify already trusts `thelabelboard.com` and
goes straight to "found". The certificate also issues in seconds rather than
minutes once the domain is known.

Nothing has been deleted from the zone at any point. All 21 records stayed, and
mail was re-checked after every change: MX, SPF, both DKIM selectors and
autodiscover all intact each time.

**The partner portal is live and cannot sign anybody in.** That is the expected
state, not a fault: it sends a one-time code by email and there is no SMTP yet
(item 2). The plumbing is finished, so SMTP is the single switch left.

**Registrar is GoDaddy, and so is the mail.** Both bought there on 12 Sep 2026.

**Do not move the nameservers to Netlify DNS.** Netlify offers it and it is the
tidier option in the abstract; here it would carry the MX records away with it,
and a missed one takes `hello@` down silently for days. Add individual records
in GoDaddy's DNS screen and leave every MX record alone. A CNAME for a subdomain
cannot touch mail. Only a nameserver change can.

**GoDaddy has no ALIAS or ANAME record**, so when the apex is finally pointed at
the website it needs an **A record**, not a CNAME, and GoDaddy's existing parked
`@` record is *edited* rather than added alongside. Subdomains are ordinary
CNAMEs and have no such problem.

**The admin console deliberately gets no subdomain.** It already ships
`X-Robots-Tag: noindex`, but `admin.thelabelboard.com` is the first thing
anybody would try. It is not security on its own — the console has a real
password wall — there is just no reason to advertise it. Kayode's call.

Per subdomain, the shape is always the same: add the domain in Netlify first,
because Netlify then tells you the exact record to create, and typing a record
from memory is how this goes wrong. Then create that record at the registrar,
leave every MX record untouched, and wait for Netlify to issue the certificate.

**Turn off the "Powered by Netlify" badge on every new site.** It is on by
default on free plans for any project created on or after 19 Aug 2026, and it
renders bottom-right of the page. Checked 12 Sep: the customer app does not have
it on either of its addresses (that site predates the cutoff), the admin console
does. **The website and the partner portal are both new sites, so both will have
it.** Do it as part of creating each one, before pointing a domain at it — a
Powered by Netlify badge in the corner of the marketing homepage of a ₦65,000 a
month product is the worst place it could appear.

> Project configuration → General → Powered by Netlify badge
> `https://app.netlify.com/projects/{site}/configuration/general#powered-by-netlify-badge`

Injected at the edge, so turning it off takes effect on the next request with no
redeploy. It is not a reason to leave Netlify, which was the first instinct.

**Optional tidying, not urgent:** set base directories (`site` and `admin`) on
the two live sites and delete the root `netlify.toml`. It only bites at the
moment of merging `admin-deploy` into `main`, the recipe for doing that safely
is in `CLAUDE.md` and in the file itself, and it was followed correctly on
11 Sep. `site/netlify.toml` was fixed the same day so this job will actually
work when somebody does it.

---

## Shipped 17 September 2026 — the console stops scrolling sideways

`admin-deploy` → `48962f1`, live and verified against the running server.

The Partners page was 606px of table inside a 375px screen, so the **document**
was wider than the window and every heading, card and search box sat off the
left edge. Nothing was wrong with any of them. That table was added two
sessions ago with six columns and no `hide-sm`, which is the thing every other
table in the console has.

Two guards behind the fix: every cell may now break a long unbroken string (an
email has no spaces, so `white-space:normal` cannot wrap it and one address
sets a column's width), and `audit_safearea.js` refuses any table of four
columns or more with nothing droppable.

**Measured rather than reasoned about.** `build_overflow_harness.js` renders
every page of the console and the portal — neither can be opened without
signing in — into the real shell with the real stylesheet for a browser to
measure. One page out of twenty-three overflowed. After the fix: none, at 320,
414 and 768, plus all 24 views of the customer app at 320 and 375.

The harness is committed, and its header documents the two ways this
measurement lies: a single file holding both stylesheets and toggling
`disabled` measures against whichever sheet was live a tick earlier, and
measuring in the same call that resizes the viewport reads the old layout.
Both produced confident, wrong answers first.

## Shipped 15 September 2026 — `layi-v42`

Live and verified against the running servers, not the repo. `main` → `56b5082`,
`admin-deploy` → `dd72e99`, `admin-api` at version 7.

- **The first-run screen holds its place.** Every tick rebuilt the modal and
  scrolled it to the top, so answering the last question meant scrolling back
  down to it, seven times over.
- **Several studios are set up on the way in.** Saying "2 or 3" used to make one
  branch and point at Settings, so somebody who had just said they run three
  outlets opened the app with no switcher.
- **Our example studio is locked away from real studios.** It REPLACES
  everything, and on a live account the replacement syncs to the cloud and every
  other phone on the account.
- **The console stops blanking its own Subscribers page.** Three clicks into a
  real studio, the Referrals tab read `.length` of a field a live row never had.
- **The partner portal signs in with a password**, with a reset link for the day
  somebody forgets, and an invitation that asks for a password instead of
  spending its one-shot link on a single sign-in.
- **Nothing sits under a status bar or a home bar** in any of the three apps.
  New gate: `audit_safearea.js`.
- **A partner who lands on the customer app is handed over** rather than told
  they have no studio and left there.

### The one thing still outstanding on the partner invitation

The gateway is correct and deployed: `invitePartner` points at
`partners.thelabelboard.com`, and the redirect is decided in the function rather
than sent by the browser. **Supabase will still ignore it** unless the address is
on the project's allow list, and when it ignores one it falls back to the Site
URL silently, which is the customer app.

So: **Authentication → URL Configuration → Redirect URLs** needs all three.

```
https://app.thelabelboard.com/**
https://partners.thelabelboard.com/**
https://admin.thelabelboard.com/**
```

The same setting governs the partner password-reset email.

**To stop depending on a setting we cannot see from the code**, the gateway
should generate the link itself (`generateLink`), check the link it got back
actually points where we asked, and send the email through Resend rather than
letting Supabase send it. That removes the silent fallback entirely, and gives
us invitation emails in our own words instead of the Supabase default. It needs
one new secret, `RESEND_API_KEY`. Not built yet — Kayode's call.

## Fixed after the first real end-to-end test — 14 September 2026

The invite chain worked end to end for the first time. Kayode reported three
things from that run. All three are built and gated, **none is deployed yet**.

Customer app goes to **`layi-v42`** (`site/sw.js` `CACHE` bumped to match).

- **1. Two banners sat over the dashboard.** Face ID and Install are both
  offered on a first mobile sign-in, and stacked they are about 200px of fixed
  banner above the tab bar, on top of the dashboard somebody just signed in to
  look at. Clearing one slid the other into its place, which reads as the thing
  refusing to go away. Only one shows now: Face ID first, because it is offered
  once per device and then never again, and the install prompt takes its turn
  when that is dealt with. Gated in `audit_first_run.js`, and the gate first
  proves the install prompt *would* have shown, so "it waited" cannot pass
  because it was never eligible.
- **2a. Every new studio was called LAYI.** `DEFAULTS.company.name` was the
  literal `'LAYI'`, so a studio inherited the demo tenant's name — in the
  header, on a supplier WhatsApp message, and in `businesses.name`, which the
  app writes from that value. Now blank, and three things follow: the console's
  name for a studio is adopted on first sign-in (`adoptStudioName()`), presence
  never reports a blank over a real name, and the two `||'LAYI'` fallbacks are
  placeholders. Gated in `audit_print.js` — the check is on the source, because
  a fallback nobody can see is the only safe kind.
- **2b. The header disagreed with the rest of the screen.** `go()` painted the
  title once on the way in and nothing repainted it, so a studio that named
  itself on the first-run screen kept reading the placeholder in the header
  while the sidebar and welcome strip showed its real name. One
  `paintPageTitle()` now, called from the two places that change the answer.
- **2c. The greeting was an email address.** "Good afternoon, Olayiwola.lad" —
  an invited account carries no name, so the trigger falls back to the part
  before the @. The first-run screen now asks, prefilling only when the stored
  name could plausibly be one (a space in it is a name; dots and digits are a
  mailbox), and writes the answer to `profiles`.
- **3. The partner invitation went to the customer app.** The gateway never
  sent a `redirectTo`, so Supabase used the project Site URL — the customer app
  — for every invitation of every kind. A partner following their own
  invitation was shown a studio sign-in and told, correctly, that they had no
  studio. Fixed in three places:
  - `admin-api` now has an `APP_URLS` table, one address per invite action,
    **decided in the function and not by the caller** — a redirect the browser
    can name is a redirect an attacker can name, and this one goes out in an
    email we send. Overridable by env for staging.
  - The **partner portal** honours the link: a partner arrives already signed
    in and needs no password, because that portal signs people in with an
    emailed code and has none. One tap from the email into the portal, welcome
    page and all. Dead links, non-partner accounts and suspended partners are
    each handled separately.
  - The **console** now has an invitation screen. Without one, redirecting an
    operator there would have signed them in on the link's own session having
    set no password: in once, locked out forever after, which reads as the
    console being broken rather than a step being skipped.

**Mutation-tested, not just gated.** 19 deliberate breakages across the three
files — including "the handler is correct but nothing calls it", which is the
exact shape of the bug in 2b and 2c. All 19 caught.

### Before this batch goes out — Kayode

**Supabase → Authentication → URL Configuration → Redirect URLs.** A
`redirectTo` is only honoured when it matches the allowlist; anything else
falls back to the Site URL silently, which is the bug this fixes. All three
need to be there:

```
https://app.thelabelboard.com/**
https://partners.thelabelboard.com/**
https://admin.thelabelboard.com/**
```

Then: deploy `admin-api`, push `admin-deploy`, merge to `main` for the customer
app. Test a **partner** invite end to end — that path has never once run for
real.

## Fixed in the run before

Committed, gated, and **shipped** in `layi-v40` on 11 September 2026.

- **0a. Footwear and leather could not see their own sales.** They were given a
  Shop and a "Record a sale" button, then had the Sales tab hidden, because
  visibility asked whether the trade’s *kind* was retail and theirs is
  `bespoke`. Sales now follows the Shop. `showsRetail()` untouched, so nothing
  else changed meaning. Gated in `audit_trades.js`; the old code fails it four
  times.
- **0b. The job sheet’s Fabric column was dead.** It read `x.fabric`, renamed to
  `materials` long ago, so every bespoke work order printed that column blank.
  Now prints the materials, falls back to any legacy `fabric` value, and the
  heading reads **Material** — a shoemaker was being handed a column called
  Fabric. Gated in `audit_print.js`; the old code fails it.

- **2. Craft × mode.** `does[]` carries `craft:mode` in the same array, so nothing new
  syncs. **Craft** (garments, footwear, bags & leather, fabrics) decides the word for one
  piece, the measurements offered, the stage presets suggested and the QC checks. **Mode**
  (`make`, `stock`) decides which tabs open, and nothing else. The gate proves neither half
  decides the other, both ways round.
  - Every studio on a device migrates on read: `bespoke`→`garments:make`,
    `rtw`→`garments:stock`, `footwear` and `leather`→both halves. A studio that had saved
    its own option list has `bespoke` and `rtw` folded into the one craft they always were.
  - **One deliberate change:** a fabric shop gains a Shop. It sells cloth by length off a
    shelf and was carrying stock with no catalogue to hold it.
  - Adding your own type asks both halves, and **both can be true** — a studio that sews
    uniforms and also sells them off a rail is one type doing two things, not two types.
- **7. QC per craft.** **Construction** and **symmetry** added (the two your supervisors
  check that the app did not list), and each craft gets its own list: a shoemaker checks
  pair symmetry and sole attachment, a bag maker hardware and edge finishing, a fabric shop
  dye shading across the run. Every item the old list had survives on the garments list, so
  nobody loses a check they relied on. The checks on an order come from the studio that
  made it. Nothing covered QC before, so pass/fail is gated too.
- **The “What your studio does” panel was inert.** It wrote `SETTINGS.businessType`, a
  field read only when a business has no branches at all — which never happens, because
  `getBranches()` always returns one. Tapping “Selling” opened no Shop, no Sales, and gave
  no sign it had not worked. It edits the studio's own `does[]` now.
- **A near-miss worth recording.** A batch of edits to the branch editor rolled back
  halfway, leaving markup calling four renamed functions. **Every gate stayed green**,
  because nothing ever rendered that screen. The gate now renders all three pickers and
  checks that every function named in an `onclick` exists — which catches the whole class,
  not this one instance.

- **The mode labels** read **Made to order** and **Ready made**, Kayode's own words. The
  hint above the chips states what each one opens, because a label sewing its own rail is
  not making to *order* and would otherwise skip the tick that gives it a production board.
- **5. Fabric check.** An item records **whose** the material is (we supplied it, ordered
  in for this, client brought it in, client sent it ahead). The last two are irreplaceable,
  and one such item makes the whole order careful. The work order carries a red block
  saying THE CLIENT'S OWN FABRIC, the source under each material, and a line to sign on
  paper. Somebody is asked to check the cloth against the photo in the progress update they
  already post, after work starts and before QC, signed and dated, never asked twice. No
  prompt when there is nothing to check against. New gate `audit_fabric.js`.
- **Two records made in the same millisecond could share an id.** The branch-scope gate had
  been failing about **once in twenty-five runs** with *"txns: 2 record(s) show in more
  than one studio"*, and passing every time it was run alone. Not a scope leak: `uid()` was
  `Date.now()` plus three random base-36 characters, 46,656 values inside one millisecond.
  Measured, a burst of 60 collided **4.0%** of the time and a **200-row CSV import 31.6%**.
  Every edit, delete and lookup is `list.find(x => x.id === id)`, which returns the first
  match, so a shared id means editing one record edits the other. Fixed with a
  per-millisecond counter and a wider random tail; saved ids untouched. Gated in
  `audit_import.js`. Ten consecutive full verify runs green, against roughly one in six.

- **Accessories is a craft.** Caps, gele, scarves, beadwork and jewellery, with its own
  measurements (head, cap size, neck, wrist, ring size, belt length), its own stages
  (Design, Materials Ready, Cutting & Shaping, Assembly, Beading & Trims, Fastenings,
  Finishing), its own quality checks, and an example studio. **The website says it in the
  same commit**: a trade tile and pane, a product-page card, the footer link on all twelve
  pages and both meta descriptions.
  - **Still wanted: `web/img/accessories.jpg`.** The tile keeps its line drawing until that
    photograph exists. `img/README.txt` names it, and the website gate now enforces the
    rule rather than letting it pass quietly: a tile either carries a photograph that
    exists, or names none and the README says one is wanted. **Kayode made the photograph
    the same day**, so the tile carries it like the other seven.
  - Two bugs fell out of it. A **necklace** was filed as Fabric (`lace` matched inside it)
    and an **aso-oke cap** was filed as Fabric too, because the fabric test ran before the
    accessory one and matched what the cap is made *of*. What a thing IS now beats what it
    is made from.
- **9 + 7. Per-piece stages and per-piece QC.** A piece can name its craft and walks that
  craft's pipeline; unnamed, it walks the studio's, which is every order in existence. The
  order sits where its **least advanced piece** sits, measured as a fraction, because that
  is the only way to compare a 12-stage bag with a 10-stage agbada. The gate checks every
  pair of positions and requires exactly the old answer, so nothing on any device moves.
  Quality control follows: each piece checked as its own craft, passing one moves on to the
  next unchecked piece, the order passes only when all have, and failing one sends **that**
  piece back without touching another piece's pass. A single-piece order is untouched.
  New gate `audit_pieces.js`.

- **3. Production runs.** Materials in, stock out, and the money counted once. Buying the
  fabric is money out the day it leaves, as now. The run posts nothing and divides its cost
  over the pieces it makes (180,000 over 20 is 9,000 each), blended with what is already on
  the shelf. The till then charges **no** stock cost for those pieces, because they are
  already paid for, while bought-in stock is charged as before and a mixed sale charges only
  the bought part. A run lives in the orders store so it gets the board, stages, QC, history
  and sync for nothing, which meant the 28 filters reading `o.kind!=='sale'` now read
  `isClientOrder(o)`, because every one of them means "somebody is paying for this".
  New gate `audit_runs.js`.
  - Found on the way: labour with **nobody named** was dropped from the cost, because
    `orderTeam()` filters on `staffId`. A run showed 9,000 a piece while the books said
    7,500. Unnamed labour is booked as a cost line now.
  - Also found: the per-item craft picker from the previous commit **had never been
    written**. An edit script rolled back halfway and every gate stayed green because none
    of them rendered the order form. `audit_pieces.js` renders it now.

- **8. Bespoke, made to measure, or off the shelf.** Recorded on the **piece**, never on the
  studio: a shoemaker does all three in a week at the same bench. Not a third mode on craft
  × mode either, because bespoke and made to measure behave identically in the app.
  - The **work order** tells the bench which it is, because that decides what they pick up.
  - A shelf piece needs no measurements; a piece nobody recorded still does, because
    assuming otherwise is how a measurement gets skipped.
  - The **dashboard** answers the question the field exists for: of the work booked this
    period, at this studio, what share was cut from scratch. Counted on the order rather
    than on money received, converted at each order’s own rate, with pieces nobody
    recorded on their own line rather than spread across the others.
  - The website gate now checks the app carries every **way of working** the site
    advertises, not only every trade. That is what would have caught this: the site has sold
    to made-to-measure studios since launch and the app had no word for it.
  - New gate `audit_method.js`.

- **4. Quoted → Confirmed.** The invoice-first flow. A quote is an order with `quoted:true`
  and no `confirmedAt`: **one field, no second store, nothing to reconcile.** It already
  carries the client, items, prices, discount, deposit terms, logistics and the invoice
  document.
  - Out of the **production board**, **receivables**, the **work booked**, **Active Orders**
    and every late/QC/fabric nudge, because none of it is true yet. Receivables took one
    line: `orderOutstanding()` returns zero for a quote, and every chase reads through it.
  - Confirmed by hand, or **on its own the moment any money arrives**, because a deposit is
    the yes and confirming an order you have just been paid for is a step that only ever
    gets forgotten. Stamped with who and when either way.
  - The invoice carries the line that makes the flow work: *"This confirms your order once
    payment is received. Nothing is cut until then."* A receipt never says it.
  - A confirmed order **cannot be quietly turned back into a quote**. Work has started and
    money may have arrived.
  - A **Quotes Out** tile on the dashboard with what they are worth, shown only when there
    are any. New gate `audit_quote.js`.

- **6. Work sent out.** Beading, monogramming, soling. Recorded on the **cost line that
  already carries the vendor**, so the money cannot move and the books cannot disagree with
  the bench. The gate checks that first and hardest.
  - The order says **"With Musa Beads"** instead of "In progress", above the due-date lines,
    because where the piece IS beats how long it has been there. The due column beside it
    still shows the lateness, so nothing is hidden.
  - A piece late back is **somebody else’s delay** and reads as one, with *chase them* and a
    button to say it came back. A piece with **no agreed date back is never called late**: a
    vendor who never gave a date cannot have missed it.
  - Coming back is recorded once, **with how long it took**, which is the only way a studio
    learns a vendor is slow.
  - The block sits **outside the profit section**: a machinist needs to know the beading is
    with Musa and due Friday, and has no business seeing what it cost.
  - **Bug found by the gate:** `migrate()` rebuilds every cost line field by field, so the
    sent and due-back dates were being silently dropped on the next read. Anything new on a
    cost line has to be named there, and now is, with a comment saying why.
  - New gate `audit_outwork.js`.

- **10. About Us.** Rewritten as the story only Kayode can tell: ten years in the trade,
  four of them running the studio from another country, and the line the rest of the page
  hangs off — *nothing was being stolen and nothing was being done badly, there was just no
  system, and without one a studio cannot see itself.*
- **Housekeeping 11 to 20**, all ten. Two gateway actions got the buttons they had been
  waiting weeks for; Bespoke stopped booking `0` of revenue in five places; an ended trial
  stopped reading as one ending today; recurring bills come round on their own period;
  product photos moved to Storage; role migration stopped depending on the order of the
  Settings screen; and the money now says which currency it arrived in.
- **1. Incremental sync, solved from the other end.** Measured rather than estimated: an
  order is ~1.7KB of JSON, and a busy label after three years rebroadcasts a 5,400-order
  blob on every stage move. Six moves an order across fifty devices is **~426GB a month,
  about ₦51,800 of egress against a ₦65,000 subscription**. A factory comes out near
  ₦368,000, five times what it pays. Worse than the estimate that used to sit here.
  - Almost all of it is finished work, so the store splits: open work in `layi_dash_orders`,
    finished work in `layi_dash_orders_done`. A stage move sends only the first.
    **Year 1: 142GB → 9GB. Year 3: 426GB → 9GB. Year 5: 711GB → 9GB.**
  - No migration, no Edge Function, nothing to deploy: `app_state` takes any key. A device
    still holding one blob reads it unchanged and splits on its next save.
  - An order **delivered but still owed for stays live**, because it is the one that needs
    chasing. So does a quote. So does anything the test cannot judge: archiving an order
    that is not finished stops it syncing, so unsure costs money rather than losing work.
  - New gate `audit_orderstore.js`.
  the same day on Kayode's call: a nice addition, not worth more time on. Both halves went
  together, because both existed to move a finished photograph somewhere.
  - Out of the app: the **Ready to post panel** on Marketing, the caption writer, the post
    draft screen, "plan it in the calendar", "mark as posted", and the `postedAt` stamp.
  - Out with it: `SHARE_URL_TTL`, `finishedPhotoOf`, `sharePhotoLink`, the `{photo}` token in
    the ready template, and the whole signing dance in the message helper. The message helper
    is a plain synchronous function again.
  - **Kept:** the **Email it** button beside Open in WhatsApp. It is not part of the photo
    feature. It puts the same message into email for a client who does not use WhatsApp, and
    nothing signs a url for it.
  - No client ever saw any of this. Nothing was pushed, so no device has it.
  - **The check that matters when a feature is pulled** is that it left nothing behind: a
    leftover `onclick` draws fine, renders fine, passes every other gate and throws the first
    time a studio taps it. `audit_marketing.js` now names all eighteen removed identifiers and
    fails if any survives, then opens the Marketing tab and the message helper for real.
    `audit_media.js` holds the rule that replaced the feature: nothing signs a url on a longer
    clock than the app's own, because a url signed for longer is one meant to leave the studio.
  - **Ten mutants run against the new checks, all ten caught.** Then the app was opened in a
    browser and all 23 tabs were visited, the Marketing tab drawn and the message helper
    opened on a phone screen: no console errors, no `{photo}`, both send buttons there.

All 50 gates green after each change, plus the 1,827-check website gate, the 311-check partner
gate and the 80-check console gate. Every gate written this run was run against a deliberately
broken copy of the app first, and every mutant was caught.

---

## Still open

Nothing here is blocking. The list of half-day items is empty.

### A. Sign-in events in the console  —  needs a deploy
The console says **Last synced**, which is honestly what it measures: the last time any
data reached the cloud. Actual sign-ins live in Supabase's `auth` schema, which the console
cannot read without a new SQL function **and** a new `admin-api` action. That is a migration
and an Edge Function deploy, so it waits for Kayode. Half a day once it is wanted.

### B. Per-record sync  —  the full version, if it is ever needed
Splitting the orders store took the worst case from ~426GB a month to ~9GB, which is under
`₦1,100` of egress on a `₦65,000` subscription at three years. **Pro is comfortable well past
200 staff now.** Moving each store into real relational tables with per-row upserts would be
the textbook answer and is weeks of work, a migration per store, RLS per store and a
migration path for every device. **Not worth starting until a real studio's numbers say so.**
The measurements are in `audit_orderstore.js`, so the day they do, they will say it plainly.

### C. Sharing finished work  —  closed, not parked
Settled on 11 Sep and closed rather than left on a list. The panel, the caption writer and the
photo link to the client are **all removed**, and posting to Instagram or Facebook is not being
built: it is app review, tokens that expire and a publishing flow, which is a second product
rather than a feature. If a studio asks for it twice, it starts from nothing, which is the
honest position anyway.

For the record, storage was never the reason. At the shipped compression a reference photo is
about 200KB, so **20GB is roughly 97,000 photos** — a studio doing 40 orders a month with five
photos each takes **41 years** to fill Basic, and a 100-order studio with eight photos each
takes **10 years**. Finished photos are not what fills a cap. It was removed for the reason
Kayode gave, which is time, not space.

---

## Verified, with the limits stated

- **The service worker's outbound fetch** could not be exercised in a real
  browser — the preview environment blocks worker-initiated cross-origin
  requests. The cache-serving path *was* proven: three different signed tokens,
  one long expired, all returned the same photo byte for byte with the network
  never touched.
- **A live photo upload end to end** needs a signed-in studio, so a password.
  Covered by the harness; the last leg wants five minutes with somebody
  signed in.
- **Four test enquiries sit in the live console** (Ada Obi, Test Two, Grant
  Check, Bimpe Adeyinka). Mine, from building the pipeline.

---

## Decided against

- **Beauticians — hairdressers, makeup, manicure, pedicure.** Not a new trade,
  a different core loop: appointment-first, a service not a good, no materials
  per job, no production stages, no measurements. It would add a third
  dimension — *makes things* vs *does things to people* — to a model already
  failing at two (see #2). And commercially: adding a second industry before
  proving the first is how a product becomes mediocre at both. If it is still
  attractive in a year it is a separate product sharing a codebase, not a trade
  in this one.
- **A sixth "haberdashery" trade.** Small shops, workflow a subset of a fabric
  shop's. Survives as an inventory category, which every tailor uses.
- **Taking payments in-app.** No gateway, no card, no webhook. An operator
  records a payment that already happened.
- **Enforcing the Basic/Pro receivables split server-side.** Chasing is a
  `wa.me` link with no server in the path. It is a commercial nudge and honest
  about it. It becomes enforceable the day reminders go through our own sender.
- **Invoices as a separate record type.** See #4 — an unconfirmed order does
  the same job without a second set of books to reconcile.
- **Getting the contact picker onto iPhones.** Both ways of doing it were
  costed on 23 September and both were declined: clients get typed in for now.
  vCard import works on an iPhone but is five taps and two trips out of the
  app, and a native wrapper buys a real picker for $99 a year, App Store
  review on every release, and the no-build-step deployment that makes this
  app cheap to ship. Four taps is not worth either. The Android picker that
  already works stays. Worth re-raising only if we go native for a reason that
  is not contacts, or if Apple ever switches on the API it has had since 2021.

---

## Team invitations, 28 September 2026 — the path exists and staging sent a real one

Phase 1B had a database, two email templates and no wire between them. The
`invite` action was still the pre-Phase-1A body behind its 503, so there was no
route from "owner invites somebody" to "an email arrives". Built on
`phase-1b-team-invitations`, deployed to STAGING only, and exercised against
real GoTrue and real Resend.

**The order, which is the whole fix.** Invitation row first, carrying a
one-time nonce; account second, carrying that nonce; `provision_studio`
recognises its own invitation and writes nothing. Nine businesses became ten in
September because it happened the other way round. Measured today: an auth user
was created three separate times during the failure tests and the business count
never moved off 10.

**Nothing is granted at invite time.** No membership, no profile. The seat is
held by the pending invitation, which `app.seats_used` already counts, so
Adé Bespoke read 9 active + 1 pending = 10 of 50 with nobody yet able to sign
in.

**Proved on staging, not argued:**

- `generateLink` creates exactly one auth user and the metadata that reaches the
  invitee is `{"name": "Tola Adisa"}` — the nonce pair deleted by sending each
  key as `null`, because `updateUserById` merges, and the name kept because
  `accept_invitation` reads it to write their profile.
- A failed send keeps nothing: invitation `cancelled` with the reason recorded,
  nonce cleared, and the account deleted. Three separate failures, three clean
  rollbacks, `auth.users` back to its starting count each time.
- Resend on an unconfirmed invited account re-issues a **type `invite`** link.
  PHASE_1B_DESIGN.md recorded that as unproven; it is proven, and the recovery
  and magiclink fallbacks below it were never reached.
- One invitation, one account, no duplicates after a resend.

**Two deviations from the design, both deliberate:**

1. **The invitation id travels in the query string, not the fragment.** GoTrue
   appends its own fragment to `redirect_to`, so an id in the fragment arrives
   as `#invitation=…#access_token=…` and the app's arrival parser finds no
   access token at all. The cost is that a pointer reaches a web server log,
   and it is only a pointer: `accept_invitation` needs a session whose
   confirmed email matches the address the invitation names.
2. **The feature switch asks which database it is**, rather than being a
   constant to flip per deployment or a variable to set per project. Staging's
   ref turns it on; production cannot be turned on by any setting.

**Still to do before production invitations:**

- The invitee half has not been walked by a human yet: acceptance, the profile
  and membership it writes, and the seat converting rather than doubling. One
  invitation is pending in staging for exactly that.
- The existing-user path has been read and gated but not sent to a real
  mailbox that already has an account.
- **The app has no invite UI on the new shape.** `TEAM_INVITES_ENABLED` is
  still `false` in `site/layi_dashboard.html`, and the old team form sends
  `role_id`/`staff_id` rather than `role`/`branch_id`, so it would produce a
  staff invite with no branch. The server takes both; the form needs the two
  fields.
- `sendReset` still goes through `resetPasswordForEmail`, which is Supabase's
  own SMTP and has been broken since 13 September. Everything else now sends
  through Resend. It is the last thing in the app that does not.
- An expired or cancelled invitation is invisible to the owner. It releases its
  seat with no action, which is right, but there is no screen that says so.

### The invitee’s half, walked by a person — 28 September

It worked, and it found two things a harness would not have.

**The set-password screen was a one-shot with a trap in it.** The link is
single use and confirming it spends it. If the password step then fails for
any reason the person is stranded, and "Forgot password?" goes through
Supabase’s own SMTP, broken since 13 September. The trap: a phone that offers
to invent a strong password fills the first box and leaves the confirm box
empty, the app called that a mismatch, and neither box had a way to reveal
what was in it. Fixed: the confirm box has its own Show, an empty second box
gets its own sentence, and a refused password says the screen is still open.
Recovery from that state needs no new invitation — resending the existing one
falls through to a `recovery` link, which is a password link.

**An invited MANAGER was handed the owner’s studio questionnaire.** The test
was three conditions and all three were about the business: live, not set up,
no orders. Nothing asked who was looking, so an unfinished studio asked
whoever walked in. Fixed by `ownsThisStudio()`, which reads the MEMBERSHIP;
the app now takes its business context from memberships rather than from
`profiles`, which accept_invitation overwrites. Twelve checks in
`audit_first_run.js` across manager, staff, viewer and both halves of the
offline fallback.

**Also learned, and worth writing down:**

- Confirming an invitation makes GoTrue write a 60-character bcrypt into
  `encrypted_password` even though nobody chose one. `email_confirmed_at` is
  therefore NOT a proxy for "can sign in", and neither is the presence of a
  password hash. Measured on two accounts.
- Any resend invalidates the link in the previous email. Generating a link of
  any type rotates the token.
- `invite` is refused for an address GoTrue already holds as confirmed;
  `recovery` and `magiclink` are issued. That is what makes resend work as a
  recovery path.
- **A studio cannot be deleted.** `provision_studio` writes a `partners` row of
  kind `customer` beside the business; `partners.business_id` is ON DELETE SET
  NULL and a check constraint says a customer-kind partner must have a
  business, so the delete fails on `partners_kind_matches_business` — naming
  neither the studio nor the reason. Nobody has needed to offboard a studio
  yet. Somebody will.
- `app_state` is governed by `in_scope`, not `is_business_admin`, so **any
  active member of any role can write the whole settings blob** — the studio’s
  name, trade, production stages and plan. The questionnaire was one way in;
  Settings is another. Worth deciding on its own, separately from this fix.

### Studio settings, and who owns them — 28 September

Measured on staging before anything was built. A real session for a real
member, straight to PostgREST with no app in the path: **every role, down to a
VIEWER, could rename the studio, reset setupDone, rewrite the production
board, redefine the outlets, switch the team tools on and set the plan to
premium.** Twenty-eight attempts, twenty-eight 200s.

Closed with a field-level trigger on the settings blob rather than a policy,
because `layi_dash_settings` holds what the studio IS next to what it did
today — the next invoice number, inventory categories, message templates — and
47 places in the app write that row. Issuing an invoice bumps invoiceNo and
saves the whole blob, so an owner-only UPDATE policy would have stopped a
manager issuing an invoice. RLS cannot see fields; a trigger can.

**Owner only:** company, branches, branchActivities, productionStages,
stagesV2, setupDone, setupTeamBand, setupOutletsBand, itemWord, teamTools,
ownerPassword, ownerPay, payroll.

**Deliberately left operational**, and it is a judgement call rather than an
oversight: currency, tiers, templates, the product catalogue, inventory
categories, defaults, the QC checklist, suppliers. A manager changing one of
those is doing their job. Any of them can move up on request.

**The plan is stamped, not rejected.** `businesses.plan` is written into the
blob on every browser write, so a blob claiming premium is corrected by the
next save and no request shape can set it. Rejecting would have meant every
ordinary save failing for a studio whose copy had drifted. The app stopped
guessing to match: the questionnaire no longer chooses a plan at all and
`adoptPlan()` reads billing’s answer at sign-in.

**What was already right, checked rather than assumed:** `authenticated` holds
column-level UPDATE on `businesses` for exactly four columns — name,
contact_email, last_seen_at, app_version. Plan, seats, branches, storage caps
and trial dates were never reachable from a browser. What was reachable was
the studio’s name, by any `is_business_admin`, which counts managers; a second
trigger now requires an owner for the two identity columns and leaves presence
alone.

**Two things worth knowing for later:**

- For staff and viewers, a refused write to `businesses` returns **200 with no
  rows changed** — the policy matches nothing rather than raising. It is safe,
  and it is the same shape as the B1 bug: a scoped write that reports success
  when it matched nothing. Anything that ever needs to KNOW a write landed must
  read it back.
- `SETTINGS.accent` lives in the studio-wide blob, so the accent colour is
  shared by everyone in the studio rather than being a personal preference.
  Nobody has complained. It is the only genuinely personal setting that is not
  device-local.
