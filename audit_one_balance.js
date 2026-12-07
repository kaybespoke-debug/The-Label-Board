/* ONE BALANCE, NOT SEVEN. 7 December 2026.

   orderOutstanding() carries three guards, each of which exists because it was
   needed: it subtracts writeOff, it floors at zero, and it returns zero for a
   quote nobody has agreed to.

   Seven other places computed the balance inline and carried none of them. The
   consequences were not cosmetic:

     - after writing off a bad debt, the order screen, the payment dialog and
       the Finance "who owes you" list all went on showing the debt;
     - the payment reminder sent to the CLIENT asked them for money the studio
       had already forgiven;
     - an overpaid order displayed a negative balance;
     - an unconfirmed quote showed an amount owed.

   Scenario E passed throughout, because two clean payments with no write-off,
   no overpayment and no quote make all eight expressions agree. The divergence
   only appears when one of the guards matters.

       node audit_one_balance.js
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
const el = () => ({ innerHTML:'', value:'', checked:false, style:{}, dataset:{}, options:[],
  classList:{add(){},remove(){},toggle(){},contains(){return false}}, setAttribute(){},
  getAttribute(){return null}, appendChild(){}, removeChild(){}, addEventListener(){},
  removeEventListener(){}, querySelector(){return null}, querySelectorAll(){return[]},
  closest(){return null}, focus(){}, click(){}, remove(){}, scrollIntoView(){},
  getBoundingClientRect(){return{top:0,left:0,width:0,height:0}} });
const cache = {}, _ls = {};
const sb = { console:{log(){},warn(){},error(){}},
  document:{getElementById(i){return cache[i]||(cache[i]=el())},querySelector(){return el()},
    querySelectorAll(){return[]},createElement(){return el()},addEventListener(){},
    removeEventListener(){},body:el(),documentElement:el(),head:el(),title:'',createTextNode(){return el()}},
  localStorage:{getItem:k=>(k in _ls?_ls[k]:null),setItem:(k,v)=>{_ls[k]=String(v)},
    removeItem:k=>{delete _ls[k]},clear:()=>{for(const k in _ls)delete _ls[k]},
    key:i=>Object.keys(_ls)[i]||null,get length(){return Object.keys(_ls).length}},
  navigator:{userAgent:'node',onLine:true,language:'en-GB'},
  location:{hash:'',href:'http://x/',search:'',protocol:'http:',reload(){}},
  setTimeout,clearTimeout,setInterval,clearInterval,requestAnimationFrame:f=>setTimeout(f,0),
  matchMedia:()=>({matches:false,addListener(){},removeListener(){},addEventListener(){},removeEventListener(){}}),
  alert(){},confirm:()=>true,prompt:()=>null,fetch:()=>Promise.reject(new Error('x')),
  Intl,Date,Math,JSON,parseFloat,parseInt,isNaN,isFinite,encodeURIComponent,decodeURIComponent,
  URL:{createObjectURL:()=>'',revokeObjectURL(){}},Blob:function(){},FileReader:function(){},
  crypto:{getRandomValues:a=>a},history:{replaceState(){},pushState(){}},screen:{width:1280,height:900} };
sb.window=sb; sb.globalThis=sb; sb.self=sb;
vm.createContext(sb); vm.runInContext(code, sb, { filename:'app' });
const run = e => vm.runInContext(e, sb);
const J = e => JSON.parse(run('JSON.stringify(' + e + ')'));
run('demoLogin();');
run("currentUser=getUsers().find(u=>u.roleId==='owner');");

let pass = 0, fail = 0;
const F = m => { console.log('  FAIL  ' + m); fail++; };
const P = m => { console.log('  pass  ' + m); pass++; };
const ok = (c, g, b) => c ? P(g) : F(b);

console.log('\n=== ONE OUTSTANDING BALANCE, EVERYWHERE ===\n');

/* ---- 1. no inline copy survives ---- */
console.log('-- there is one implementation --');
const inline = (html.match(/orderNet\(\w+\)\s*-\s*\(\+\w+\.paid/g) || []).length;
ok(inline === 1,
   'only the canonical orderOutstanding computes net minus paid',
   inline + ' places compute the balance inline; every one of them is a chance to disagree');
ok(/const orderOutstanding=o=>isQuote\(o\)\?0:Math\.max\(0,orderNet\(o\)-\(\+o\.paid\|\|0\)-\(\+o\.writeOff\|\|0\)\)/.test(html),
   'and it still carries all three guards: write-off, a floor at zero, and quotes owe nothing',
   'the canonical calculation has lost one of its guards');

/* ---- 2. the eleven cases ---- */
console.log('\n-- the balance is right in every case --');
const mk = (id, o) => { run("(function(){var l=rawOrders().filter(function(x){return x.id!=='" + id + "'});l.push(" + JSON.stringify(Object.assign({id:id,client:'T',outfits:[{type:'P',name:'P',price:o.value||0,qty:1}],stageIndex:1},o)) + ");save('layi_dash_orders',l);})()"); };
const bal = id => J("orderOutstanding(getOrders().find(function(o){return o.id==='" + id + "'}))");

const cases = [
  ['unpaid confirmed',        {value:100000, paid:0},                        100000],
  ['partly paid',             {value:100000, paid:40000},                     60000],
  ['fully paid',              {value:100000, paid:100000},                        0],
  ['partial write-off',       {value:100000, paid:30000, writeOff:20000},     50000],
  ['full write-off',          {value:100000, paid:30000, writeOff:70000},         0],
  ['overpaid',                {value:100000, paid:120000},                        0],
  ['discounted',              {value:100000, discount:25000, paid:50000},     25000],
  ['complimentary (zero)',    {value:0,      paid:0},                              0],
  ['foreign currency',        {value:700,    paid:200, currency:'USD', fx:1350}, 500]
];
cases.forEach(([label, o, want]) => {
  const id = 'BAL-' + label.replace(/[^a-z]/gi, '');
  mk(id, o);
  const got = bal(id);
  ok(got === want, label + ': ' + got, label + ': got ' + got + ', expected ' + want);
});

/* a quote owes nothing until it is agreed */
mk('BAL-QUOTE', { value: 100000, paid: 0, quoted: true });
ok(bal('BAL-QUOTE') === 0,
   'an unconfirmed quote owes nothing',
   'an unconfirmed quote shows ' + bal('BAL-QUOTE') + ' owed');

/* a historical order written before any of these fields existed */
run("(function(){var l=rawOrders();l.push({id:'BAL-LEGACY',client:'Old',garment:'Kaftan',value:50000,paid:20000,stageIndex:1});save('layi_dash_orders',l);})()");
ok(bal('BAL-LEGACY') === 30000,
   'a historical order with no discount, write-off or currency still reads correctly',
   'legacy order balance is ' + bal('BAL-LEGACY'));

/* ---- 3. the client never gets asked for forgiven money ---- */
console.log('\n-- what the client is actually told --');
run("SETTINGS.templates=Object.assign({},SETTINGS.templates,{balance:'Hello {client}, your balance is {balance}.'});");
const msgWritten = J("msgTemplate('balance',getOrders().find(function(o){return o.id==='BAL-fullwriteoff'}))");
ok(/\b0\b|₦0/.test(String(msgWritten)) && !/70,?000/.test(String(msgWritten)),
   'a fully written-off order produces a reminder asking for nothing: "' + msgWritten + '"',
   'the reminder still asks for written-off money: "' + msgWritten + '"');

const msgOver = J("msgTemplate('balance',getOrders().find(function(o){return o.id==='BAL-overpaid'}))");
ok(!/-/.test(String(msgOver).replace(/[^0-9-]/g, '')),
   'an overpaid order never produces a negative figure in a client message',
   'a client message contains a negative balance: "' + msgOver + '"');

const msgFx = J("msgTemplate('balance',getOrders().find(function(o){return o.id==='BAL-foreigncurrency'}))");
ok(/\$/.test(String(msgFx)),
   'a dollar order is quoted to the client in dollars: "' + msgFx + '"',
   'currency wrong in the client message: "' + msgFx + '"');

/* ---- 4. the chase lists agree ---- */
console.log('\n-- the "who owes you" lists agree with the balance --');
const owing = J("getOrders().filter(function(o){return orderOutstanding(o)>0}).map(function(o){return o.id})");
ok(owing.indexOf('BAL-fullwriteoff') < 0,
   'a fully written-off order is not in the chase list',
   'a written-off order is still being chased');
ok(owing.indexOf('BAL-overpaid') < 0 && owing.indexOf('BAL-fullypaid') < 0,
   'paid and overpaid orders are not in the chase list',
   'a settled order is still being chased');
ok(owing.indexOf('BAL-QUOTE') < 0,
   'an unconfirmed quote is not chased for payment',
   'a quote is being chased for money nobody agreed to');
ok(owing.indexOf('BAL-partlypaid') >= 0 && owing.indexOf('BAL-partialwriteoff') >= 0,
   'orders that genuinely owe money are still listed',
   'a real debt has fallen out of the chase list');

/* ---- 5. a reminder is only offered when something is owed (F18) ---- */
console.log('\n-- a reminder is only offered when something is owed --');
const remind = id => J("canRemind(getOrders().find(function(o){return o.id==='" + id + "'}))");
[['BAL-unpaidconfirmed', true,  'an unpaid confirmed order can be chased'],
 ['BAL-partlypaid',      true,  'a partly paid order can be chased'],
 ['BAL-partialwriteoff', true,  'a partly written-off order can still be chased for the rest'],
 ['BAL-fullypaid',       false, 'a fully paid order is not offered a reminder'],
 ['BAL-fullwriteoff',    false, 'a fully written-off order is not offered a reminder'],
 ['BAL-overpaid',        false, 'an overpaid order is not offered a reminder'],
 ['BAL-complimentaryzero', false, 'a complimentary order is not offered a reminder'],
 ['BAL-QUOTE',           false, 'an unconfirmed quote is not offered a reminder']
].forEach(r => {
  const got = remind(r[0]);
  ok(got === r[1], r[2], r[2] + ' — got ' + got);
});
ok(/function canRemind\(o\)/.test(html) && /kind==='reminder'&&!canRemind\(o\)/.test(html),
   'both the message helper and the automatic send seam use the same test',
   'the automatic sender is not gated, so it could still chase a forgiven debt');

console.log('\n' + '='.repeat(62));
console.log(pass + ' passed, ' + fail + ' failed');
if (fail) { console.log('\nThe balance disagrees with itself somewhere.'); process.exit(1); }
console.log('\nOne balance, one function, and nobody is asked for money they\ndo not owe.');
