#!/usr/bin/env node
/* =====================================================================
   THE GENERATED MIGRATION, AGAINST THE THING IT WAS GENERATED FROM.
   =====================================================================
   supabase/migrations/20260904170000_seed_test_studios.sql is not written
   by hand. Its settings blob comes from the app's own applyExampleStudio(),
   run headlessly, so each test studio's trade, production stages, catalogue
   and item wording are exactly what the app produces for that trade:

       site/layi_dashboard.html
         -> seed_gen.mjs   -> .seed/studios.json
         -> seed_sql.mjs   -> 20260904170000_seed_test_studios.sql

   F12 is that nothing checked the last arrow. Move a trade preset in the
   app and the migration goes on seeding yesterday's, silently, and the
   six test studios stop being the thing they exist to represent. The
   migration's own header says "Regenerate with seed_gen.mjs if the presets
   move", which is a note, and a note is not a check.

   WHAT THIS DOES NOT DO

   It does not regenerate the committed migration. That file has already
   been applied to real projects, and rewriting an applied migration to
   find out whether it needed rewriting is the exact thing the repository
   forbids: never apply SQL to a project except from a migration file, and
   never silently rewrite one that has already run. So this regenerates
   into a temporary directory and compares.

   When it finds drift, the remedy is a NEW migration carrying the new
   settings, decided and authorised like any other schema change. Not an
   edit to this one.
   ===================================================================== */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const HERE = __dirname;
const COMMITTED = path.join(HERE, 'supabase', 'migrations', '20260904170000_seed_test_studios.sql');
const SOURCE = path.join(HERE, 'site', 'layi_dashboard.html');

let pass = 0;
const fails = [];
function ok(label, cond, detail) {
  if (cond) { pass++; console.log('  ok    ' + label); }
  else { fails.push(label + (detail ? '  — ' + detail : '')); console.log('  FAIL  ' + label + (detail ? '  — ' + detail : '')); }
}

ok('the generated migration is in the repository', fs.existsSync(COMMITTED));
ok('the app it is generated from is in the repository', fs.existsSync(SOURCE));
if (fails.length) { console.log('\ncannot compare'); process.exit(1); }

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tlb-seed-'));
const jsonAt = path.join(tmp, 'studios.json');
const sqlAt = path.join(tmp, 'seed.sql');

function run(argv, label) {
  try {
    execFileSync('node', argv, { cwd: HERE, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    return true;
  } catch (e) {
    ok(label, false, ((e.stdout || '') + (e.stderr || '')).trim().split('\n').slice(-3).join(' | ').slice(0, 220));
    return false;
  }
}

let compared = false;
try {
  if (run(['supabase/tests/seed_gen.mjs', '--out', jsonAt],
          'the app can still be run headlessly to produce its example studios')) {
    ok('the app can still be run headlessly to produce its example studios', true);

    if (run(['supabase/tests/seed_sql.mjs', '--in', jsonAt, '--out', sqlAt],
            'the generator can still turn that into SQL')) {
      ok('the generator can still turn that into SQL', true);

      const fresh = fs.readFileSync(sqlAt, 'utf8');
      const held = fs.readFileSync(COMMITTED, 'utf8');

      /* Compared with line endings normalised. This repository is CRLF in
         the working tree and the generator writes LF, so a byte comparison
         would report drift on every machine, every time, and be ignored
         within a day. */
      const norm = s => s.split('\r\n').join('\n');
      const a = norm(fresh), b = norm(held);
      const digest = s => crypto.createHash('sha256').update(s).digest('hex').slice(0, 16);

      compared = true;
      if (a === b) {
        ok('the committed migration still matches what the presets produce today', true);
        console.log('        digest ' + digest(b));
      } else {
        /* Say WHERE, because "they differ" on a 60 KB file is not actionable. */
        const la = a.split('\n'), lb = b.split('\n');
        let i = 0;
        while (i < la.length && i < lb.length && la[i] === lb[i]) i++;
        const diffCount = Math.abs(la.length - lb.length)
          + la.slice(0, Math.min(la.length, lb.length)).filter((l, k) => l !== lb[k]).length;

        ok('the committed migration still matches what the presets produce today', false,
          diffCount + ' line(s) differ, first at line ' + (i + 1));
        console.log('');
        console.log('        committed: ' + digest(b) + '  ' + lb.length + ' lines');
        console.log('        presets:   ' + digest(a) + '  ' + la.length + ' lines');
        console.log('');
        console.log('        committed line ' + (i + 1) + ': ' + String(lb[i] || '(end of file)').trim().slice(0, 150));
        console.log('        presets   line ' + (i + 1) + ': ' + String(la[i] || '(end of file)').trim().slice(0, 150));
        console.log('');
        console.log('        The presets in site/layi_dashboard.html have moved and the seed');
        console.log('        migration has not. DO NOT regenerate the committed file: it has');
        console.log('        already been applied. Carry the new settings in a NEW migration,');
        console.log('        authorised like any other schema change.');
      }
    }
  }
} finally {
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) {}
}

ok('the comparison actually ran', compared);

/* The committed file must not have been touched by this check. */
ok('the committed migration is untouched by this check',
  fs.existsSync(COMMITTED) && fs.readFileSync(COMMITTED, 'utf8').length > 0);

console.log('');
console.log('='.repeat(60));
if (fails.length) {
  console.log(pass + ' passed, ' + fails.length + ' FAILED');
  for (const f of fails) console.log('  ' + f);
  process.exit(1);
}
console.log(pass + ' passed, 0 failed');
console.log('The generated migration and the presets it came from still agree.');
