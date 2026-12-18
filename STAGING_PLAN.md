# Staging verification plan

Written 9 December 2026, Phase 1. **Not executed. Both Supabase projects
are paused — live and staging — and Supabase says so itself over HTTP.** The
evidence, the three separate limitations it was first confused with, and the
one thing that clears it are in §1. Nothing in §2 onward can run until both
projects are unpaused.

Nine things about this platform cannot be established by any amount of local
testing, because they are about two machines talking to each other. They are
listed here in the order they must run, with what each one proves and what
counts as a pass, so that the day access exists the work is an afternoon
rather than a design exercise.

**Production is not a substitute for any of this.** Several of these probes
write, several delete, and two deliberately provoke a conflict.

---

## 1. The blocker

**Corrected 9 December 2026, later the same day.** This section first said
that `curl` returning code `000` for both project hostnames was a sandbox
block at this end. That was wrong, and it was wrong in the direction that
hides a problem: it blamed the tooling for an answer that was actually
coming from the platform.

What was measured when it was checked properly:

| Probe | Result |
|---|---|
| `eskubrbgbcbaejynjxvh.supabase.co`, A record | **NXDOMAIN**, from this machine's resolver, from `dns.google` and from `cloudflare-dns.com`. The authority section names `christina.ns.cloudflare.com`, which is authoritative for `supabase.co`, so this is the platform's own answer |
| `pakxhimjhrcpqvtsqwqz.supabase.co`, A record | NXDOMAIN, identically |
| a known-good project in the same account | resolves to Cloudflare addresses and its REST root answers **401** |
| two invented 20-character refs | NXDOMAIN, so NXDOMAIN is what "no such project" looks like |
| `eskubrbgbcbaejynjxvh.functions.supabase.co` | resolves. `*.functions.supabase.co` is a wildcard, so the gateway can be asked directly |
| GET that gateway, no credentials | **HTTP 540**, `sb-project-ref: eskubrbgbcbaejynjxvh`, body: `Project paused. Please unpause the project before proceeding.` |
| the same for the staging ref | **HTTP 540**, same body |
| an invented ref at the same gateway | HTTP 400, so the 540 is specific to these two real projects |
| a page fetch inside a browser, from the console served locally | `fetch(CONFIG.SUPA_URL + '/auth/v1/health')` fails, which is the same answer from a third direction |
| HTTPS to `thelabelboard.com`, its subdomains, and `cdn.jsdelivr.net` | all work. 1.5 MB fetched from `app.thelabelboard.com`, 218 KB from the CDN |
| Supabase MCP | the token is scoped to an organisation holding one unrelated project. Asking it about the staging ref returns *You do not have permission to perform this action* |

### Three separate limitations, and only one of them is ours

They were previously described as one, which is why the diagnosis was wrong.

1. **Network access at this end: NOT a limitation.** It works. Megabytes
   were fetched from the public internet in the same minute as the failures
   above. Nothing here needs fixing.
2. **Supabase token scope: a real limitation, and secondary.** The token in
   this session cannot see either Label Board project. A read-only token for
   the right organisation would let the projects be inspected without the
   dashboard. It is not the blocker, because a token cannot talk to a paused
   project either.
3. **Both projects are paused: the blocker.** Live and staging. Supabase
   says so itself, in words, over HTTP, with the project ref in the response
   header. This is F35.

### What this means beyond staging

**The live platform has no database.** `app.thelabelboard.com` was serving
`layi-v87` while this was measured — current with `main`, correctly
deployed, and pointed at a project that is not running. A studio opening the
app works from `localStorage` and syncs nothing. Sign-in cannot complete.
Password recovery cannot complete, which is a candidate explanation for F13
that the audit could not find: the audit established that the recovery
failure was real and that the application logic looked correct, and could not
determine a cause. A paused auth service would produce exactly that. Whether
the project was already paused on the day recovery was tested cannot be
established from here, so this is a lead and not a conclusion.

### What clears it

**One thing, and it is yours: open the Supabase dashboard and look at both
projects.** Nothing else in this plan can start until that is done, and no
token, key or command from this end substitutes for it.

For each of the two projects, the dashboard reports a status. The whole
question is which of these it is:

| What you see | What it means | What happens next |
|---|---|---|
| **Paused** | the expected answer, given the 540. Free projects pause after a week of inactivity | Unpause both. A paused project's data is retained; it comes back. Then §2 onward can run |
| **Paused, and past the retention window** | the data may be gone rather than sleeping | Stop. `RECOVERY.md`, and the restore path in `restore_harness`, not this plan |
| **Active** | the 540 is then unexplained and something else is wrong | Send the project ref exactly as the dashboard shows it. It may not be the ref in `site/layi_dashboard.html` |
| **Not there at all** | the project was deleted | Stop. This is a different conversation from staging verification |

