// Can a studio tell whether its work has reached the server?
//
// On 19 December a live project was read for the first time. One studio's
// nightly backups, thirteen days running, were byte-identical: 36,134 bytes
// each, zero orders, one customer, three settings rows. The studio was in use
// the whole time. Its work was never arriving, and nothing on any screen said
// so, for a month.
//
// Not a bug in the sync. A missing STATE. Every push in the app begins
//
//     if(!supa||!liveMode)return;
//
// so a device that is not in live mode queues nothing. The outbox stays empty,
// syncState() answers "ok", updateSyncPill() hides the pill, and the settings
// line that reports trouble renders nothing because there is no trouble. Four
// separate pieces of honest code agreeing that all is well, while no second
// copy of a month's work exists anywhere on earth.
//
// This is NOT the red "n changes not saved" pill. That one reports outbox
// failures, it is off on purpose, and audit_modal_body pins it off. A failure
// means the work was queued and refused. This means it was never queued.
//
// What this gate holds: the app can always answer "has this reached the
// server", including when the answer is never, and it answers by running the
// shipped functions rather than by matching text in them.
'use strict';
const fs = require('fs');
const vm = require('vm');

const appPath = process.argv[2] || 'site/layi_dashboard.html';
const html = fs.readFileSync(appPath, 'utf8');

let pass = 0;
const failures = [];
function ok(name, cond, detail = '') {
  if (cond) { pass++; console.log('  PASS  ' + name); }
  else { failures.push(name + (detail ? ' — ' + detail : '')); console.log('  FAIL  ' + name + (detail ? ' — ' + detail : '')); }
}
function section(t) { console.log('\n' + t); }

function boot() {
  const re = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
  let m, code = '';
  while ((m = re.exec(html))) {
    const a = m[1] || '';
    if (/\bsrc\s*=/.test(a)) continue;
    const t = a.match(/type\s*=\s*["']([^"']+)["']/i);
    if (t && !/javascript|module/i.test(t[1])) continue;
    code += '\n;' + m[2] + '\n';
  }
  const cache = {}, _ls = {};
  const mkEl = id => ({ _id: id, innerHTML: '', value: '', checked: false, textContent: '', placeholder: '',
    style: {}, dataset: {}, title: '', options: [], classList: { add(){}, remove(){}, toggle(){}, contains(){ return false } },
    setAttribute(){}, getAttribute(){ return null }, appendChild(c){ return c }, addEventListener(){},
    removeEventListener(){}, querySelector(){ return null }, querySelectorAll(){ return [] }, focus(){}, select(){}, remove(){} });
  const sb = {
    console: { log(){}, warn(){}, error(){}, debug(){} },
    document: { getElementById(i){ return cache[i] || (cache[i] = mkEl(i)) }, querySelector(){ return mkEl() },
      querySelectorAll(){ return [] }, createElement(){ return mkEl() }, addEventListener(){}, removeEventListener(){},
      body: mkEl(), documentElement: mkEl(), head: mkEl(), execCommand(){ return true } },
    localStorage: { getItem(k){ return k in _ls ? _ls[k] : null }, setItem(k, v){ _ls[k] = String(v) },
      removeItem(k){ delete _ls[k] },
      get length(){ return Object.keys(_ls).length },
      key(i){ const ks = Object.keys(_ls); return i >= 0 && i < ks.length ? ks[i] : null } },
    setTimeout: f => { try { f && f() } catch (e) {} }, clearTimeout(){}, setInterval(){}, clearInterval(){},
    requestAnimationFrame: f => { try { f && f() } catch (e) {} },
    navigator: { userAgent: 'node', onLine: true }, location: { href: '', hash: '', search: '' },
    alert(){}, confirm(){ return true }, prompt(){ return '' },
    matchMedia: () => ({ matches: false, addEventListener(){}, addListener(){} }),
    Math, Date, JSON, Object, Array, String, Number, Boolean, RegExp, Map, Set, Promise, Error,
    parseInt, parseFloat, isNaN, isFinite, encodeURIComponent, decodeURIComponent, Intl,
    btoa: s => Buffer.from(s, 'binary').toString('base64'),
    atob: s => Buffer.from(s, 'base64').toString('binary')
  };
  sb.window = sb; sb.globalThis = sb; sb._ls = _ls;
  vm.createContext(sb);
  vm.runInContext(code, sb, { filename: 'app' });
  return { sb, run: e => vm.runInContext(e, sb), ls: _ls, el: i => cache[i] };
}

