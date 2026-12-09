#!/usr/bin/env node
/* =====================================================================
   ONE COMMAND THAT RUNS EVERYTHING.
   =====================================================================
   The independent audit's process finding was not that a rule was wrong.
   It was that FIVE OF TEN deliberate security mutations were caught by
   nobody — because the checks that would have caught them were suites you
   had to remember to run, in three different places, one of which needed
   a staging session and was therefore never part of a release.

   A gate you have to remember is not a gate.

       node release.js              everything that runs offline
       node release.js --staging    the above, plus the real-session probes
       node release.js --quick      the app gates only, for a fast loop

   Anything that fails stops the release. There is no "known failure"
   list, because the moment there is one nobody reads the output.
   ===================================================================== */
const { spawnSync } = require('child_process');

const args = process.argv.slice(2);
const QUICK = args.includes('--quick');
const STAGING = args.includes('--staging');

/* Offline: no network, no credentials, runs anywhere. */
/* FIVE GATES WERE IN THIS REPOSITORY AND IN NO RUNNER, found on 5 October
   while turning invitations on. Two of them guard the function that holds the
   service role key:

     audit_edge_auth.js      63 checks on team-admin's authority model
     team_admin_harness      78 checks on the same, against real rows

   team_admin_harness had been sitting at 45 passed, 4 failed for days and
   nobody noticed, because nothing ran it. That is a worse failure than a gate
   that reads the wrong file — a gate nobody invokes cannot even be wrong.

   audit_calendar, audit_cohort and audit_console_clicks were green and are
   added here too, for the same reason.

   8 DECEMBER 2026, the release-infrastructure phase. Four more were found in
   no runner at all, three of them green and one of them red:

     audit_drill.js          green, in nothing
     audit_order_windows.js  green, in nothing
     audit_countdown.js      24 passed, 27 failed, excluded here by name
     audit_gate_integrity.js new, and it is why the other three were found

   The note that used to sit here said audit_countdown was excluded because it
   tests the marketing site's launch clock and registering a red gate is how a
   suite gets switched off. That reasoning was right and the conclusion was a
   gate nobody ran for two months. It has been corrected instead: the clock's
   arithmetic runs with the countdown forced on in its sandbox, the off switch
   is asserted separately as the thing actually shipped, and the assertion that
   demanded a sentence the page no longer carries went back to audit_web.js,
   which owns that copy. 58 passed, 0 failed. So it is in here now.

   audit_gate_integrity.js runs FIRST, deliberately. It checks that every gate
   named by verify.js and by this file is on disk, and that no gate in the
   repository root is in no runner. verify.js used to print SKIP for a missing
   script and still finish with ALL GATES GREEN, so deleting any gate made the
   suite pass. Checking the runner before trusting the runner is the only order
   that makes sense. */
const APP = [
  ['node', ['audit_gate_integrity.js'], 'every gate is on disk and in a runner'],
  ['node', ['verify.js'], 'the customer app, 60 gates'],
  ['node', ['audit_safearea.js'], 'nothing pinned under a phone’s furniture'],
  ['node', ['audit_drill.js'], 'a figure opens the records behind it'],
  ['node', ['audit_order_windows.js'], 'an order’s dates, and coming back'],
  ['node', ['audit_edge_auth.js'], 'the gateway that holds the service role key'],
  ['node', ['audit_web.js'], 'the public website'],
  ['node', ['audit_countdown.js'], 'the launch clock, and its off switch'],
  ['node', ['audit_partners.js'], 'the partner portal, statically'],
  ['node', ['audit_console_clicks.js'], 'every control in the operator console'],
  ['node', ['audit_calendar.js'], 'the diary, and who can see whose'],
  ['node', ['audit_cohort.js'], 'retention by cohort'],
];

