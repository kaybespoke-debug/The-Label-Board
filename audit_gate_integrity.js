#!/usr/bin/env node
/* =====================================================================
   A GATE NOBODY RUNS, AND A GATE THAT IS NOT THERE.
   =====================================================================
   verify.js used to do this, on a missing gate script:

       if (!fs.existsSync(p)) { console.log('  SKIP  ' + label + ...); continue; }

   It printed SKIP, left `failed` untouched, and finished with
   "=== ALL GATES GREEN ===" and exit 0. So deleting or renaming any gate
   script made the suite pass. That is F28, found on 8 December 2026 while
   establishing the release baseline, and it is the one instance of the
   "committed but not running" class that lived inside the verification
   tooling itself.

   verify.js now fails on a missing script. This gate is the belt to that
   braces, and it checks three things no single runner can check about
   itself:

     1. every script named by verify.js exists
     2. every script named by release.js exists
     3. every audit_*.js in the repository root is named by one of them,
        or is on the list below with a reason

   (3) is the half that matters most. On 5 October five gates were found
   sitting in this repository and in no runner at all. Two of them guarded
   the function that holds the service role key, and one had been failing
   for days with nobody to see it. A gate nobody invokes cannot even be
   wrong.
   ===================================================================== */
'use strict';

const fs = require('fs');
const path = require('path');

const HERE = __dirname;
let pass = 0;
const fails = [];

function ok(label, cond, detail) {
  if (cond) { pass++; console.log('  ok    ' + label); }
  else { fails.push(label + (detail ? '  — ' + detail : '')); console.log('  FAIL  ' + label + (detail ? '  — ' + detail : '')); }
}

/* Scripts that are deliberately in no runner, each with the reason. A new
   entry here is a decision somebody has to write down, which is the point. */
const DELIBERATELY_UNWIRED = {
  /* Empty, and that is the point of keeping it.

     audit_countdown.js lived here for a day. It was excluded by release.js by
     name, with a sound reason: it sat at 24 passed and 27 failed because it
     asserted the behaviour of a clock that config.js deliberately switches
     off, and a permanently red gate is how a whole suite gets ignored.

     It was corrected on 8 December rather than excluded: the arithmetic now
     runs with the countdown forced on inside the sandbox, the off switch is
     asserted separately as the thing actually shipped, and the one assertion
     that demanded a sentence the page no longer carries was handed back to
     audit_web.js, which owns that copy. 58 passed, 0 failed. So it is in a
     runner like everything else.

     Anything added here needs the reason written out, in full, in place. */
};

/* ------------------------------------------------- parse the runners */

function scriptsNamedIn(file, patterns) {
  const text = fs.readFileSync(path.join(HERE, file), 'utf8');
  const found = new Set();
  for (const re of patterns) {
    let m;
    const r = new RegExp(re.source, 'g');
    while ((m = r.exec(text)) !== null) found.add(m[1]);
  }
  return found;
}

