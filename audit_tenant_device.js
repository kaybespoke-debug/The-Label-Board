// One device, two studios.
//
// Kayode created the six test accounts, signed into each, and every one showed
// his own studio: the same orders, the same four branches. Row level security
// was not bypassed and the database was not wrong. The leak was entirely on the
// device.
//
// The app is local-first, so localStorage holds a whole studio. hydrateFromCloud
// overwrote only the keys the cloud actually returned, and each seeded studio had
// exactly one row — its settings. Orders, products, staff, customers, branches:
// all left exactly as the previous studio had them, now displayed under the new
// studio's name.
//
// And in the other direction, worse. Both hydrate and pullCustomers/pullSuppliers
// read an empty cloud as "a new studio's first device" and pushed whatever was
// local up as theirs. Sign into a client's account on your own laptop and their
// empty business fills with your orders — written by you, with your credentials,
// and stored by a database doing exactly as instructed. Nothing in the schema
// could have caught it, which is why this suite is here and not in supabase/.
//
// The rule this holds: a device knows whose studio its data belongs to, and data
// only ever moves between a device and the studio that device is claimed by.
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

const A = '11111111-1111-1111-1111-111111111111';   // the studio already on the device
const B = '22222222-2222-2222-2222-222222222222';   // the studio signing in now

/* A Supabase stub that records every write. Chainable like the real client, and
   thenable so `await supa.from(x).select(y).eq(z)` resolves. */
function makeSupa(cloud, opts) {
  const writes = [];
  function q(table) {
    const st = { table, _op: 'select', _rows: null };
    const self = {
      select() { return self; },
      order() { return self; },
      eq() { return self; },
      single() { st._single = true; return self; },
      maybeSingle() { st._single = true; return self; },
      insert(r) { st._op = 'insert'; writes.push({ table, op: 'insert', rows: [].concat(r) }); return self; },
      update(r) { st._op = 'update'; writes.push({ table, op: 'update', rows: [].concat(r) }); return self; },
      upsert(r) { st._op = 'upsert'; writes.push({ table, op: 'upsert', rows: [].concat(r) }); return self; },
      delete() { st._op = 'delete'; writes.push({ table, op: 'delete', rows: [] }); return self; },
      not() { return self; },
      then(res) {
        /* A project that is paused, or a connection that is down, answers like
           this: no rows and an error. The app must treat it as "I do not know",
           never as "the cloud is populated". */
        if (opts && opts.failReads && st._op === 'select')
          return res({ data: null, error: { message: 'Project paused. Please unpause the project before proceeding.' } });
        if (st._op !== 'select') return res({ data: st._single ? { id: 'new-id' } : [], error: null });
        const rows = (cloud[table] || []);
        return res({ data: st._single ? (rows[0] || null) : rows, error: null });
      }
    };
    return self;
  }
  return { client: { from: q, auth: { signOut() {}, getUser: async () => ({ data: { user: null } }) } }, writes };
}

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
    style: {}, dataset: {}, options: [], classList: { add(){}, remove(){}, toggle(){}, contains(){ return false } },
    setAttribute(){}, getAttribute(){ return null }, appendChild(c){ return c }, addEventListener(){},
    removeEventListener(){}, querySelector(){ return null }, querySelectorAll(){ return [] }, focus(){}, select(){}, remove(){} });
  const sb = {
    console: { log(){}, warn(){}, error(){}, debug(){} },
    document: { getElementById(i){ return cache[i] || (cache[i] = mkEl(i)) }, querySelector(){ return mkEl() },
      querySelectorAll(){ return [] }, createElement(){ return mkEl() }, addEventListener(){}, removeEventListener(){},
      body: mkEl(), documentElement: mkEl(), head: mkEl(), execCommand(){ return true } },
    /* length and key() are part of localStorage and code does enumerate it:
       parkedOwners() walks every key to find what has been set aside. A fake
       without them answers "nothing is parked" to a device full of parked
       data, which is exactly the kind of false green this gate exists to
       prevent. */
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
  return { sb, run: e => vm.runInContext(e, sb), ls: _ls };
}