The non-sensitive output to send back, for each project, is four things, and
none of them is a secret:

* the project **name** and **ref** as the dashboard shows them
* the **status** word
* the **region**
* the number of rows the dashboard's migration list shows, or the last
  migration filename in it

That is enough to tell the two projects apart, to confirm the refs in the
repository are the right ones, and to answer the only question the
`migrations` row in `deploy.ledger.json` has ever needed: which migration
production has actually applied.

### Then, and only then

Once both are unpaused, **either** of these settles isolation without
anything sensitive leaving your machine.

**A. Run one read-only query in each project's SQL editor.**

```powershell
node supabase/tests/schema_inventory.mjs --sql
```

That prints the query. Run it in both projects and send back the two
fingerprints. Two different fingerprints, or two identical fingerprints,
both say something useful; what must never happen is one project turning out
to be the other.

**B. A scoped read-only Supabase access token** in the environment, covering
the organisation that owns both projects. In the environment, never in a
message.

### Until then

Every item below stays **unverified**, and the word in the reports is
unverified rather than fine. That distinction is the whole reason
`release_status.js` exists — and `release_status.js` now carries a fifth
state, `NOT RUNNING`, because on the first day it had network access it had
no way to say the most important thing it had just learned.

---

## 2. Before anything runs: prove the target is staging

Three assertions, in this order, and a failure on any one stops everything.

1. **The project ref is the staging ref**, read from the environment the
   probes will actually use, not from a note.
2. **The staging project contains no production data.** Check the business
   count and the names. If a studio called LAYI with real orders in it is
   there, the environment is pointed at production and the run is abandoned.
3. **The service-role key in the environment is staging's.** A production
   key with a staging URL is the configuration that destroys data.

Then, and only then, seed: `supabase/tests/seed_gen.mjs` produces the six
studios, one per trade, each claimed by a `test.*@thelabelboard.com` address.

---

## 3. The nine, in order

They **share fixtures and must not run concurrently**, with each other or
with anything else pointed at staging. `release.js` already runs the eleven
existing probes in series for exactly this reason, and the note in that file
is worth repeating: a per-key permissions failure that passes when run alone
is almost always two suites clearing each other's members mid-run.

### 3.1 Supabase round trip

**Proves:** the app can write a record and read it back through the real
stack, not a local store.
**Pass:** an order created in the app appears in `orders` with the correct
`business_id`, and reading it back through the app gives the same figures,
including the money fields the role is allowed to see.
**Watch for:** the price arriving as `0` rather than absent. A withheld figure
is absent, never zero, and that distinction is enforced locally by
`audit_withheld_money.js`; this is the first test of whether it survives a
round trip.

### 3.2 Realtime delivery

**Proves:** a change made on one device reaches another without a reload.
**Pass:** two authenticated sessions in the same studio; a write in one
appears in the other within a few seconds, exactly once.
**Watch for:** it arriving twice, which is a subscription registered on every
render.

### 3.3 Outbox HTTP processing

**Proves:** the persistent outbox actually drains, and drains correctly.
**Pass:** go offline, make five edits to one record, come back. **One**
request leaves, carrying the final state, because the outbox collapses per
key. All five edits are reflected. Nothing is left queued.
**Watch for:** five requests. That is the collapse failing, and it is the
difference between a studio on a Lagos connection syncing and not.

### 3.4 Application-level workspace isolation

**Proves:** what `rls_harness` proves at the database, but through the app.
**Pass:** signed in to studio A, no API call returns a row belonging to
studio B, including the ones the app makes on its own.
**Note:** the database layer is already proven by 71 checks locally. This is
about the client not asking the wrong question, which RLS would refuse anyway.
A failure here is a bug, not a breach.

### 3.5 Server-side conflict handling

**Proves:** revision-based conflict detection works across two real clients.
**Pass:** both clients load order X at revision 5. Both edit. The first write
wins and takes revision 6; the second is **refused**, and `noteOrderConflict`
records it rather than resolving it silently.
**Watch for:** last-write-wins. Timestamps are not revisions, and a silent
overwrite of somebody's price is the worst failure on this list.

### 3.6 F9a propagation through the real sync path

**Proves or disproves the single most consequential open finding.**

F9a is demonstrated locally with figures by `repro_f9a.mjs` in the audit
folder: an older client strips fields it does not recognise and writes the
loss back. What is not demonstrated is that it propagates through a live sync.

**Pass:** a client on the **previous** release reads, displays and saves an
order written by the current release **without losing a field it does not
understand.** Not "without crashing". Without losing a field.

**Method:** serve the previous build alongside the current one, sign both into
the same studio, write a current-release order from one, open and save it from
the other, then read it back from the first.

