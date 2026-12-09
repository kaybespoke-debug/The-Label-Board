/* Mutation testing: sabotage the migration in the five ways this actually
   goes wrong in real projects, and confirm the harness catches each one.
   A suite that cannot fail is decoration.

   NOTHING HERE WRITES TO supabase/migrations.
   -------------------------------------------------------------------
   9 December 2026, F34. This used to sabotage the real migration files in
   the working tree and put them back when it had finished. That is a
   correct design only while every run finishes. The run that found this
   did not: a migration was already modified when the suite started, so it
   cached the sabotage as the original and restored the sabotage, leaving a
   tenant-isolation hole in the tree that looked like somebody's edit.

   The whole migrations directory is now copied somewhere disposable and
   the copy is what gets broken. The tracked files are opened for reading
   and never for writing, so there is no sequence of crashes, signals or
   kills that can leave them modified: there is no code path that modifies
   them. The suite hashes the directory on the way in and on the way out
   and says so, because "cannot happen" is worth measuring once per run.

   The dirty-migration refusal below is kept. It no longer guards the
   restore, which cannot go wrong any more; it guards the BASELINE. Running
   against a locally edited migration tests a schema nobody wrote, and the
   sabotage snippets are matched against that edit. */
import { readFileSync, writeFileSync, mkdtempSync, cpSync, rmSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execSync } from 'node:child_process';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..', '..');
const MIGDIR = join(REPO, 'supabase', 'migrations');

/* The migration most of the sabotage lands in. A mutation may name another
   by filename; this is the default.

   The default matters because of F8. The security_invoker mutation below
   used to edit THIS file, stripping the option from public.order_summary —
   and that view was dropped on 4 October by
   20261004120000_the_price_is_a_permission.sql, because it republished
   o.total to anyone who could read orders. So the sabotage had nothing left
   to break, the suite reported it as missed, and the message read like a
   tenant-isolation hole for two months. The assertion was never the
   problem: rls_harness already insists that every view in public is
   security_invoker. The mutation had simply outlived its target. */
const TENANT_ISOLATION = '20260827090000_tenant_isolation.sql';

/* ---------------------------------------------------------------------
   The guard. Hash every migration before anything else happens, so the
   claim at the end of the run is a measurement rather than a promise.
   --------------------------------------------------------------------- */
function digests(dir) {
  const m = new Map();
  for (const f of readdirSync(dir).sort()) {
    m.set(f, createHash('sha256').update(readFileSync(join(dir, f))).digest('hex'));
  }
  return m;
}
function fingerprint(m) {
  const h = createHash('sha256');
  for (const [f, d] of m) { h.update(f, 'utf8'); h.update('\0'); h.update(d, 'utf8'); }
  return h.digest('hex');
}
const BEFORE = digests(MIGDIR);
const BEFORE_FP = fingerprint(BEFORE);

/* ---------------------------------------------------------------------
   The disposable copy. Everything below sabotages files in here.

   A run that is killed outright leaves one of these behind, in the OS
   temporary directory, holding migration SQL that is already in the
   repository. That is deliberately not swept up on startup: a sweep
   means code that deletes directories by pattern, which is a worse risk
   than a few kilobytes of SQL waiting for the OS to reclaim it.
   --------------------------------------------------------------------- */
const SANDBOX = mkdtempSync(join(tmpdir(), 'tlb-mutation-'));
cpSync(MIGDIR, SANDBOX, { recursive: true });

let reported = false;
function cleanUpAndReport() {
  if (reported) return;
  reported = true;
  try { rmSync(SANDBOX, { recursive: true, force: true }); } catch { /* nothing to do about it */ }
  const after = digests(MIGDIR);
  const fp = fingerprint(after);
  if (fp === BEFORE_FP) {
    console.log('\nsupabase/migrations: ' + after.size + ' files, byte-for-byte what they were');
    console.log('  sha256 ' + BEFORE_FP.slice(0, 16) + '  unchanged — nothing in this run wrote to the tracked tree');
  } else {
    console.log('\n*** supabase/migrations CHANGED DURING THIS RUN ***');
    for (const [f, d] of after) {
      if (!BEFORE.has(f)) console.log('  ADDED    ' + f);
      else if (BEFORE.get(f) !== d) console.log('  MODIFIED ' + f);
    }
    for (const f of BEFORE.keys()) if (!after.has(f)) console.log('  REMOVED  ' + f);
    console.log('  Nothing in this suite writes there, so another process did, or a');
    console.log('  copy of this file from before 9 December 2026 is being run.');
  }
}
process.on('exit', cleanUpAndReport);
for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => { cleanUpAndReport(); process.exit(130); });
}

