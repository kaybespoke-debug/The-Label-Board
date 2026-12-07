/* MIGRATE PRESERVES WHAT IT WAS GIVEN, 7 December 2026.

   migrate() runs on every read of every order. It used to rebuild cost lines
   and the batch object from an allowlist, so a field it did not name was gone
   before anything could see it, and the next save wrote the record back
   without it.

   That is not a hypothetical. A device on an older build stripped the bank
   reference off imported cost lines; the costs importer de-duplicates on that
   reference, so re-importing the same file added every cost a second time. On
   the reproduction order the cost went from 120,000 to 240,000 and the margin
   from 380,000 to 260,000, with nothing on screen to say so.

   The rule is now: copy what we were given, then normalise the keys we know.
   An intentional removal is still allowed, it just has to be written down.

   This gate exists so the next field added to a cost line or a batch does not
   have to be discovered the same way.

       node audit_migrate_preserve.js
*/
const fs = require('fs'), vm = require('vm');
const APP = process.argv[2] || 'site/layi_dashboard.html';
const html = fs.readFileSync(APP, 'utf8');

const re = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
let m, code = '';
while ((m = re.exec(html))) {
  const a = m[1] || '';
  if (/\bsrc\s*=/.test(a)) continue;
  const t = a.match(/type\s*=\s*["']([^"']+)["']/);
  if (t && !/javascript|module/i.test(t[1])) continue;
  code += m[2] + '\n';
}
const el = () => ({ innerHTML: '', value: '', checked: false, style: {}, dataset: {}, options: [],
  classList: { add() {}, remove() {}, toggle() {}, contains() { return false } },
  setAttribute() {}, getAttribute() { return null }, appendChild() {}, removeChild() {},
  addEventListener() {}, removeEventListener() {}, querySelector() { return null },
  querySelectorAll() { return [] }, closest() { return null }, focus() {}, click() {}, remove() {},
  scrollIntoView() {}, getBoundingClientRect() { return { top: 0, left: 0, width: 0, height: 0 } } });
const cache = {}, _ls = {};
const sb = {
  console: { log() {}, warn() {}, error() {} },
  document: { getElementById(i) { return cache[i] || (cache[i] = el()) }, querySelector() { return el() },
    querySelectorAll() { return [] }, createElement() { return el() }, addEventListener() {},
    removeEventListener() {}, body: el(), documentElement: el(), head: el(), title: '',
    createTextNode() { return el() } },
  localStorage: { getItem: k => (k in _ls ? _ls[k] : null), setItem: (k, v) => { _ls[k] = String(v) },
    removeItem: k => { delete _ls[k] }, clear: () => { for (const k in _ls) delete _ls[k] },
    key: i => Object.keys(_ls)[i] || null, get length() { return Object.keys(_ls).length } },
  navigator: { userAgent: 'node', onLine: true, language: 'en-GB' },
  location: { hash: '', href: 'http://localhost/', search: '', protocol: 'http:', reload() {} },
  setTimeout, clearTimeout, setInterval, clearInterval, requestAnimationFrame: f => setTimeout(f, 0),
  matchMedia: () => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} }),
  alert() {}, confirm: () => true, prompt: () => null, fetch: () => Promise.reject(new Error('offline')),
  Intl, Date, Math, JSON, parseFloat, parseInt, isNaN, isFinite, encodeURIComponent, decodeURIComponent,
  URL: { createObjectURL: () => '', revokeObjectURL() {} }, Blob: function () {}, FileReader: function () {},
  crypto: { getRandomValues: a => { for (let i = 0; i < a.length; i++) a[i] = Math.floor(Math.random() * 256); return a } },
  history: { replaceState() {}, pushState() {} }, screen: { width: 1280, height: 900 }
};
sb.window = sb; sb.globalThis = sb; sb.self = sb;
vm.createContext(sb);
vm.runInContext(code, sb, { filename: 'app' });
const run = e => vm.runInContext(e, sb);
const J = e => JSON.parse(run('JSON.stringify(' + e + ')'));

run('demoLogin();');
run("currentUser=getUsers().find(u=>u.roleId==='owner');");

let pass = 0, fail = 0;
const F = m => { console.log('  FAIL  ' + m); fail++; };
const P = m => { console.log('  pass  ' + m); pass++; };
const ok = (c, g, b) => c ? P(g) : F(b);

console.log('\n=== MIGRATE PRESERVES WHAT IT WAS GIVEN ===\n');

/* An order carrying, on purpose, keys this build has never heard of. */
const SEED = {
  id: 'web-MIGTEST', client: 'Preserve Test', value: 500000, stageIndex: 0,
  outfits: [{ type: 'Agbada', name: 'Test piece', price: 500000, qty: 1, inventedOutfitKey: 'keep-me' }],
  costs: [
    { label: 'Fabric', amount: '120000', supplier: 'Someone', ref: 'BANKREF-1', at: '2026-05-03', inventedCostKey: 'keep-me' },
    { label: 'Beading', amount: 8000, supplier: 'Bead co', out: true, sentAt: '2026-05-04', dueAt: '2026-05-09', inventedOutKey: 'keep-me-too' },
    { label: 'Stale outwork', amount: 100, supplier: '', sentAt: '2026-01-01', dueAt: '2026-01-02', backAt: '2026-01-03' }
  ],
  batch: { on: true, qty: '4', reached: [1, 1, 0, 0], inventedBatchKey: 'keep-me-three' }
};