**This is the gate on Phase 4.** Adding wearers and measurement snapshots to
an order while an older installed client still strips unknown fields means
shipping precisely the payload F9a eats. Nothing in the people-and-
measurements workstream starts until this passes.

### 3.7 F14 concurrent edits beyond orders

**Proves:** whether revision protection covers anything other than orders.
**Pass:** the §3.5 result, repeated for clients, stock and finance records.
**Expected:** it fails today. F14 is exactly that revision protection covers
orders and nothing else, and this is the measurement that sizes the work.

### 3.8 Application update with unsaved work

**Proves:** a release does not cost a studio the form they were filling in.
**Pass:** begin an order, do not save, deploy a new `APP_VERSION` and `CACHE`,
let the service worker swap. The draft survives, or the studio is **asked**
before anything is discarded. Silently losing it is a fail.
**Note:** navigations are network-first with `no-store` on the request, so a
new build is picked up on the next load. That is the mechanism under test.

### 3.9 Application update with pending offline changes

**The worst case on the list**, and the one most worth getting right.
**Pass:** queue several offline edits, then update the app underneath them.
Every queued edit still sends, and sends correctly, after the new version
loads. Nothing is dropped and nothing is sent twice.
**Watch for:** a bumped `CACHE` clearing the store the outbox lives in. That
would lose a day's work on a phone with no signal, and it would look like a
clean install.

---

### 3.10 The F12 migration, on a project that already has the old values

Added 9 December 2026. `supabase/migrations/20261209120000_the_seed_studios_say_what_they_make.sql`
is prepared and unapplied. Every other item here is about two machines
talking; this one is about a migration meeting data it did not create.

**Why local testing is not enough, even though it passed.**
`supabase/tests/f12_verify.mjs` builds a database from every migration in
order, so the seed studios it corrects were created minutes earlier by the
seed migration, holding exactly the values the guards expect. A real project
has had three months of whatever has happened to it since. The guards are
written to skip rather than force, so the failure mode is "nothing changed"
rather than damage — but "nothing changed" is also what a broken guard looks
like, and only a project with real history can tell those apart.

**Order of work.**

1. Unpause staging. Confirm it is staging and not live, by §2.
2. Record the before state. In the SQL editor:

   ```sql
   select b.slug,
          s.data #> '{branches,0,does}'  as does0,
          s.data #> '{branches,0,type}'  as type0,
          s.data #> '{branches,0,name}'  as name0,
          s.data #> '{company,name}'     as company,
          b.name                          as business_name
     from public.businesses b
     join public.app_state s
       on s.business_id = b.id and s.key = 'layi_dash_settings'
    where b.slug in ('ade-bespoke','okoro-and-sons','ife-leather',
                     'house-of-nneka','balogun-fabrics','layi-multi-studio')
    order by b.slug;
   ```

   Six rows, no personal data, nothing secret. Keep the output.
3. Count everything the migration must not touch, so "untouched" is a
   measurement rather than an impression:

   ```sql
   select count(*) as businesses from public.businesses;
   select count(*) as settings_rows from public.app_state where key = 'layi_dash_settings';
   select md5(string_agg(s.data::text, '|' order by s.business_id)) as all_settings_md5
     from public.app_state s where s.key = 'layi_dash_settings';
   ```
4. Apply it, from the migration file and nothing else:
   `supabase db push` against staging.
5. Re-run step 2. **Pass:** the six rows hold the new vocabulary, the
   leather outlet reads `The workshop`, and the multi studio's
   `company.name` reads `Adé Atelier` while its `business_name` still
   reads `Seed Multi Studio` — the last one is deliberate and is explained
   in the migration's own footer.
6. Re-run step 3. **Pass:** the two counts are unchanged. The md5 WILL have
   changed, and only because of the six rows above; if more than six settings
   rows differ, stop and say which.
7. Apply it a second time. **Pass:** nothing changes at all, and the notices
   read `0 updated`.
8. Open the studio app against staging, sign into one of the six test
   accounts, and look at the tabs. **Pass:** the tabs, stages, measurement
   sets and wording are what that trade should see. This is the only step
   that checks the thing the migration is actually for.
9. Record it: `node release_status.js --record migrations`, and fill
   `appliedThrough` in `deploy.ledger.json` with this migration's filename.

**Do not run any of this against production.** Production approval for this
migration is a separate decision and has not been given.

---

## 4. Recording the result

Each item gets one line in the Phase 1 handover: pass, fail, or unverified
with the reason. A pass on §3.6 closes F9a and unblocks Phase 4. A fail on
§3.5 or §3.9 becomes a P1 before anything else proceeds.

Nothing here is recorded as passing from reading code. That is the mistake
this phase exists to stop making.
