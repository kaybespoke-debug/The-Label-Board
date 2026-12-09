# Rollback

Written 9 December 2026, Phase 1. One section per component, because they
deploy by different mechanisms and so they come back by different ones.

**The rule that makes any of this work:** know what you are rolling back *to*
before you roll back. `node release_status.js` answers that for every
component in one command, and it is the first step in every procedure below.

---

## The short version

| Component | Reversible? | How | Data risk |
|---|---|---|---|
| Customer app | **Yes, minutes** | revert the commit, push, bump the version | none |
| Marketing site | **Yes, minutes** | same | none |
| Operator console | **Yes, minutes** | same, on `admin-deploy` | none |
| Partner portal | **Yes, minutes** | same, on `admin-deploy` | none |
| Edge function | **Yes**, if the previous source is in git | redeploy the previous version from a checkout of that commit | none for the three live ones |
| **Database migration** | **No.** Forward only | a new migration that undoes it | **this is where data is lost** |
| Generated seed config | Yes | it only seeds test studios | none in production |

Everything above the line is cheap. The one below it is not, and that
asymmetry should decide what goes in a release together.

---

## 1. The three front ends and the customer app

Netlify keeps every build and can republish an earlier one from its own
dashboard, which is the fastest route and needs no commit. Use it when the
site is broken *now*.

For anything that should stay fixed:

```powershell
git revert --no-edit <sha>
```

Then, **for the customer app only**, bump both of these to a new value before
pushing:

- `APP_VERSION` in `site/layi_dashboard.html`
- `CACHE` in `site/sw.js`

They must match. `audit_build_stamp` fails if they do not, because a version
that disagrees with the service worker reports a fix as landed while the
browser is still serving the build before it.

**Reverting without bumping is not a rollback.** Installed phones keep the
old service worker until `CACHE` moves, so the studios most affected are the
ones least likely to see the fix.

For the other three, bump their `tlb-version` meta tag for the same reason:
so that `release_status.js` can tell afterwards whether the rollback actually
reached the web. That tag exists because, in December, three of the four front
ends could not be version-checked at all, and the operator console turned out
to be six weeks behind without anybody being able to see it.

### The branch trap

The operator console and the partner portal publish from **`admin-deploy`**,
not `main`. Measured on 8 December, from the live bytes. A revert on `main`
does nothing to either of them.

This is not a historical note: it is live right now. `main` carries a
subresource-integrity fix for the console, committed 28 October, that has
never been deployed, and the two branches have also diverged in ways
unrelated to it. Before pushing anything to `admin-deploy`, read what else
would ride along.

---

## 2. Edge functions

There is no CI, so nothing deploys these except somebody running:

```powershell
supabase functions deploy <name>
```

Rolling one back means deploying the previous source:

1. `node release_status.js` — note the recorded digest, if there is one.
2. `git log -- supabase/functions/<name>` — find the commit to go back to.
3. Check that commit out into a scratch worktree, deploy from there, and come
   straight back to `main`. Do not deploy from a detached head in the working
   repository.
4. **Record it**: `node release_status.js --record fn-<name>`.

Step 4 is the one that gets skipped and it is the one that matters. The ledger
is the only record of what is running; an unrecorded rollback leaves the next
person comparing a current source against a digest from before the incident.

**`billing` and `billing-webhook` are deliberately undeployed.** Rolling back
to "not deployed" is simply not deploying them. The app asks the `billing`
function at runtime whether it is configured and renders no checkout button
until it says yes, so the off state is self-enforcing and needs no action.

---

## 3. Database migrations: there is no rollback

A migration that has run has run. Postgres does not keep the before state, and
this repository forbids applying SQL to a project except from a migration
file, which means the remedy for a bad migration is **another migration**.

So the real protection is in front of it, not behind it:

1. **`node supabase/tests/upgrade_harness.mjs` before any promotion.** It is
   the only suite that starts from a database that already has studios,
   people and data in it, which is the only question that matters on the day.
   Every other suite builds the schema from nothing, which cannot tell you
   whether a live studio survives.
2. **A backup taken immediately before**, and verified. `restore_harness`
   proves a studio can be exported, purged and put back from the file alone;
   `backup_harness` and `recovery_drill` cover the rest. `RECOVERY.md` is the
   procedure for when data is actually gone.
3. **Nothing else in the same release.** A migration that has to be undone is
   hard enough without a front-end change tangled into the same revert.

### If one has to be undone

Write a new migration that reverses it, with a filename later than the
original. **Never edit or delete the original**: it has already run elsewhere,
and a rewritten migration means two projects with the same recorded history
and different schemas. That has already cost this project twice, once with
five objects made by hand and once with sixteen, including the two columns the
whole audit-authenticity claim rests on.

Then compare both ways:

```powershell
node supabase/tests/schema_inventory.mjs --check
node supabase/tests/schema_inventory.mjs --fingerprint
```

The first says the migrations still produce what is recorded. The second gives
one md5 to compare against the live project, which is the only check in the
repository that reads a real project rather than testing behaviour.

---

## 4. The generated seed configuration

`20260904170000_seed_test_studios.sql` seeds six test studios, one per trade.
It touches no real studio, so a rollback is only ever about test environments.

`node audit_seed_drift.js` reports whether it still matches the presets it was
generated from. It currently reports drift, 10 lines, one per studio: finding
F12.

**Do not fix that by regenerating the committed file.** It has already been
applied. Carry the new settings in a new migration.

---

## 5. What to do first, when something is wrong in production

1. **`node release_status.js`.** Establish what is actually running before
   changing anything. More than one incident in this project's history has
   been somebody fixing a version that was never deployed.
2. **Decide whether data is at risk.** If a migration is involved, stop and
   read `RECOVERY.md` before touching anything. If it is only a front end,
   republish the previous Netlify build and take the time to think.
3. **Roll back the smallest thing.** One component, one commit.
4. **Record it**, in the ledger for a function, in `OUTSTANDING.md` for
   everything else.
5. **Then find the cause.** A rollback is not a fix, and the gate that should
   have caught it is usually the thing to write next.
