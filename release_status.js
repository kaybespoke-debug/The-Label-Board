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

   THREE STATES THAT MUST NEVER COLLAPSE INTO EACH OTHER

     current      the deployed thing matches the source
     drift        the source moved and the deployment did not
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

/* ------------------------------------------------------- the checks */

const rows = [];
function row(o) { rows.push(o); }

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

  console.log('');
  console.log('='.repeat(74));
  console.log(rows.length + ' components: '
    + rows.filter(r => r.status === 'current').length + ' current, '
    + drift.length + ' drifted, '
    + unver.length + ' unverified, '
    + rows.filter(r => r.status === 'intentionally-undeployed').length + ' deliberately off');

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
    else if (kind === 'ledger') checkLedgerComponent(c);
    else if (kind === 'generator') checkGeneratorComponent(c);
    else row({ id: c.id, name: c.name, status: 'unverified', why: 'no stamp declared in the manifest' });
  }

  if (AS_JSON) {
    console.log(JSON.stringify({ git: GIT, components: rows }, null, 2));
  } else {
    print();
  }

  const drift = rows.filter(r => r.status === 'drift').length;
  process.exit(STRICT && drift ? 1 : 0);
})();
