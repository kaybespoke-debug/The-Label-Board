# Staging verification plan

Written 9 December 2026, Phase 1. **Not executed: staging could not be
reached from this machine.** The blocker and what is needed to clear it are
in §1.

Nine things about this platform cannot be established by any amount of local
testing, because they are about two machines talking to each other. They are
listed here in the order they must run, with what each one proves and what
counts as a pass, so that the day access exists the work is an afternoon
rather than a design exercise.

**Production is not a substitute for any of this.** Several of these probes
write, several delete, and two deliberately provoke a conflict.

---

## 1. The blocker

| Route | State |
|---|---|
| HTTPS to `pakxhimjhrcpqvtsqwqz.supabase.co` | refused. `curl` returns code `000` in 10ms, which is a sandbox block, not a timeout |
| HTTPS to `eskubrbgbcbaejynjxvh.supabase.co` | same |
| Supabase MCP | the token is scoped to an organisation holding one unrelated project. Asking for either Label Board project returns *You do not have permission to perform this action* |
| HTTPS to `thelabelboard.com` and its subdomains | works, which is how the front ends were verified |

So it is not known from here whether the staging project exists, whether it is
healthy, or **whether it is independent of production**. The last one is the
one that matters: nothing may be run until it is established, because a probe
pointed at the wrong project is a probe that deletes real studios.

### What clears it

**Either** of these. Both are yours to do, and neither belongs in a chat
message.

**A. You run one read-only command.** It reports each project's ref, status,
migration count and schema fingerprint, so the two can be told apart without
touching either:

```powershell
node supabase/tests/schema_inventory.mjs --sql
```

That prints the query to run in each project's SQL editor. Run it in both,
paste the two fingerprints back, and the comparison is settled. It reads
`information_schema` only and writes nothing.

**B. A scoped Supabase access token** in the environment, read-only,
covering the organisation that owns both projects. Put it in the environment,
never in a message.

### Until then

Every item below stays **unverified**, and the word in the reports is
unverified rather than fine. That distinction is the whole reason
`release_status.js` exists.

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

## 4. Recording the result

Each item gets one line in the Phase 1 handover: pass, fail, or unverified
with the reason. A pass on §3.6 closes F9a and unblocks Phase 4. A fail on
§3.5 or §3.9 becomes a P1 before anything else proceeds.

Nothing here is recorded as passing from reading code. That is the mistake
this phase exists to stop making.