(async () => {

// ---------------------------------------------------------------------
section('Signing in as another studio does not show them the last one');
// ---------------------------------------------------------------------
{
  const { sb, run, ls } = boot();
  run('loadExample(true);');                       // studio A is on this device
  run(`store.set('${'layi_dash_biz_owner'}', ${JSON.stringify(A)});`);
  const beforeOrders = run('rawOrders().length');
  const beforeBranches = run('getBranches().length');
  ok('the device starts with the other studio on it', beforeOrders > 0 && beforeBranches > 1,
     beforeOrders + ' orders, ' + beforeBranches + ' branches');

  // studio B's cloud: settings only, exactly as the seed migration leaves it
  const bSettings = { company: { name: 'Okoro & Sons Shoes', banks: [] }, plan: 'starter',
    branches: [{ id: 'br-solo', name: 'The bench', location: 'Aba, Abia', active: true, does: ['footwear'] }],
    productionStages: ['Last & Pattern', 'Clicking', 'Closing', 'Lasting', 'Soling', 'Finishing'] };
  const { client, writes } = makeSupa({ app_state: [{ key: 'layi_dash_settings', data: bSettings }],
                                        customers: [], suppliers: [] });
  sb.__stub = client; run('supa=__stub;');
  run("liveMode=true; myBusinessId=" + JSON.stringify(B) + ";");
  await sb.hydrateFromCloud();

  ok('the previous studio\'s orders are gone', run('rawOrders().length') === 0,
     run('rawOrders().length') + ' left');
  ok('and its products', run('getProducts().length') === 0, String(run('getProducts().length')));
  ok('and its staff', run('getStaff().length') === 0, String(run('getStaff().length')));
  ok('and its customers', Object.keys(run('getCustomers()')).length === 0,
     String(Object.keys(run('getCustomers()')).length));
  ok('and its suppliers', run('getSuppliers().length') === 0, String(run('getSuppliers().length')));

  ok('the studio on screen is the one that signed in',
     run('(SETTINGS.company&&SETTINGS.company.name)') === 'Okoro & Sons Shoes',
     String(run('(SETTINGS.company&&SETTINGS.company.name)')));
  ok('with its own single branch, not the other studio\'s four',
     run('getBranches().length') === 1, String(run('getBranches().length')));
  ok('and its own trade\'s production stages',
     run('STAGES.indexOf("Clicking")') > 0, run('JSON.stringify(STAGES)'));

  // the part a database can never catch
  const leaked = writes.filter(w => w.op !== 'select' &&
    (w.rows || []).some(r => r && (r.business_id === B) && w.table === 'app_state'));
  ok('nothing from the previous studio was written into this one',
     writes.length === 0, JSON.stringify(writes.map(w => w.table + ':' + w.op)));
  ok('and specifically no app_state was pushed', leaked.length === 0, String(leaked.length));
}

// ---------------------------------------------------------------------
section('Signing back into the same studio keeps its data');
// ---------------------------------------------------------------------
// The wipe must be about a change of studio, not about signing in. Losing
// everything on every login would be a different bug wearing the same fix.
{
  const { sb, run } = boot();
  run('loadExample(true);');
  run(`store.set('layi_dash_biz_owner', ${JSON.stringify(A)});`);
  const before = run('rawOrders().length');
  const { client, writes } = makeSupa({ app_state: [], customers: [], suppliers: [] });
  sb.__stub = client; run('supa=__stub; liveMode=true; myBusinessId=' + JSON.stringify(A) + ';');
  await sb.hydrateFromCloud();
  ok('the studio\'s own orders survive its own login', run('rawOrders().length') === before,
     before + ' -> ' + run('rawOrders().length'));
  ok('and an empty cloud is seeded from the device it belongs to',
     writes.some(w => w.table === 'app_state' && w.op === 'upsert'),
     JSON.stringify(writes.map(w => w.table + ':' + w.op)));
}

// ---------------------------------------------------------------------
section('A device that has only ever run offline');
// ---------------------------------------------------------------------
// Somebody who used the app locally and has just signed up must not lose
// their work. No marker plus an empty cloud is a genuine first sync.
{
  const { sb, run } = boot();
  run('loadExample(true);');
  const before = run('rawOrders().length');
  const { client, writes } = makeSupa({ app_state: [], customers: [], suppliers: [] });
  sb.__stub = client; run('supa=__stub; liveMode=true; myBusinessId=' + JSON.stringify(B) + ';');
  await sb.hydrateFromCloud();
  ok('their local work is kept', run('rawOrders().length') === before,
     before + ' -> ' + run('rawOrders().length'));
  ok('and pushed up as theirs', writes.some(w => w.table === 'app_state' && w.op === 'upsert'));
  ok('and the device is now marked as theirs',
     run("store.get('layi_dash_biz_owner')") === B, String(run("store.get('layi_dash_biz_owner')")));
}

// ---------------------------------------------------------------------
section('An unmarked device whose cloud already has a studio on it');
// ---------------------------------------------------------------------
// Here the cloud is the authority: whatever is local was never synced and
// cannot be assumed to belong to the account now signing in.
{
  const { sb, run } = boot();
  run('loadExample(true);');
  const { client, writes } = makeSupa({
    app_state: [{ key: 'layi_dash_settings', data: { company: { name: 'Balogun Fabrics' }, branches: [] } }],
    customers: [], suppliers: [] });
  sb.__stub = client; run('supa=__stub; liveMode=true; myBusinessId=' + JSON.stringify(B) + ';');
  await sb.hydrateFromCloud();
  ok('the local data is cleared rather than adopted', run('rawOrders().length') === 0,
     String(run('rawOrders().length')));
  ok('the cloud\'s studio is what shows',
     run('(SETTINGS.company&&SETTINGS.company.name)') === 'Balogun Fabrics',
     String(run('(SETTINGS.company&&SETTINGS.company.name)')));
  ok('and nothing local was pushed into it', writes.length === 0,
     JSON.stringify(writes.map(w => w.table + ':' + w.op)));
}

// ---------------------------------------------------------------------
section('A signed-in studio cannot fill itself from our example');
// ---------------------------------------------------------------------
// This section used to assert the opposite, on the reasoning that a signed-in
// studio loading the example is not borrowing demo data, it is creating its
// own records. That reasoning was wrong about the risk. loadExample REPLACES
// everything, and on a live account the replacement does not stop at the
// device: it syncs to the cloud and to every other phone on the account. So
// the button a studio might press out of curiosity is a button that deletes
// their work everywhere at once, and our made-up label is what lands in its
// place. Kayode's call, 15 Sep: the example is for people who do not have a
// studio yet.
//
// What this section still has to prove is the half that was never in doubt:
// records a studio really does create are pushed, and pushed as theirs.
{
  const { sb, run } = boot();
  const { client, writes } = makeSupa({ app_state: [], customers: [], suppliers: [] });
  // signed in, device already claimed by this studio
  run(`store.set('layi_dash_biz_owner', ${JSON.stringify(B)});`);
  sb.__stub = client; run('supa=__stub; liveMode=true; myBusinessId=' + JSON.stringify(B) + ';');

  run("loadExampleAs('footwear');");
  ok('the example is refused on a live studio', run('rawOrders().length') === 0,
     'it loaded ' + run('rawOrders().length') + ' orders over a real studio');
  ok('and nothing about it reached the cloud',
     writes.filter(w => w.table === 'app_state').length === 0,
     'it pushed ' + writes.filter(w => w.table === 'app_state').length + ' rows of our demo data into a real studio');

  // Now the records a studio actually makes for itself.
  run("save('layi_dash_orders',[{id:'o1',client:'Real Client',garment:'Brogue',outfits:[]}]);");
  run("save('layi_dash_products',[{id:'p1',name:'Oxford'}]);");

  /* A SAVE IS QUEUED NOW, NOT FIRED. Every write goes into the outbox
     first and the drain loop is what reaches the server, which is the
     whole point of Batch E: a request that fails is retried and shown
     rather than logged to a console nobody has open. So the invariant
     has two halves now — the save is recorded as owed to the server, and
     draining sends it as THIS studio and no other. */
  const queued = new Set(JSON.parse(run('store.get(OUTBOX_KEY)') || '[]').map(e => e.key));
  ok('the orders it writes are owed to the cloud, not just written locally',
     queued.has('layi_dash_orders'), [...queued].join(', ') || 'nothing queued');
  ok('and so are the products', queued.has('layi_dash_products'), [...queued].join(', '));

  /* Twice, and it is not superstition: the sandbox runs setTimeout
     synchronously, so a drain is already in flight by the time the test asks
     for one. The first call leaves a note and returns; the second is the
     pass that finishes the queue. */
  await sb.drainOutbox();
  await sb.drainOutbox();
  await new Promise(r => setTimeout(r, 0));
  await sb.drainOutbox();
  const pushed = new Set(writes.filter(w => w.table === 'app_state').flatMap(w => (w.rows || []).map(r => r.key)));
  /* Orders are rows now, so they are NOT among the app_state writes. What
     app_state still carries is everything else, and the orders going up as
     rows is proved by the relational write below. */
  ok('and draining actually sends the app_state ones', pushed.has('layi_dash_products'),
     [...pushed].join(', ') || 'nothing pushed');
  ok('while the orders go up as rows instead',
     writes.some(w => w.table === 'orders'),
     'tables written: ' + [...new Set(writes.map(w => w.table))].join(', '));
  ok('every push carries this studio\'s business id and no other',
     writes.filter(w => w.table === 'app_state')
           .every(w => (w.rows || []).every(r => r.business_id === B)),
     'a push named the wrong studio');
}

// ---------------------------------------------------------------------
section('A signed-in studio with no business id writes nowhere');
// ---------------------------------------------------------------------
// myBusinessId||LAYI_BIZ used to be the fallback in eight places. LAYI_BIZ is
// the demo tenant's id, so every account that ever hit that fallback would
// have shared one business with every other account that hit it.
{
  const { sb, run } = boot();
  run('loadExample(true);');
  const { client, writes } = makeSupa({ app_state: [], customers: [], suppliers: [] });
  sb.__stub = client; run('supa=__stub; liveMode=true; myBusinessId=null;');
  const r = await sb.hydrateFromCloud();
  ok('hydrate refuses rather than falling back to the demo tenant', r === false, String(r));
  ok('and writes nothing anywhere', writes.length === 0,
     JSON.stringify(writes.map(w => w.table + ':' + w.op)));
}

// ---------------------------------------------------------------------
section('A cloud that cannot be read changes nothing at all');
// ---------------------------------------------------------------------
// THIS IS THE ONE THAT COST REAL DATA, and it was never tested. The caller
// said `rows.length>0 || !!error`, so a failed read counted as proof the cloud
// was populated. A paused project returns exactly that. An unmarked device was
// then wiped, and the restore never ran because it sits inside `if(!error)`.
// Somebody working offline lost the lot by signing in at the wrong moment.
//
// A failed read tells us nothing about who owns this device. So it must do
// nothing: no claim, no park, no delete.
{
  const { sb, run } = boot();
  run('loadExample(true);');
  const before = run('rawOrders().length');
  const beforeProducts = run('getProducts().length');
  const { client, writes } = makeSupa({ app_state: [], customers: [], suppliers: [] },
                                      { failReads: true });
  sb.__stub = client; run('supa=__stub; liveMode=true; myBusinessId=' + JSON.stringify(B) + ';');
  await sb.hydrateFromCloud();
  ok('the work on the device is untouched', run('rawOrders().length') === before,
     before + ' -> ' + run('rawOrders().length'));
  ok('and so is everything else on it', run('getProducts().length') === beforeProducts,
     beforeProducts + ' -> ' + run('getProducts().length'));
  ok('nothing was parked, because nothing was decided',
     Object.keys(run('parkedOwners()')).length === 0, JSON.stringify(run('parkedOwners()')));
  ok('the device is not claimed on a failed read',
     run("store.get('layi_dash_biz_owner')") !== B, String(run("store.get('layi_dash_biz_owner')")));
  ok('and nothing was pushed to a cloud we could not read', writes.length === 0,
     JSON.stringify(writes.map(w => w.table + ':' + w.op)));
}

// ---------------------------------------------------------------------
section('A studio that leaves a device gets its work back when it returns');
// ---------------------------------------------------------------------
// Isolation does not require destruction. We cannot recover a studio's data
// for them, so the app may never be the thing that deletes it.
{
  const { sb, run } = boot();
  run('loadExample(true);');
  run(`store.set('layi_dash_biz_owner', ${JSON.stringify(A)});`);
  const aOrders = run('rawOrders().length');
  const aName = run('(SETTINGS.company&&SETTINGS.company.name)');

  // Studio B signs in on A's device.
  const bSettings = { company: { name: 'Okoro & Sons Shoes', banks: [] }, branches: [] };
  const s1 = makeSupa({ app_state: [{ key: 'layi_dash_settings', data: bSettings }],
                        customers: [], suppliers: [] });
  sb.__stub = s1.client; run('supa=__stub; liveMode=true; myBusinessId=' + JSON.stringify(B) + ';');
  await sb.hydrateFromCloud();

  ok('B does not see A\'s orders', run('rawOrders().length') === 0,
     String(run('rawOrders().length')));
  ok('but A\'s work is set aside rather than deleted',
     (run('parkedOwners()') || {})[A] > 0, JSON.stringify(run('parkedOwners()')));

  // A signs back in on the same device.
  const s2 = makeSupa({ app_state: [], customers: [], suppliers: [] });
  sb.__stub = s2.client; run('supa=__stub; myBusinessId=' + JSON.stringify(A) + ';');
  await sb.hydrateFromCloud();

  ok('A gets every order back', run('rawOrders().length') === aOrders,
     aOrders + ' -> ' + run('rawOrders().length'));
  ok('and its own studio name with them',
     run('(SETTINGS.company&&SETTINGS.company.name)') === aName,
     String(run('(SETTINGS.company&&SETTINGS.company.name)')));
  ok('and B\'s turn on this device is now the one set aside',
     (run('parkedOwners()') || {})[B] > 0, JSON.stringify(run('parkedOwners()')));
}

// ---------------------------------------------------------------------
section('An empty vendor list on the server does not empty the device');
// ---------------------------------------------------------------------
// pullCustomers learned this and carries a comment about it. pullSuppliers sat
// ten lines below with the same shape and never did: an empty cloud overwrote
// the device's vendors with [] whenever the device was not allowed to seed.
{
  const { sb, run } = boot();
  run('loadExample(true);');
  run("save('layi_dash_suppliers',[{id:'s1',business:'Aso-oke House'},{id:'s2',business:'Balogun Trims'}]);");
  const before = run('getSuppliers().length');
  ok('the device starts with vendors on it', before === 2, String(before));
  run('_deviceWiped=true;');                    // not allowed to seed the cloud
  const { client } = makeSupa({ app_state: [], customers: [], suppliers: [] });
  sb.__stub = client; run('supa=__stub; liveMode=true; myBusinessId=' + JSON.stringify(B) + ';');
  await sb.pullSuppliers();
  ok('an empty server does not empty them', run('getSuppliers().length') === before,
     before + ' -> ' + run('getSuppliers().length'));
}

console.log('\n' + '='.repeat(64));
if (failures.length) {
  console.log(pass + ' passed, ' + failures.length + ' FAILED:');
  failures.forEach(f => console.log('  - ' + f));
  process.exit(1);
}
console.log(pass + ' passed, 0 failed');
console.log('\nA device knows whose studio it holds. Data moves between a device');
console.log('and that studio, and nowhere else. Nothing is ever deleted to');
console.log('achieve it, and a cloud we cannot read decides nothing.');
})();