// ---------------------------------------------------------------------
section('The month nobody was told about');
// ---------------------------------------------------------------------
{
  const { run, el } = boot();
  run('loadExample(true);');
  run('supa=null; liveMode=false;');              // exactly November
  run('updateSyncPill();');

  ok('the app knows it is on its own', run('syncState().kind') === 'local',
     'syncState said "' + run('syncState().kind') + '"');
  ok('and says so where the person is looking', el('syncPill').style.display === 'inline-flex',
     'the pill is ' + (el('syncPill').style.display || 'unset'));
  ok('in words, not a colour', /device/i.test(el('syncPillText').textContent || ''),
     'it reads "' + (el('syncPillText').textContent || '') + '"');
  ok('and it is not dressed as an error', el('syncPill').style.color !== 'var(--red)',
     'colour is ' + el('syncPill').style.color);

  // THE REGRESSION THIS EXISTS TO CATCH: the whole failure was four pieces of
  // code independently reporting "nothing to say". An empty outbox must never
  // again be read as a healthy one.
  ok('an empty queue is not mistaken for a safe device',
     run('outbox().length') === 0 && run('syncState().kind') === 'local',
     'queue ' + run('outbox().length') + ', state ' + run('syncState().kind'));
}

// ---------------------------------------------------------------------
section('Never is an answer, and it is the one that matters');
// ---------------------------------------------------------------------
{
  const { run } = boot();
  run('supa=null; liveMode=false;');
  /* The words the app actually uses. The first version of this check looked
     for "never" and failed a sentence that says "has ever reached", which is
     better English and the same fact. The gate was wrong, not the app. */
  ok('a device that has never reached the server says so plainly',
     /ever reached the server/i.test(run('cloudSeenText()')), run('cloudSeenText()'));
  ok('and does not leave a blank where a date goes',
     (run('cloudSeenText()') || '').trim().length > 10, run('cloudSeenText()'));

  run('markCloudReached();');
  ok('a confirmed write is remembered', /just now/i.test(run('cloudSeenText()')),
     run('cloudSeenText()'));

  // Only the server may set this. A device that merely tried must not claim it.
  const { run: r2 } = boot();
  r2('supa=null; liveMode=false;');
  r2('try{pushState("layi_dash_settings");}catch(e){}');
  ok('trying to push does not count as having reached it',
     /ever reached the server/i.test(r2('cloudSeenText()')), r2('cloudSeenText()'));
}

// ---------------------------------------------------------------------
section('The screen they go to when they want to ask');
// ---------------------------------------------------------------------
{
  const { run, el } = boot();
  run('supa=null; liveMode=false;');
  run('renderSyncQuiet();');
  const q = el('syncQuiet');
  ok('Settings answers the question even when nothing is stuck',
     q.style.display === 'block' && (q.innerHTML || '').length > 0,
     'display ' + q.style.display);
  ok('and it says there is no second copy',
     /no second copy/i.test(q.innerHTML || ''), (q.innerHTML || '').slice(0, 80));
  ok('nothing in there prints a storage key at anybody',
     !/layi_dash_/.test(q.innerHTML || ''), 'a key leaked into the sentence');
}

// ---------------------------------------------------------------------
section('When it IS reaching the server, it gets out of the way');
// ---------------------------------------------------------------------
{
  const { run, el } = boot();
  run('supa={from(){return{};}}; liveMode=true; markCloudReached();');
  run('updateSyncPill();');
  ok('a healthy device is told nothing in the top bar',
     run('syncState().kind') === 'ok' && el('syncPill').style.display === 'none',
     'state ' + run('syncState().kind') + ', pill ' + el('syncPill').style.display);
  run('renderSyncQuiet();');
  ok('but Settings still confirms it, rather than staying silent',
     /reached the server/i.test(el('syncQuiet').innerHTML || ''),
     (el('syncQuiet').innerHTML || '').slice(0, 80));
}

// ---------------------------------------------------------------------
section('The decision that was already taken is still taken');
// ---------------------------------------------------------------------
{
  const { run } = boot();
  // The red failures pill came off on request, 26 November. This gate must not
  // be a way of quietly putting it back under another name.
  ok('the red failures pill is still off', run('SYNC_ALARM') === false,
     'SYNC_ALARM is ' + run('SYNC_ALARM'));
  run('supa={from(){return{};}}; liveMode=true;');
  run('setOutbox([{id:"x",kind:"state",key:"layi_dash_settings",tries:99,business_id:"b"}]);');
  ok('a failure still does not raise an alarm in the top bar',
     run('syncState().kind') !== 'failed', 'state is ' + run('syncState().kind'));
  ok('and the local state does not pretend a failure is one of its own',
     run('syncState().kind') === 'pending' || run('syncState().kind') === 'ok',
     'state is ' + run('syncState().kind'));
}

console.log('\n' + '='.repeat(62));
if (failures.length) {
  console.log(pass + ' passed, ' + failures.length + ' FAILED');
  failures.forEach(f => console.log('  - ' + f));
  process.exit(1);
}
console.log(pass + ' passed, 0 failed');
console.log('A studio can always find out whether its work exists anywhere but here.');