console.log('-- a cost line keeps everything it arrived with --');
const c0 = J('migrate(' + JSON.stringify(SEED) + ').costs[0]');
ok(c0.ref === 'BANKREF-1', 'the bank reference survives (the field F9a destroyed)', 'ref was dropped');
ok(c0.at === '2026-05-03', 'the cost date survives', 'at was dropped');
ok(c0.inventedCostKey === 'keep-me',
   'A KEY THIS BUILD HAS NEVER HEARD OF SURVIVES — the whole point of this gate',
   'an unknown cost-line key was silently dropped: ' + JSON.stringify(c0));

console.log('\n-- and the known keys are still normalised --');
ok(c0.amount === 120000 && typeof c0.amount === 'number',
   'a string amount becomes a number', 'amount not normalised: ' + JSON.stringify(c0.amount));
ok(c0.label === 'Fabric' && c0.supplier === 'Someone', 'label and supplier kept', 'label/supplier wrong');
const cMissing = J("migrate({id:'x',costs:[{amount:5}]}).costs[0]");
ok(cMissing.label === '' && cMissing.supplier === '',
   'a missing label or supplier still normalises to empty string', 'missing keys not normalised');

console.log('\n-- outwork keys are cleared deliberately, not by omission --');
const c1 = J('migrate(' + JSON.stringify(SEED) + ').costs[1]');
ok(c1.out === true && c1.sentAt === '2026-05-04' && c1.inventedOutKey === 'keep-me-too',
   'an outwork line keeps its dates and its unknown key', 'outwork line lost something: ' + JSON.stringify(c1));
const c2 = J('migrate(' + JSON.stringify(SEED) + ').costs[2]');
ok(c2.out === undefined && c2.sentAt === undefined && c2.dueAt === undefined && c2.backAt === undefined,
   'a line that is NOT outwork has its outwork dates cleared, as before',
   'stale outwork dates survived on a non-outwork line: ' + JSON.stringify(c2));

console.log('\n-- the batch object, same rule --');
const b = J('migrate(' + JSON.stringify(SEED) + ').batch');
ok(b.inventedBatchKey === 'keep-me-three', 'a running batch keeps an unknown key', 'batch key dropped');
ok(b.on === true && b.qty === 4, 'quantity is still normalised to a number', 'batch qty not normalised: ' + JSON.stringify(b));
/* reached is one count PER STAGE, not per piece: how many of the batch have
   got as far as each stage. Normalising clamps every entry to the quantity. */
const nStages = J('STAGES.length');
ok(Array.isArray(b.reached) && b.reached.length === nStages && b.reached.every(n => n <= 4),
   'reached is still one entry per stage, each clamped to the quantity',
   'reached wrong: ' + JSON.stringify(b.reached) + ' against ' + nStages + ' stages');
const bOff = J("migrate({id:'x',batch:{on:false,qty:9}}).batch");
ok(bOff.on === false && bOff.qty === undefined,
   'a batch that is off is still the plain {on:false}, unchanged behaviour', 'off-batch shape changed: ' + JSON.stringify(bOff));

console.log('\n-- an outfit keeps its unknown keys too --');
const o0 = J('migrate(' + JSON.stringify(SEED) + ').outfits[0]');
ok(o0.inventedOutfitKey === 'keep-me' && o0.qty === 1, 'outfits were already preserved and still are', 'outfit lost a key');

console.log('\n-- repeated reads do not erode the record --');
run('_mt=' + JSON.stringify(SEED) + ';_a=migrate(JSON.parse(JSON.stringify(_mt)));_b=migrate(JSON.parse(JSON.stringify(_a)));_c=migrate(JSON.parse(JSON.stringify(_b)));');
const once = J('_a'), thrice = J('_c');
ok(JSON.stringify(once) === JSON.stringify(thrice),
   'migrating three times equals migrating once: it is idempotent',
   'migrate is not idempotent; the record changes on repeated reads');
ok(thrice.costs[0].ref === 'BANKREF-1' && thrice.costs[0].inventedCostKey === 'keep-me',
   'and the unknown keys are still there after three reads', 'keys eroded over repeated reads');

console.log('\n-- a full read, save and read again --');
run("save('layi_dash_orders',[]);save('layi_dash_orders_done',[]);");
run("save('layi_dash_orders',[" + JSON.stringify(SEED) + "]);");
run("var _l=getOrders();save('layi_dash_orders',_l);");          // what any ordinary edit does
const rt = J("getOrders().find(function(o){return o.id==='web-MIGTEST'}).costs[0]");
ok(rt.ref === 'BANKREF-1' && rt.inventedCostKey === 'keep-me',
   'reading, saving and reading back preserves the reference and the unknown key',
   'a read-save-read round trip lost information: ' + JSON.stringify(rt));

console.log('\n-- historical records with none of this still work --');
const legacy = J("migrate({id:'L-OLD',client:'Old',garment:'Kaftan',value:50000})");
ok(Array.isArray(legacy.costs) && legacy.costs.length === 0, 'an order with no costs gets an empty list', 'legacy costs wrong');
ok(legacy.batch && legacy.batch.on === false, 'an order with no batch gets {on:false}', 'legacy batch wrong');
ok(legacy.outfits.length === 1 && legacy.outfits[0].qty === 1,
   'an order written before outfits existed still gets one piece', 'legacy outfit rebuild broken');

console.log('\n-- and the money still adds up --');
const cost = J('orderCost(migrate(' + JSON.stringify(SEED) + '))');
ok(cost === 128100, 'orderCost totals the lines exactly as before (120000 + 8000 + 100)',
   'orderCost changed: ' + cost);

console.log('\n' + '='.repeat(62));
console.log(pass + ' passed, ' + fail + ' failed');
if (fail) { console.log('\nmigrate() is dropping information again.'); process.exit(1); }
console.log('\nWhat a record arrives with, it leaves with, unless something\nsays otherwise in as many words.');
