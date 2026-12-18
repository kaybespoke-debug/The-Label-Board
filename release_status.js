#!/usr/bin/env node
/* =====================================================================
   WHAT IS ACTUALLY RUNNING.
   =====================================================================
   release.js answers "is the code correct". This answers "is the code
   running", which is a different question and the one that has cost this
   project four releases.

       node release_status.js                 the table
       node release_status.js --json          the same, machine readable
       node release_status.js --strict        exit 1 on drift
       node release_status.js --offline       skip every network check
       node release_status.js --record <id>   record a deployment you just did

   THE RULE THIS FILE EXISTS TO ENFORCE

   A successful front-end deployment says NOTHING about the migrations or
   the Edge Functions. They are published by different mechanisms, on
   different days, by different commands, and until 8 December 2026 the
   repository held no way to tell any of them apart. Each component here
   reports its own state or reports that it cannot be checked. There is no
   aggregate green.

   FOUR STATES THAT MUST NEVER COLLAPSE INTO EACH OTHER

     current      the deployed thing matches the source
     drift        the source moved and the deployment did not
     down         measured as not running. Added 9 December 2026, when both
                  Supabase projects turned out to be paused and nine
                  components reported their own state correctly without
                  anything being able to say that
     unverified   nobody can currently tell, and here is why

   plus one that is not a problem at all:

     intentionally-undeployed    billing, deliberately off

   A reporter that cannot distinguish the last two gets switched off within
   a week, because every run looks like a fire.
   ===================================================================== */
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const HERE = __dirname;
const args = process.argv.slice(2);
const AS_JSON = args.includes('--json');
const STRICT = args.includes('--strict');
const OFFLINE = args.includes('--offline');
const RECORD = (() => {
  const i = args.indexOf('--record');
  return i >= 0 ? args[i + 1] : null;
})();

const MANIFEST = path.join(HERE, 'deploy.manifest.json');
const LEDGER = path.join(HERE, 'deploy.ledger.json');