/* ---------------------------------------------------------------------
   LINE ENDINGS, AND WHY THIS SUITE IS NOT ALLOWED TO CARE ABOUT THEM.

   Found on 8 December 2026, while fixing F8, and it was worse than F8.

   Every mutation below is a literal snippet of SQL written in this file,
   which is LF. The migrations are CRLF in a fresh checkout, because the
   repository is CRLF, and LF only while some tool has rewritten them. So
   a straight string replace against the file as read matches when the
   copy happens to hold LF and silently matches NOTHING when it holds
   CRLF — which is the state immediately after `git checkout`.

   Three of the five went stale that way, and the old code called that
   "SKIP (mutation did not apply)". The suite would still fail, but the
   reason printed was indistinguishable from a mutation whose target had
   genuinely gone, and nobody reading it would think of line endings. A
   mutation suite that quietly stops sabotaging anything is decoration
   wearing a seatbelt.

   So: mutations are applied to an LF view of the sandbox copy, and the
   result is written back in whatever that copy's own convention was.

   The snippets themselves are safe in both conventions, which is not
   obvious and was checked rather than assumed. The ones written as
   quoted strings carry explicit \n escapes. The ones written as backtick
   templates spanning real lines are normalised by the language: the
   ECMAScript grammar gives a CRLF line terminator inside a template
   literal the value LF, so these needles are LF even when this file is
   saved CRLF, which it is. Nobody needs to "fix" that, and nobody should
   rewrite them as concatenated strings on the assumption that it is
   broken.
   --------------------------------------------------------------------- */
const pristine = new Map();
function contentsOf(abs) {
  if (!pristine.has(abs)) {
    const raw = readFileSync(abs, 'utf8');
    pristine.set(abs, { raw, lf: raw.split('\r\n').join('\n'), wasCRLF: raw.includes('\r\n') });
  }
  return pristine.get(abs).lf;
}
function writeMutated(abs, lfText) {
  const f = pristine.get(abs);
  writeFileSync(abs, f.wasCRLF ? lfText.split('\n').join('\r\n') : lfText);
}
function putBack(abs) {
  writeFileSync(abs, pristine.get(abs).raw);
}

const mutations = [
  {
    name: 'drop WITH CHECK from the generated UPDATE policy',
    why: 'the classic hole: a tenant can rewrite business_id and move its row to another tenant',
    apply: s => s.replace(
      "execute format('create policy %I on public.%I for update to authenticated using (%s) with check (%s)',\n                   t || '_update', t, pred, pred);",
      "execute format('create policy %I on public.%I for update to authenticated using (%s)',\n                   t || '_update', t, pred);")
  },
  {
    name: 'forget RLS on one tenant table',
    why: 'one table left open exposes every tenant on it',
    apply: s => s.replace(
      "    execute format('alter table public.%I enable row level security', t);",
      "    if t <> 'transactions' then execute format('alter table public.%I enable row level security', t); end if;")
  },
  {
    name: 'trust the row instead of the session (using true)',
    why: 'a policy that does not check the caller is not a policy',
    apply: s => s.replace(
      "    pred := case when has_branch\n                 then 'app.in_scope(business_id, branch_id)'\n                 else 'app.in_scope(business_id, null)'\n            end;",
      "    pred := 'true';")
  },
  {
    name: 'remove security_invoker from the account directory view',
    why: 'a view then runs as its owner. This one joins auth.users, so without '
       + 'security_invoker the grants are the only thing between a caller and '
       + 'every email address on the platform',
    file: '20260921100000_account_directory.sql',
    apply: s => s.replace(
      `create or replace view public.account_directory
with (security_invoker = true) as`,
      `create or replace view public.account_directory
as`)
  },
  {
    name: 'drop the composite FK pinning items to their order',
    why: 'children can then be stitched onto another tenant parent',
    apply: s => s.replace(
      `  constraint order_items_order_in_business
    foreign key (order_id, business_id)
    references public.orders(id, business_id) on delete cascade,`,
      '  constraint order_items_order_fk foreign key (order_id) references public.orders(id) on delete cascade,')
  }
];

/* ---------------------------------------------------------------------
   REFUSE TO RUN ON A DIRTY MIGRATION.

   Found on 9 December 2026, by running this inside release.js while a
   migration happened to be left modified from an earlier run. Two things
   went wrong at once and both were silent:

     1. Every harness built its database from the sabotaged migration, so
        rls_harness reported real failures that were nothing to do with
        the code under test.
     2. This suite cached the SABOTAGED file as the original, and faithfully
        restored the sabotage when it finished. The hole was now in the
        working tree, looking like somebody's edit.

   The sandbox above removes the second. This refusal is about the first,
   which it does not touch: a baseline that is not what git has is a
   baseline nobody reviewed, and five sabotage snippets matched against
   somebody's half-finished edit will report STALE for reasons that have
   nothing to do with the schema.

   Skipped when there is no git, so the suite still works from an exported
   copy.
   --------------------------------------------------------------------- */