/* The database, built from the migrations alone in PGlite. */
const DB = [
  'app_schema_harness', 'rls_harness', 'intra_tenant_harness', 'feedback_rls_harness', 'partner_rls_harness',
  'tlb_policy_harness', 'onboarding_harness', 'billing_harness', 'plan_limits_harness',
  'partner_commission_harness', 'referral_fraud_harness', 'plan_feature_harness',
  'trial_harness', 'account_directory_harness', 'storage_rls_harness',
  'lifecycle_harness', 'restore_harness', 'subscription_harness', 'cross_app_harness',
  'upgrade_harness', 'orders_migration_harness', 'money_concurrency_harness',
  'recovery_drill', 'backup_harness', 'partner_portal_harness',
  'team_invite_harness', 'materials_harness', 'team_admin_harness',

  /* LAST, and it is the slow one: it builds the database five times, once
     per sabotage, and asks whether rls_harness notices each. Around five
     minutes on its own.

     It was in no runner at all until 8 December 2026, which is how two
     separate defects in it survived: one mutation aimed at a view that had
     been dropped two months earlier (F8), and three more that silently
     stopped applying whenever the migration was CRLF, which is its state
     in any fresh checkout. The suite that exists to prove the other suites
     can fail was itself unable to fail, and nothing ran it to find out.

     A check that only ever passes and a check nobody runs are the same
     thing from the outside. */
  'mutation_check',
].map(n => ['node', ['supabase/tests/' + n + '.mjs'], n.replace(/_/g, ' ')]);

const INVENTORY = [
  ['node', ['supabase/tests/schema_inventory.mjs', '--check'], 'the migrations still produce what is recorded'],
];

/* Real sessions against staging. These are the ones that were never in a
   release command, which is the whole reason the mutations survived.

   THEY SHARE FIXTURES AND MUST NOT RUN CONCURRENTLY with each other or with
   anything else pointed at staging. They sign the same seeded people into
   the same seeded studios and clean up after themselves; two at once is two
   suites clearing each other's members mid-run. A "per-key permissions"
   failure that passes when run alone is almost always this. They run in
   series here deliberately — do not be tempted to parallelise them for the
   ten minutes it would save. */
const STAGING_PROBES = [
  ['node', ['tools/credential_probe.js'], 'no credential reachable by a membership'],
  ['node', ['tools/sensitive_data_probe.js'], 'costs, contacts and an honest audit trail'],
  ['node', ['tools/rbac_phase0_probe.js'], 'role authority'],
  ['node', ['tools/rbac_batch_a_probe.js'], 'membership authority'],
  ['node', ['tools/rbac_batch_b_probe.js'], 'per-key permissions'],
  ['node', ['tools/rbac_batch_c_probe.js'], 'invitations and seats'],
  ['node', ['tools/branch_scope_probe.js'], 'branch scope'],
  ['node', ['tools/order_migration_probe.js'], 'orders relational, six roles'],
  ['node', ['tools/forged_tenant_probe.js'], 'a forged tenant is a claim, not authority'],
  ['node', ['tools/money_role_probe.js'], 'the price and the paid figure, five roles'],
  ['node', ['tools/auth_recovery_probe.js'], 'sign-in and recovery'],
];

const MUTATION = [
  ['node', ['tools/mutation_drill.js'], 'the gates fail when security is broken on purpose'],
];

let steps = QUICK ? APP : [...APP, ...DB, ...INVENTORY];
if (STAGING) steps = [...steps, ...STAGING_PROBES, ...MUTATION];

const t0 = Date.now();
const failed = [];
let n = 0;

for (const [cmd, argv, label] of steps) {
  n++;
  const head = String(n).padStart(2, ' ') + '/' + steps.length + '  ' + label;
  process.stdout.write(head.padEnd(62, '.'));
  const t = Date.now();
  const r = spawnSync(cmd, argv, { encoding: 'utf8', shell: process.platform === 'win32' });
  const secs = ((Date.now() - t) / 1000).toFixed(1) + 's';
  if (r.status === 0) {
    console.log(' ok ' + secs);
  } else {
    console.log(' FAILED ' + secs);
    failed.push({ label, argv: argv.join(' '), out: (r.stdout || '') + (r.stderr || '') });
  }
}

console.log('\n' + '='.repeat(62));
if (!failed.length) {
  console.log(steps.length + ' checks, all green, in ' + ((Date.now() - t0) / 1000).toFixed(0) + 's');
  if (!STAGING) console.log('\nThis did NOT include the real-session probes. Before a release:\n  node release.js --staging');
  process.exit(0);
}
console.log(failed.length + ' of ' + steps.length + ' FAILED\n');
for (const f of failed) {
  console.log('-'.repeat(62));
  console.log('  ' + f.label + '   (node ' + f.argv + ')');
  const lines = f.out.split('\n').filter(l => /FAIL|Error|error:|failed/i.test(l)).slice(0, 12);
  for (const l of lines) console.log('    ' + l.trim().slice(0, 160));
}
process.exit(1);