function readJson(p) {
  try {
    return JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch (e) {
    fail('cannot read ' + path.basename(p) + ': ' + e.message);
  }
}
function fail(msg) {
  console.error('release_status: ' + msg);
  process.exit(2);
}

const manifest = readJson(MANIFEST);
const ledger = readJson(LEDGER);

/* ---------------------------------------------------------------- git */

function git(argv, allowFail) {
  try {
    return execFileSync('git', argv, { cwd: HERE, encoding: 'utf8' }).trim();
  } catch (e) {
    if (allowFail) return null;
    return null;
  }
}

/* A component published from a branch that is not a working branch can never
   carry a version marker in what it SERVES, because the commit that adds
   markers lands on main and main is not what publishes it. For those there is
   one honest check left: fetch what is actually being served and compare it
   with the committed blob on the branch that publishes it.

   This is NOT the byte comparison F31 warns against. That warning is about
   comparing the live site with the WORKING TREE, which settles nothing,
   because the working tree is not what was deployed. Comparing against the
   deploy branch's own blob is a different question with a definite answer.

   Two things still have to be allowed for. Line endings differ between a blob
   and a checkout, so both sides are normalised. And a host that post-processes
   HTML would change the bytes without anything being stale, so a MISMATCH is
   reported as a question rather than a verdict, while a match is conclusive. */
function gitBlob(branch, filePath) {
  try {
    return execFileSync('git', ['show', branch + ':' + filePath],
                        { cwd: HERE, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  } catch (e) {
    return null;
  }
}

function normHash(text) {
  return crypto.createHash('sha256').update(String(text).replace(/\r\n/g, '\n'), 'utf8')
               .digest('hex').slice(0, 16);
}

const GIT = {
  branch: git(['rev-parse', '--abbrev-ref', 'HEAD']),
  head: git(['rev-parse', 'HEAD']),
  headShort: git(['rev-parse', '--short', 'HEAD']),
  dirty: (git(['status', '--porcelain']) || '').split('\n').filter(Boolean),
};
GIT.remotes = {};
for (const b of ['main', 'admin-deploy']) {
  GIT.remotes[b] = {
    local: git(['rev-parse', b], true),
    remote: git(['rev-parse', 'origin/' + b], true),
  };
}

/* Files of a folder that differ between the working tree and a branch.
   Used to answer "is what I am about to publish even committed". */
function uncommittedUnder(folder) {
  return GIT.dirty
    .map(l => l.slice(3).trim().replace(/^"|"$/g, ''))
    .filter(f => f === folder || f.startsWith(folder + '/'));
}

/* --------------------------------------------------------- digests */

function digestOfFile(abs) {
  return crypto.createHash('sha256').update(fs.readFileSync(abs)).digest('hex').slice(0, 16);
}

/* A folder's digest is the digest of its sorted (relative path, file digest)
   pairs, so a rename or a deletion moves it, not just an edit. */
function digestOfFolder(rel) {
  const root = path.join(HERE, rel);
  if (!fs.existsSync(root)) return null;
  const parts = [];
  (function walk(dir) {
    for (const name of fs.readdirSync(dir).sort()) {
      const abs = path.join(dir, name);
      const st = fs.statSync(abs);
      if (st.isDirectory()) {
        if (name === 'node_modules' || name === '.temp') continue;
        walk(abs);
      } else {
        parts.push(path.relative(root, abs).split(path.sep).join('/') + ':' + digestOfFile(abs));
      }
    }
  })(root);
  return crypto.createHash('sha256').update(parts.join('\n')).digest('hex').slice(0, 16);
}

/* Last commit that touched a path, so a drift report can say how long. */
function lastCommitFor(rel) {
  const sha = git(['log', '-1', '--format=%h', '--', rel], true);
  if (!sha) return null;
  const when = git(['log', '-1', '--format=%ad', '--date=short', '--', rel], true);
  const subject = git(['log', '-1', '--format=%s', '--', rel], true);
  return { sha, when, subject };
}

/* ------------------------------------------------- stamp extraction */

function between(text, marker, ends) {
  const i = text.indexOf(marker);
  if (i < 0) return null;
  const from = i + marker.length;
  const j = text.indexOf(ends, from);
  if (j < 0) return null;
  return text.slice(from, j);
}

async function httpText(url) {
  const res = await fetch(url, {
    redirect: 'follow',
    signal: AbortSignal.timeout(25000),
    headers: { 'cache-control': 'no-cache', 'user-agent': 'label-board-release-status' },
  });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  return await res.text();
}

/* Unlike httpText, this keeps a non-2xx answer instead of throwing it away,
   because for a database project the interesting replies are all non-2xx:
   540 means paused, 404 means running and there is no such function. */
async function httpProbe(url) {
  const res = await fetch(url, {
    redirect: 'manual',
    signal: AbortSignal.timeout(25000),
    headers: { 'cache-control': 'no-cache', 'user-agent': 'release-status' },
  });
  let body = '';
  try { body = (await res.text()).slice(0, 400); } catch (e) { body = ''; }
  return { status: res.status, body: body.trim() };
}

/* ------------------------------------------------------- the checks */

const rows = [];
function row(o) { rows.push(o); }

/* Returns true when it has recorded a row, false when it is not applicable
   and the caller should carry on with its own verdict. */
async function tryBlob(c, uncommitted, unpushed, why0) {
  if (!c.stamp || c.stamp.fallback !== 'blob') return false;
  if (!c.url || !c.branch || OFFLINE) return false;

  const f = c.stamp.files[0];
  const blob = gitBlob(c.branch, f.path);
  if (blob === null) {
    row({ id: c.id, name: c.name, status: 'unverified',
          why: why0 + ', and ' + f.path + ' could not be read from ' + c.branch,
          branch: c.branch, uncommitted, unpushed });
    return true;
  }

  let served;
  try { served = await httpText(c.url + f.url); }
  catch (e) {
    row({ id: c.id, name: c.name, status: 'unverified',
          why: why0 + ', and could not reach ' + c.url + f.url + ': ' + e.message,
          branch: c.branch, uncommitted, unpushed });
    return true;
  }

  const want = normHash(blob);
  const got = normHash(served);
  if (want === got) {
    row({ id: c.id, name: c.name, status: 'current',
          repoVersion: c.branch + ':' + path.basename(f.path),
          liveVersion: 'body matches, ' + want,
          why: why0 + ', so this is a body comparison against the blob on ' + c.branch
             + ' rather than a stamp. Conclusive on a match',
          branch: c.branch, uncommitted, unpushed });
  } else {
    row({ id: c.id, name: c.name, status: 'drift',
          repoVersion: c.branch + ' blob ' + want, liveVersion: 'served ' + got,
          why: why0 + ', and the body served by ' + c.url + ' does not match '
             + c.branch + ':' + f.path + '. Either the deploy is stale or the host is '
             + 'post-processing the HTML — settle which before calling it stale',
          branch: c.branch, uncommitted, unpushed });
  }
  return true;
}

async function checkHttpComponent(c) {
  const repo = [];
  let missingStamp = false;

  for (const f of c.stamp.files) {
    const abs = path.join(HERE, f.path);
    if (!fs.existsSync(abs)) {
      row({ id: c.id, name: c.name, status: 'unverified',
            why: 'source file missing from the repository: ' + f.path });
      return;
    }
    const v = between(fs.readFileSync(abs, 'utf8'), f.marker, f.ends);
    if (v === null) missingStamp = true;
    repo.push({ path: f.path, url: f.url, version: v });
  }

  const uncommitted = uncommittedUnder(c.folder);
  const branch = c.branch ? GIT.remotes[c.branch] : null;
  const unpushed = branch && branch.local && branch.remote && branch.local !== branch.remote;

  if (missingStamp && await tryBlob(c, uncommitted, unpushed,
        'no version marker in the source')) return;

  if (missingStamp) {
    row({
      id: c.id, name: c.name, status: 'unverified',
      why: 'no version marker in ' + repo.filter(r => r.version === null).map(r => r.path).join(', ')
         + '. A byte comparison is a guess, not a check: see F31',
      branch: c.branch, uncommitted, unpushed,
    });
    return;
  }

  const repoVersion = repo[0].version;
  if (c.stamp.mustAgree && repo.some(r => r.version !== repoVersion)) {
    row({
      id: c.id, name: c.name, status: 'drift', repoVersion: '(disagreeing)',
      why: 'the source files disagree with each other: '
         + repo.map(r => path.basename(r.path) + '=' + r.version).join(', ')
         + '. An installed phone keeps the old build until the service worker moves',
      branch: c.branch, uncommitted, unpushed,
    });
    return;
  }

  if (OFFLINE || !c.url) {
    row({ id: c.id, name: c.name, status: 'unverified', repoVersion,
          why: OFFLINE ? 'offline run, live version not fetched' : 'no url in the manifest',
          branch: c.branch, uncommitted, unpushed });
    return;
  }

  const live = [];
  for (const r of repo) {
    try {
      const text = await httpText(c.url + r.url);
      live.push({ path: r.path, version: between(text, c.stamp.files.find(f => f.path === r.path).marker,
                                                 c.stamp.files.find(f => f.path === r.path).ends) });
    } catch (e) {
      row({ id: c.id, name: c.name, status: 'unverified', repoVersion,
            why: 'could not reach ' + c.url + r.url + ': ' + e.message,
            branch: c.branch, uncommitted, unpushed });
      return;
    }
  }

  const liveVersion = live[0].version;
  const allAgree = live.every(l => l.version === liveVersion);

  /* The source carries a marker and the live page does not. For a component
     published from a non-working branch that is the NORMAL state, not a
     failure, so fall back to the body comparison before calling it
     unverified. */
  if (liveVersion === null && allAgree
      && await tryBlob(c, uncommitted, unpushed, 'the live page served no version marker')) return;

  let status, why;
  if (!allAgree) {
    status = 'drift';
    why = 'the live files disagree with each other: '
        + live.map(l => path.basename(l.path) + '=' + (l.version === null ? 'no marker' : l.version)).join(', ');
  } else if (liveVersion === null) {
    status = 'unverified';
    why = 'live page served no version marker. Deployed before stamping, or stamping was not deployed';
  } else if (liveVersion === repoVersion) {
    status = 'current';
    why = '';
  } else {
    status = 'drift';
    why = 'the repository is at ' + repoVersion + ' and ' + c.url + ' is serving ' + liveVersion;
  }

  row({ id: c.id, name: c.name, status, repoVersion, liveVersion, why,
        branch: c.branch, uncommitted, unpushed });
}

/* ---------------------------------------------------------------------
   IS THE DATABASE PROJECT RUNNING AT ALL.

   Added 9 December 2026, and it should have been here from the start. Every
   other component in this file assumes there is a database to deploy to.
   On the first day this file had network access, both projects answered

       HTTP 540  "Project paused. Please unpause the project before
                  proceeding."

   from Supabase's own gateway, and their REST hostnames had been withdrawn
   from DNS. The live customer app was serving layi-v87 to studios with no
   database behind it. Nine components reported their own state correctly
   and not one of them could say that.

   The probe is the functions gateway rather than the REST host on purpose:
   a paused project loses its <ref>.supabase.co DNS record, so a REST probe
   fails as "cannot resolve", which is indistinguishable from a network
   fault at this end. <ref>.functions.supabase.co is a wildcard and keeps
   resolving, so Supabase gets to answer for itself.

   Credentials are not used and not needed. Nothing is sent but the URL.
   --------------------------------------------------------------------- */
async function checkProjectComponent(c) {
  const ref = c.stamp.ref;
  if (!ref) {
    row({ id: c.id, name: c.name, status: 'unverified', why: 'no project ref in the manifest' });
    return;
  }
  if (OFFLINE) {
    row({ id: c.id, name: c.name, status: 'unverified', repoVersion: ref,
          why: 'offline run, project not probed' });
    return;
  }
  const url = 'https://' + ref + '.functions.supabase.co/' + (c.stamp.probePath || '');
  let p;
  try {
    p = await httpProbe(url);
  } catch (e) {
    row({ id: c.id, name: c.name, status: 'unverified', repoVersion: ref,
          why: 'could not reach ' + url + ': ' + e.message
             + '. That is this end of the wire, not an answer about the project' });
    return;
  }
  if (/project paused/i.test(p.body) || p.status === 540) {
    row({ id: c.id, name: c.name, status: 'down', repoVersion: ref,
          why: 'Supabase answered HTTP ' + p.status + ': "' + p.body + '"'
             + '. Nothing deployed to this project is running, and nothing can be '
             + 'deployed to it, until it is unpaused in the Supabase dashboard' });
    return;
  }
  if (p.status === 400 && /invalid/i.test(p.body)) {
    row({ id: c.id, name: c.name, status: 'down', repoVersion: ref,
          why: 'Supabase answered HTTP 400 "' + p.body + '", which is what it says for a '
             + 'project reference that does not exist. Check the ref in the manifest '
             + 'against the dashboard' });
    return;
  }
  row({ id: c.id, name: c.name, status: 'current', repoVersion: ref,
        liveVersion: 'gateway HTTP ' + p.status,
        why: 'the project answers. This says the project is RUNNING and nothing '
           + 'about which migrations or functions are on it — see the rows below' });
}

function checkLedgerComponent(c) {
  const digest = digestOfFolder(c.folder);
  if (digest === null) {
    row({ id: c.id, name: c.name, status: 'unverified',
          why: 'source folder missing from the repository: ' + c.folder });
    return;
  }
  const e = (ledger.entries && ledger.entries[c.id]) || null;
  const last = lastCommitFor(c.folder);
  const since = last ? last.sha + ', ' + last.when : 'unknown';

  if (c.intent === 'intentionally-undeployed') {
    const contradicted = e && e.state === 'recorded';
    row({
      id: c.id, name: c.name,
      status: contradicted ? 'drift' : 'intentionally-undeployed',
      repoVersion: digest,
      why: contradicted
        ? 'the manifest says this is deliberately not deployed and the ledger records a deployment. One of the two is wrong'
        : (c.note || ''),
    });
    return;
  }

  if (!e || e.state !== 'recorded' || !e.digest) {
    row({
      id: c.id, name: c.name, status: 'unverified', repoVersion: digest,
      why: 'no deployment recorded. Source last changed ' + since
         + '. Nothing in this repository can say whether that reached production; '
         + 'record it with --record ' + c.id + ' at the next deploy',
    });
    return;
  }

  if (e.digest === digest) {
    row({ id: c.id, name: c.name, status: 'current', repoVersion: digest,
          liveVersion: e.digest, why: 'recorded ' + e.at + (e.by ? ' by ' + e.by : '') });
  } else {
    row({
      id: c.id, name: c.name, status: 'drift', repoVersion: digest, liveVersion: e.digest,
      why: 'source changed after the recorded deployment of ' + e.at
         + '. Last source change ' + since + (last ? ': ' + last.subject : ''),
    });
  }
}

function checkGeneratorComponent(c) {
  const g = c.generator || {};
  const produces = g.produces && path.join(HERE, g.produces);
  if (!produces || !fs.existsSync(produces)) {
    row({ id: c.id, name: c.name, status: 'unverified',
          why: 'generated file missing: ' + (g.produces || 'not declared') });
    return;
  }
  const checker = g.check ? g.check.split(' ').slice(1) : null;
  if (!checker || !fs.existsSync(path.join(HERE, checker[0]))) {
    row({ id: c.id, name: c.name, status: 'unverified', repoVersion: digestOfFile(produces),
          why: 'no drift checker on disk (' + (g.check || 'none declared') + ')' });
    return;
  }
  try {
    execFileSync('node', checker, { cwd: HERE, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    row({ id: c.id, name: c.name, status: 'current', repoVersion: digestOfFile(produces),
          why: 'the generated migration still matches the presets it was made from' });
  } catch (e) {
    const out = ((e.stdout || '') + (e.stderr || '')).trim().split('\n').filter(Boolean);
    row({ id: c.id, name: c.name, status: 'drift', repoVersion: digestOfFile(produces),
          why: (out[out.length - 1] || 'the drift checker failed').slice(0, 160)
             + '. Remediate with a NEW migration, never by rewriting the applied one' });
  }
}

/* -------------------------------------------------------- recording */

function record(id) {
  const c = manifest.components.find(x => x.id === id);
  if (!c) fail('no component called ' + JSON.stringify(id) + ' in deploy.manifest.json');
  if (!c.stamp || c.stamp.kind !== 'ledger') {
    fail(id + ' is not a ledger component. Front ends report their own version over HTTP; '
       + 'there is nothing to record and recording one would be a claim nobody checked.');
  }
  const digest = digestOfFolder(c.folder);
  if (digest === null) fail('source folder missing: ' + c.folder);

  const who = process.env.USER || process.env.USERNAME || null;
  ledger.entries[id] = {
    state: 'recorded',
    commit: GIT.headShort,
    digest,
    at: new Date().toISOString().slice(0, 10),
    by: who,
  };
  const text = JSON.stringify(ledger, null, 2).replace(/\n/g, '\r\n') + '\r\n';
  fs.writeFileSync(LEDGER, text);
  console.log('recorded ' + id + ' as deployed at ' + GIT.headShort + ', digest ' + digest);
  console.log('');
  console.log('This records only that the source was at this digest when you ran the');
  console.log('deploy. It does not verify the deployment succeeded. If the deploy failed,');
  console.log('run it again and record again.');
}

/* ----------------------------------------------------------- output */

const PAD = {
  current: 'current',
  drift: 'DRIFT',
  unverified: 'unverified',
  down: 'NOT RUNNING',
  'intentionally-undeployed': 'off (intended)',
};

function print() {
  const w = Math.max(...rows.map(r => r.name.length), 20);
  console.log('');
  console.log('WHAT IS RUNNING — The Label Board');
  console.log('='.repeat(74));
  console.log('branch ' + GIT.branch + ' at ' + GIT.headShort
    + (GIT.dirty.length ? '  (' + GIT.dirty.length + ' uncommitted)' : '  (clean)'));
  for (const b of Object.keys(GIT.remotes)) {
    const r = GIT.remotes[b];
    if (!r.local || !r.remote) { console.log('  ' + b.padEnd(14) + 'not present locally'); continue; }
    console.log('  ' + b.padEnd(14) + (r.local === r.remote
      ? 'in step with origin'
      : 'LOCAL AND ORIGIN DISAGREE — a push is missing'));
  }
  console.log('='.repeat(74));

  for (const r of rows) {
    console.log('');
    console.log('  ' + r.name.padEnd(w) + '  ' + (PAD[r.status] || r.status));
    if (r.repoVersion) console.log('  ' + ' '.repeat(w) + '  repo: ' + r.repoVersion
      + (r.liveVersion ? '   live/recorded: ' + r.liveVersion : ''));
    if (r.branch) console.log('  ' + ' '.repeat(w) + '  publishes from ' + r.branch
      + (r.unpushed ? '  — WHICH HAS UNPUSHED COMMITS' : ''));
    if (r.uncommitted && r.uncommitted.length) {
      console.log('  ' + ' '.repeat(w) + '  uncommitted here: ' + r.uncommitted.join(', '));
    }
    if (r.why) {
      for (const line of wrap(r.why, 68)) console.log('  ' + ' '.repeat(w) + '  ' + line);
    }
  }

  const drift = rows.filter(r => r.status === 'drift');
  const unver = rows.filter(r => r.status === 'unverified');
  const down = rows.filter(r => r.status === 'down');

  console.log('');
  console.log('='.repeat(74));
  console.log(rows.length + ' components: '
    + rows.filter(r => r.status === 'current').length + ' current, '
    + down.length + ' NOT RUNNING, '
    + drift.length + ' drifted, '
    + unver.length + ' unverified, '
    + rows.filter(r => r.status === 'intentionally-undeployed').length + ' deliberately off');

  if (down.length) {
    console.log('');
    console.log('NOT RUNNING — measured, not guessed. Read these first: every other');
    console.log('row below assumes there is something to deploy to.');
    for (const r of down) console.log('  ' + r.name);
  }
  if (drift.length) {
    console.log('');
    console.log('DRIFTED — committed and not running:');
    for (const r of drift) console.log('  ' + r.name);
  }
  if (unver.length) {
    console.log('');
    console.log('UNVERIFIED is not the same as fine. Each one is a component whose');
    console.log('deployed state nothing in this repository can establish:');
    for (const r of unver) console.log('  ' + r.name);
  }
  console.log('');
  console.log('This command checks DEPLOYMENT. For correctness: node release.js');
}

function wrap(s, n) {
  const out = [];
  let line = '';
  for (const word of String(s).split(' ')) {
    if ((line + ' ' + word).trim().length > n) { out.push(line.trim()); line = word; }
    else line += ' ' + word;
  }
  if (line.trim()) out.push(line.trim());
  return out;
}

/* ------------------------------------------------------------- main */

(async function main() {
  if (RECORD) { record(RECORD); return; }

  for (const c of manifest.components) {
    const kind = (c.stamp && c.stamp.kind) || 'none';
    if (kind === 'http') await checkHttpComponent(c);
    else if (kind === 'project') await checkProjectComponent(c);
    else if (kind === 'ledger') checkLedgerComponent(c);
    else if (kind === 'generator') checkGeneratorComponent(c);
    else row({ id: c.id, name: c.name, status: 'unverified', why: 'no stamp declared in the manifest' });
  }

  if (AS_JSON) {
    console.log(JSON.stringify({ git: GIT, components: rows }, null, 2));
  } else {
    print();
  }

  const bad = rows.filter(r => r.status === 'drift' || r.status === 'down').length;
  process.exit(STRICT && bad ? 1 : 0);
})();