function refuseIfDirty(paths) {
  let out;
  try {
    out = execSync('git status --porcelain -- ' + paths.map(p => JSON.stringify(p)).join(' '),
      { cwd: REPO, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (e) {
    console.log('(no git here, so the migrations cannot be checked for local edits)');
    return;
  }
  const dirty = out.split('\n').map(l => l.trim()).filter(Boolean);
  if (!dirty.length) return;
  console.log('REFUSING TO RUN. These migrations have uncommitted changes:\n');
  for (const d of dirty) console.log('  ' + d);
  console.log('\nThe sabotage happens on a disposable copy, so your files are not at');
  console.log('risk either way. The problem is the baseline: these mutations are');
  console.log('matched against the file as it stands, and every harness below would');
  console.log('build its database from a schema nobody has reviewed. Commit the');
  console.log('change, or revert it, then run this again.');
  process.exit(2);
}

const TARGETS = [...new Set(mutations.map(m => m.file || TENANT_ISOLATION))]
  .map(f => 'supabase/migrations/' + f);
refuseIfDirty(TARGETS);

let caughtAll = true;
console.log('Mutation testing the RLS harness\n' + '='.repeat(66));
console.log('sabotage applied to a copy at ' + SANDBOX);
console.log('tracked migrations opened read-only: sha256 ' + BEFORE_FP.slice(0, 16)
  + '  (' + BEFORE.size + ' files)');

for (const m of mutations) {
  const target = join(SANDBOX, m.file || TENANT_ISOLATION);
  const before = contentsOf(target);
  const mutated = m.apply(before);
  if (mutated === before) {
    /* NOT a skip to shrug at. A mutation that no longer applies is a
       mutation whose target has moved or gone, which is exactly how F8
       hid for two months. It fails the run. */
    console.log('\nSTALE (mutation no longer applies): ' + m.name);
    console.log('        target: ' + (m.file || TENANT_ISOLATION));
    console.log('        Its target has moved or been dropped. Retarget it at what '
      + 'the property actually lives in now — do not delete the assertion.');
    console.log('        (Line endings are already handled: the snippet is matched against an '
      + 'LF view of the file, so this is a real change in the migration, not CRLF.)');
    caughtAll = false;
    continue;
  }
  writeMutated(target, mutated);
  let out = '', code = 0;
  try {
    out = execSync('node ' + JSON.stringify(join(HERE, 'rls_harness.mjs')), {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      cwd: HERE,
      env: { ...process.env, TLB_MIGRATIONS_DIR: SANDBOX }
    });
  } catch (e) {
    code = e.status ?? 1;
    out = (e.stdout || '') + (e.stderr || '');
  }
  putBack(target);

  /* "Nonzero exit" is not the same as "the harness objected", and the
     difference showed up while proving that an interrupted run cannot
     damage the tree: killing the child mid-sabotage made this print
     CAUGHT, because the old test was `code !== 0 || failLines.length`.
     A harness that was killed had told us nothing, and the suite read it
     as a pass. That is the same mistake as F28 and F33, in miniature.

     So a verdict now has to be visible in the output:

       FAIL lines                 the harness tested it and objected. This
                                  includes "<file>: FAILED — ..." when the
                                  sabotage leaves SQL that will not apply.
       UNEXPECTED ERROR ...       the harness ran and the sabotage broke it.
                                  Still a catch: the schema was rejected.
       neither, and exit 0        the harness did not notice. MISSED.
       neither, and exit nonzero  the harness did not finish. INCONCLUSIVE,
                                  and the run fails, because an answer
                                  nobody got is not an answer. */
  const failLines = out.split('\n').filter(l => l.includes('FAIL'));
  const crashed = out.includes('UNEXPECTED ERROR in the harness itself');
  const finished = failLines.length > 0 || crashed || out.includes('passed');
  const detected = failLines.length > 0 || crashed;
  if (code !== 0 && !finished) {
    console.log('\nINCONCLUSIVE  ' + m.name);
    console.log('        the harness exited ' + code + ' without reaching a verdict —');
    console.log('        killed, out of memory, or unable to start. Nothing is proven');
    console.log('        about this mutation either way.');
    caughtAll = false;
    continue;
  }
  console.log('\n' + (detected ? 'CAUGHT  ' : 'MISSED  ') + m.name);
  console.log('        risk: ' + m.why);
  if (detected) {
    const summary = out.split('\n').find(l => /\d+ passed, \d+ FAILED/.test(l));
    console.log('        ' + (summary ? summary.trim() : 'migration refused to apply'));
    failLines.slice(0, 4).forEach(l => console.log('        ' + l.trim()));
    if (failLines.length > 4) console.log('        ... and ' + (failLines.length - 4) + ' more');
  } else {
    caughtAll = false;
    console.log('        *** the suite did not notice this ***');
  }
}

/* The guard, checked here rather than only reported on the way out, so a
   tracked file that moved during the run fails the suite instead of
   printing a note underneath a green summary. */
const UNTOUCHED = fingerprint(digests(MIGDIR)) === BEFORE_FP;
if (!UNTOUCHED) caughtAll = false;

console.log('\n' + '='.repeat(66));
console.log(caughtAll
  ? 'Every mutation was caught. The suite has teeth.'
  : 'At least one mutation slipped through; the suite needs another check.');
cleanUpAndReport();
process.exit(caughtAll ? 0 : 1);