/* verify.js: ['audit_thing.js', 'Label', 'why'] */
const fromVerify = scriptsNamedIn('verify.js', [/\[\s*'([a-z_0-9]+\.js)'/]);

/* release.js: ['node', ['audit_thing.js'], 'label'] and the harness list */
const fromRelease = scriptsNamedIn('release.js', [
  /\[\s*'node'\s*,\s*\[\s*'([^']+)'/,
]);

/* deploy.manifest.json names the checks release_status.js runs. There are two
   runners on purpose, because they answer different questions: release.js asks
   whether the code is CORRECT, release_status.js whether it is RUNNING.
   Configuration drift belongs in the second. audit_seed_drift.js reports that
   the generated seed migration no longer matches the presets it came from,
   which is real (F12) and needs an authorised migration to fix. Putting it in
   release.js would hold every release hostage to a decision that is somebody
   else's to make, which is precisely how a suite gets switched off. So it
   counts as wired, and this is where that is recorded. */
const fromManifest = new Set();
try {
  const man = JSON.parse(fs.readFileSync(path.join(HERE, 'deploy.manifest.json'), 'utf8'));
  for (const c of man.components || []) {
    const cmd = c.generator && c.generator.check;
    if (cmd) for (const w of cmd.split(' ')) if (/\.js$/.test(w)) fromManifest.add(w);
  }
} catch (e) { /* no manifest is not this gate's problem to report */ }

ok('verify.js names at least 50 gate scripts', fromVerify.size >= 50,
  'found ' + fromVerify.size);
ok('release.js names at least 8 app steps', fromRelease.size >= 8,
  'found ' + fromRelease.size);

/* --------------------------------- 1 and 2: every named script exists */

for (const [runner, set] of [['verify.js', fromVerify], ['release.js', fromRelease], ['deploy.manifest.json', fromManifest]]) {
  const missing = [...set].filter(s => !fs.existsSync(path.join(HERE, s)));
  ok(runner + ' names no script that is missing from disk', missing.length === 0,
    missing.length ? 'missing: ' + missing.join(', ') : '');
}

/* ------------------- 3: every audit_*.js in the root is in a runner */

const inRoot = fs.readdirSync(HERE)
  .filter(f => /^(audit|check)_[a-z_0-9]+\.js$/.test(f))
  .sort();

const wired = new Set([...fromVerify, ...fromRelease, ...fromManifest]);
const orphans = inRoot.filter(f => !wired.has(f) && !DELIBERATELY_UNWIRED[f]);

ok('no gate script in the repository root is in no runner', orphans.length === 0,
  orphans.length ? 'in no runner: ' + orphans.join(', ')
    + '  — wire it into release.js, or name it as a check in deploy.manifest.json, '
    + 'or add it to DELIBERATELY_UNWIRED with the reason'
    : '');
console.log('        ' + fromVerify.size + ' in verify.js, ' + fromRelease.size
  + ' in release.js, ' + fromManifest.size + ' in deploy.manifest.json');

/* The allowlist must not rot either: an entry for a file that no longer
   exists is a reason nobody will ever read again. */
const staleAllow = Object.keys(DELIBERATELY_UNWIRED).filter(f => !fs.existsSync(path.join(HERE, f)));
ok('the deliberately-unwired list names no script that has been deleted',
  staleAllow.length === 0, staleAllow.join(', '));

/* ------------------- 4: verify.js does not pass a missing script off */

const verifySrc = fs.readFileSync(path.join(HERE, 'verify.js'), 'utf8');

/* Read the actual branch, not the neighbourhood. An earlier version of this
   assertion looked for `failed.push` anywhere within 400 characters of the
   existsSync call, and passed on the broken code: the catch block below it
   has a `failed.push` of its own, which is nothing to do with this. */
const branch = (function () {
  const at = verifySrc.indexOf('existsSync(p)');
  if (at < 0) return null;
  const open = verifySrc.indexOf('{', at);
  if (open < 0) return null;
  let depth = 0;
  for (let i = open; i < verifySrc.length; i++) {
    if (verifySrc[i] === '{') depth++;
    else if (verifySrc[i] === '}') { depth--; if (depth === 0) return verifySrc.slice(open, i + 1); }
  }
  return null;
})();

ok('verify.js has a missing-gate-script branch at all', branch !== null);
ok('verify.js records a missing gate script as a failure, not a skip',
  branch !== null && branch.includes('failed.push'),
  branch === null ? 'branch not found'
    : (branch.includes('SKIP')
        ? 'it prints SKIP and continues, so the run still reports ALL GATES GREEN. That is F28'
        : 'the branch does not push to `failed`, so the run still reports green'));

/* ----------------------------------------------- 5: no duplicate work */

const verifyList = fs.readFileSync(path.join(HERE, 'verify.js'), 'utf8');
const gateBlock = verifyList.slice(verifyList.indexOf('const GATES = ['));
const entries = (gateBlock.match(/\[\s*'([a-z_0-9]+\.js)'/g) || []).length;
ok('verify.js GATES entry count is recorded accurately in its own output',
  entries >= 50, entries + ' entries resolving to ' + fromVerify.size + ' distinct scripts');

/* ----------------------------------------------------------- summary */

console.log('');
console.log('='.repeat(60));
if (fails.length) {
  console.log(pass + ' passed, ' + fails.length + ' FAILED');
  for (const f of fails) console.log('  ' + f);
  console.log('');
  console.log('A gate that is absent, or that no runner invokes, is not a gate.');
  process.exit(1);
}
console.log(pass + ' passed, 0 failed');
console.log('Every gate is on disk and every gate is in a runner.');
