/* =====================================================================
   The inbox: customer conversations stay with the studio they were sent
   to, and inside it, with the people the owner chose.

   What a conversation holds is a customer's phone number and whatever
   they chose to write. So this suite attacks it from every position that
   should see nothing: another studio, a teammate without `inbox`, an
   anonymous caller, a studio without the inbox at all. Then it shows each
   refusal turning into the same operation succeeding once it is allowed,
   because a check that only ever sees the refusal cannot tell a working
   rule from a broken table.

   Built the way Supabase is, with its default grants to anon and
   authenticated in place first, so every revoke in the migration is
   actually exercised rather than given for free by a bare Postgres.

   usage: node supabase/tests/inbox_harness.mjs
   ===================================================================== */

import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const repo = join(import.meta.dirname, '..', '..');
let pass = 0;
const failures = [];
function ok(name, condition, detail = '') {
  if (condition) { pass++; console.log('  PASS  ' + name); }
  else { failures.push(name + (detail ? ' — ' + detail : '')); console.log('  FAIL  ' + name + (detail ? ' — ' + detail : '')); }
}
function section(t) { console.log('\n' + t + '\n' + '-'.repeat(t.length)); }

const db = await PGlite.create();
await db.exec(readFileSync(join(repo, 'supabase/tests/auth_stub.sql'), 'utf8'));
await db.exec(`
  alter default privileges in schema public grant all on tables to anon, authenticated;
  alter default privileges in schema public grant all on functions to anon, authenticated;
`);
for (const f of readdirSync(join(repo, 'supabase/migrations')).filter(f => f.endsWith('.sql')).sort()) {
  try { await db.exec(readFileSync(join(repo, 'supabase/migrations', f), 'utf8')); }
  catch (e) { console.error('  ' + f + ': FAILED — ' + e.message); process.exit(1); }
}
if (process.env.TLB_MUTATION_SQL) {
  await db.exec(readFileSync(process.env.TLB_MUTATION_SQL, 'utf8'));
  console.log('Built from the migrations, plus a deliberate mutation.');
} else {
  console.log('Built from the migrations alone.');
}

const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const one = async (sql, p = []) => { const r = await q(sql, p); return r.length ? Object.values(r[0])[0] : null; };

async function as(role, userId, sql, p = []) {
  await db.exec('begin');
  try {
    if (userId) {
      await db.query("select set_config('request.jwt.claims', $1, true)",
        [JSON.stringify({ sub: userId, role })]);
    } else {
      await db.query("select set_config('request.jwt.claims', '', true)");
    }
    await db.exec('set local role ' + role);
    const r = await db.query(sql, p);
    await db.exec('commit');
    return { rows: r.rows, error: null, affected: r.affectedRows ?? r.rows.length };
  } catch (e) {
    try { await db.exec('rollback'); } catch {}
    return { rows: [], error: String(e.message).split('\n')[0], affected: 0 };
  }
}
const asUser = (u, sql, p) => as('authenticated', u, sql, p);
const asAnon = (sql, p) => as('anon', null, sql, p);
const asService = (sql, p) => as('service_role', null, sql, p);

/* =====================================================================
   0. ONLY LAYI HAS IT, BEFORE ANYBODY ELSE IS MADE
   ===================================================================== */
section('0. The migration turns the inbox on for LAYI and nobody else');
{
  const rows = await q(`select b.slug from public.inbox_settings s join public.businesses b on b.id = s.business_id`);
  ok('exactly one studio has the inbox after the migrations', rows.length === 1, JSON.stringify(rows));
  ok('and it is LAYI', rows[0]?.slug === 'layi');
}

/* =====================================================================
   FIXTURES. Studio A and B have the inbox, C does not.
   ===================================================================== */
const A = 'a1000000-0000-0000-0000-00000000000a';
const B = 'b1000000-0000-0000-0000-00000000000b';
const C = 'c1000000-0000-0000-0000-00000000000c';
const U = {
  aOwner:   'a1000000-0000-0000-0000-000000000001',
  aCare:    'a1000000-0000-0000-0000-000000000002',   // custom role holding `inbox`
  aManager: 'a1000000-0000-0000-0000-000000000003',
  aStaff:   'a1000000-0000-0000-0000-000000000004',
  bOwner:   'b1000000-0000-0000-0000-000000000001',
  cOwner:   'c1000000-0000-0000-0000-000000000001',
};
await db.query(`insert into auth.users (id,email) select v.id::uuid, v.e from (values
  ($1,'ao@inbox.test'),($2,'ac@inbox.test'),($3,'am@inbox.test'),($4,'as@inbox.test'),
  ($5,'bo@inbox.test'),($6,'co@inbox.test')) v(id,e)`,
  [U.aOwner, U.aCare, U.aManager, U.aStaff, U.bOwner, U.cOwner]);
for (const [id, name] of [[A, 'Studio A'], [B, 'Studio B'], [C, 'Studio C']]) {
  await db.query(`insert into public.businesses (id,name,slug,plan,status) values ($1,$2,$3,'pro','active')`,
    [id, name, name.toLowerCase().replace(' ', '-')]);
}
const CARE_ROLE = await one(`insert into public.business_roles (business_id,key,name,tier)
  values ($1,'care','Customer care','staff') returning id`, [A]);
await db.query(`insert into public.business_role_permissions (role_id, permission_key) values ($1,'inbox')`, [CARE_ROLE]);

async function member(biz, user, key, roleId) {
  const rid = roleId || await one(`select id from public.business_roles where business_id=$1 and key=$2`, [biz, key]);
  await db.query(`insert into public.memberships (business_id,user_id,role,role_id,status)
    values ($1,$2,$3,$4,'active')
    on conflict (business_id,user_id) do update set role=excluded.role, role_id=excluded.role_id`,
    [biz, user, key === 'care' ? 'staff' : key, rid]);
}
await member(A, U.aOwner, 'owner');
await member(A, U.aCare, 'care', CARE_ROLE);
await member(A, U.aManager, 'manager');
await member(A, U.aStaff, 'staff');
await member(B, U.bOwner, 'owner');
await member(C, U.cOwner, 'owner');

await db.query(`insert into public.inbox_settings (business_id, website_key) values
  ($1,'key-for-studio-a-000000000000000000'), ($2,'key-for-studio-b-000000000000000000')`, [A, B]);
await db.query(`insert into public.inbox_channels (business_id, kind, external_id, label) values
  ($1,'whatsapp','PHONE_A','A WhatsApp'), ($1,'facebook','PAGE_A','A Facebook'),
  ($2,'whatsapp','PHONE_B','B WhatsApp'), ($3,'whatsapp','PHONE_C','C WhatsApp')`, [A, B, C]);

const ingest = (kind, chan, contact, name, extId, body, at = null) => asService(
  `select public.inbox_ingest($1,$2,$3,$4,$5,$6,$7,null,$8) as id`,
  [kind, chan, contact, name, kind === 'whatsapp' ? '+' + contact : null, extId, body, at]);

/* =====================================================================
   1. STRUCTURE
   ===================================================================== */
section('1. Structure');
{
  const T = ['inbox_settings', 'inbox_channels', 'inbox_conversations', 'inbox_messages'];
  const rows = await q(`select relname, relrowsecurity r, relforcerowsecurity f from pg_class
    where relnamespace='public'::regnamespace and relname = any($1)`, [T]);
  ok('RLS is on and forced on all four inbox tables',
    rows.length === 4 && rows.every(x => x.r && x.f), JSON.stringify(rows));

  let leaks = [];
  for (const t of T) for (const role of ['anon', 'authenticated']) for (const priv of ['INSERT', 'DELETE', 'TRUNCATE']) {
    if (await one(`select has_table_privilege($1, $2, $3)`, [role, 'public.' + t, priv])) leaks.push(`${role} ${priv} ${t}`);
  }
  ok('no browser role may insert, delete or truncate any of them, Supabase default grants notwithstanding',
    leaks.length === 0, leaks.join(', '));
  ok('anon cannot even read them',
    !(await one(`select has_table_privilege('anon','public.inbox_messages','SELECT')`)));

  const cols = (await q(`select column_name from information_schema.column_privileges
    where table_schema='public' and table_name='inbox_conversations'
      and grantee='authenticated' and privilege_type='UPDATE' order by 1`)).map(r => r.column_name);
  ok('a member may update exactly five columns of a conversation',
    JSON.stringify(cols) === JSON.stringify(['assigned_to', 'contact_name', 'customer_key', 'status', 'unread']),
    cols.join(','));
  ok('and no column of a message, a channel or the settings',
    !(await one(`select has_table_privilege('authenticated','public.inbox_messages','UPDATE')`))
    && !(await one(`select has_table_privilege('authenticated','public.inbox_channels','UPDATE')`))
    && !(await one(`select has_table_privilege('authenticated','public.inbox_settings','UPDATE')`)));

  const cat = (await q(`select enforceable from public.permission_catalogue where key='inbox'`))[0];
  ok('`inbox` is in the permission catalogue, enforced by the database', cat?.enforceable === 'database');
  const holders = await q(`select r.key from public.business_role_permissions p
    join public.business_roles r on r.id = p.role_id
    where r.business_id = $1 and p.permission_key = 'inbox'`, [A]);
  const keys = holders.map(h => h.key).sort().join(',');
  ok('of the roles a studio is given, only Owner holds it; the rest wait for the owner to choose',
    keys === 'care,owner', keys);

  let callable = [];
  for (const f of ['inbox_ingest(text,text,text,text,text,text,text,jsonb,timestamptz)',
                   'inbox_ingest_echo(text,text,text,text,text,timestamptz)',
                   'inbox_record_outbound(uuid,uuid,text,text,text,text)',
                   'inbox_message_status(text,text,text)']) {
    for (const role of ['anon', 'authenticated']) {
      if (await one(`select has_function_privilege($1, $2, 'execute')`, [role, 'public.' + f])) callable.push(role + ' ' + f);
    }
    if (!(await one(`select has_function_privilege('service_role', $1, 'execute')`, ['public.' + f]))) callable.push('service_role CANNOT ' + f);
  }
  ok('the four functions that write what Meta sent are the service role\'s alone', callable.length === 0, callable.join('; '));
  ok('and the inner ingest is nobody\'s to call directly',
    !(await one(`select has_function_privilege('authenticated','app.inbox_ingest_into(uuid,text,text,text,text,text,text,jsonb,timestamptz)','execute')`)));
}

/* =====================================================================
   2. A MESSAGE ARRIVES
   ===================================================================== */
section('2. A message arrives, once');
let CONV_A;
{
  const r1 = await ingest('whatsapp', 'PHONE_A', '2348011111111', 'Adaeze', 'wamid.1', 'Is the green agbada available?');
  ok('a WhatsApp message to A\'s number is filed', r1.error === null && r1.rows[0].id, r1.error);
  CONV_A = await one(`select id from public.inbox_conversations where business_id=$1 and contact_key='2348011111111'`, [A]);
  ok('it opened a conversation in studio A', !!CONV_A);
  const c = (await q(`select * from public.inbox_conversations where id=$1`, [CONV_A]))[0];
  ok('with the customer\'s name, number, a preview and one unread',
    c.contact_name === 'Adaeze' && c.contact_phone === '+2348011111111'
    && c.last_preview === 'Is the green agbada available?' && c.unread === 1 && c.status === 'open');
  ok('and the 24-hour clock started', c.last_inbound_at !== null && c.last_outbound_at === null);

  const again = await ingest('whatsapp', 'PHONE_A', '2348011111111', 'Adaeze', 'wamid.1', 'Is the green agbada available?');
  ok('Meta retrying the same message returns the same row', again.rows[0]?.id === r1.rows[0].id);
  ok('and does not file it twice', await one(`select count(*)::int from public.inbox_messages where conversation_id=$1`, [CONV_A]) === 1);
  ok('or count it twice', await one(`select unread from public.inbox_conversations where id=$1`, [CONV_A]) === 1);

  await ingest('whatsapp', 'PHONE_A', '2348011111111', 'Somebody Else', 'wamid.2', 'Size 14 please');
  const c2 = (await q(`select unread, contact_name, last_preview from public.inbox_conversations where id=$1`, [CONV_A]))[0];
  ok('a second message joins the same conversation and counts', c2.unread === 2 && c2.last_preview === 'Size 14 please');
  ok('a name the studio already has is not overwritten by the next message', c2.contact_name === 'Adaeze');

  const nowhere = await ingest('whatsapp', 'PHONE_NOBODY', '2348099999999', 'X', 'wamid.x', 'hello');
  ok('a message to a number nobody connected is ignored, not raised', nowhere.error === null && nowhere.rows[0].id === null);
  const off = await ingest('whatsapp', 'PHONE_C', '2348099999999', 'X', 'wamid.c', 'hello');
  ok('a message to a studio without the inbox is ignored', off.error === null && off.rows[0].id === null);
  ok('and neither wrote anything anywhere',
    await one(`select count(*)::int from public.inbox_conversations where contact_key='2348099999999'`) === 0);

  const future = await ingest('whatsapp', 'PHONE_A', '2348022222222', 'Tunde', 'wamid.f', 'from the future', '2099-01-01T00:00:00Z');
  const fut = await one(`select created_at > now() + interval '1 minute' from public.inbox_messages where external_id='wamid.f'`);
  ok('a timestamp in the future is held to now, so it cannot pin itself to the top', future.error === null && fut === false);

  await ingest('whatsapp', 'PHONE_B', '2348011111111', 'Adaeze', 'wamid.b1', 'Hello Studio B');
  ok('the same customer writing to another studio is that studio\'s conversation, not A\'s',
    await one(`select count(*)::int from public.inbox_conversations where contact_key='2348011111111'`) === 2);

  const forged = await asUser(U.aOwner, `select public.inbox_ingest('whatsapp','PHONE_A','1','x','forged','x',null,null,now())`);
  ok('a signed-in owner cannot inject a "customer" message from the browser', forged.error !== null);
  const anonForged = await asAnon(`select public.inbox_ingest('whatsapp','PHONE_A','1','x','forged','x',null,null,now())`);
  ok('nor can the public key', anonForged.error !== null);
}

/* =====================================================================
   3. WHO CAN READ IT
   ===================================================================== */
section('3. Who can read it');
{
  const see = async (u) => (await asUser(u, `select id from public.inbox_conversations where business_id=$1`, [A])).rows.length;
  const seeMsgs = async (u) => (await asUser(u, `select id from public.inbox_messages where business_id=$1`, [A])).rows.length;
  ok('A\'s owner sees A\'s conversations', await see(U.aOwner) === 2);
  ok('the person A\'s owner gave `inbox` sees them, and the messages', await see(U.aCare) === 2 && await seeMsgs(U.aCare) === 3);
  ok('A\'s manager, without `inbox`, sees none', await see(U.aManager) === 0 && await seeMsgs(U.aManager) === 0);
  ok('A\'s staff sees none', await see(U.aStaff) === 0);
  ok('B\'s owner sees none of A\'s', await see(U.bOwner) === 0 && await seeMsgs(U.bOwner) === 0);
  const named = await asUser(U.bOwner, `select id from public.inbox_conversations where id=$1`, [CONV_A]);
  ok('even naming A\'s conversation by id: zero rows, not an error', named.error === null && named.rows.length === 0);
  const anon = await asAnon(`select id from public.inbox_conversations`);
  ok('the public key reads nothing', anon.rows.length === 0);
  const key = await asUser(U.aManager, `select website_key from public.inbox_settings where business_id=$1`, [A]);
  ok('A\'s manager cannot read the studio\'s channels or settings either', key.rows.length === 0);
  const chans = await asUser(U.aCare, `select kind from public.inbox_channels where business_id=$1`, [A]);
  ok('the inbox person sees the studio\'s channels', chans.rows.length === 2);
  const cOwn = await asUser(U.cOwner, `select id from public.inbox_channels`);
  ok('a studio without the inbox sees no channel, not even its own', cOwn.rows.length === 0);

  // Refused, then allowed, then refused again.
  const mgrRole = await one(`select id from public.business_roles where business_id=$1 and key='manager'`, [A]);
  await db.query(`insert into public.business_role_permissions (role_id, permission_key) values ($1,'inbox')`, [mgrRole]);
  ok('once the owner ticks Inbox on the Manager role, the manager sees them', await see(U.aManager) === 2);
  await db.query(`delete from public.business_role_permissions where role_id=$1 and permission_key='inbox'`, [mgrRole]);
  ok('and untick it, and they are gone again', await see(U.aManager) === 0);

  await db.query(`update public.inbox_settings set enabled=false where business_id=$1`, [A]);
  ok('turning the inbox off for a studio hides it from the owner too', await see(U.aOwner) === 0);
  await db.query(`update public.inbox_settings set enabled=true where business_id=$1`, [A]);
  ok('and on again brings it back', await see(U.aOwner) === 2);
}

/* =====================================================================
   4. WHAT THE BROWSER MAY CHANGE
   ===================================================================== */
section('4. What a member may change, and nothing more');
{
  const upd = (u, set, p = []) => asUser(u, `update public.inbox_conversations set ${set} where id=$1 returning id`, [CONV_A, ...p]);

  const claim = await upd(U.aCare, 'assigned_to=$2', [U.aCare]);
  ok('the inbox person can claim a conversation', claim.error === null && claim.rows.length === 1, claim.error);
  const hand = await upd(U.aCare, 'assigned_to=$2', [U.aOwner]);
  ok('and hand it to a colleague', hand.error === null && hand.rows.length === 1, hand.error);
  const outsider = await upd(U.aCare, 'assigned_to=$2', [U.bOwner]);
  ok('but not to somebody from another studio', outsider.error !== null && /not on this studio/.test(outsider.error), outsider.error);
  ok('which left it with the colleague', await one(`select assigned_to from public.inbox_conversations where id=$1`, [CONV_A]) === U.aOwner);

  ok('they can mark it done', (await upd(U.aCare, "status='done'")).rows.length === 1);
  ok('link it to a client', (await upd(U.aCare, "customer_key='adaeze-okafor'")).rows.length === 1);
  ok('and clear the unread count', (await upd(U.aCare, 'unread=0')).rows.length === 1);
  const raise = await upd(U.aCare, 'unread=50');
  ok('but not raise it', raise.error !== null);

  for (const [col, val] of [['last_inbound_at', "now() + interval '1 day'"], ['contact_key', "'2340000'"],
                            ['business_id', `'${B}'`], ['channel_id', 'channel_id'], ['last_preview', "'edited'"]]) {
    const r = await upd(U.aCare, `${col}=${val}`);
    ok(`they cannot rewrite ${col}`, r.error !== null && /permission denied/.test(r.error), r.error || 'it was accepted');
  }
  const ins = await asUser(U.aCare, `insert into public.inbox_messages (business_id, conversation_id, direction, body)
    values ($1,$2,'in','a customer said this, honestly') returning id`, [A, CONV_A]);
  ok('they cannot put words in a customer\'s mouth', ins.error !== null);
  const del = await asUser(U.aOwner, `delete from public.inbox_messages where conversation_id=$1 returning id`, [CONV_A]);
  ok('not even the owner can quietly delete a customer\'s messages', del.error !== null || del.rows.length === 0);
  const delC = await asUser(U.aOwner, `delete from public.inbox_conversations where id=$1 returning id`, [CONV_A]);
  ok('or the conversation', delC.error !== null || delC.rows.length === 0);
  ok('which are all still there', await one(`select count(*)::int from public.inbox_messages where conversation_id=$1`, [CONV_A]) === 2);

  const mgr = await upd(U.aManager, "status='open'");
  ok('a teammate without `inbox` changes nothing', mgr.rows.length === 0);
  const bo = await upd(U.bOwner, "status='open'");
  ok('another studio\'s owner changes nothing', bo.rows.length === 0);
  ok('and it is still done', await one(`select status from public.inbox_conversations where id=$1`, [CONV_A]) === 'done');
}

/* =====================================================================
   5. "I REPLIED ON THE PHONE"
   ===================================================================== */
section('5. Logging a reply made elsewhere');
{
  await ingest('whatsapp', 'PHONE_A', '2348011111111', null, 'wamid.3', 'Hello?? Anyone there');
  const before = (await q(`select status, unread from public.inbox_conversations where id=$1`, [CONV_A]))[0];
  ok('a new message reopens a finished conversation', before.status === 'open' && before.unread === 1);

  const r = await asUser(U.aCare, `select public.inbox_log_reply($1, 'Called her, sending pictures') as id`, [CONV_A]);
  ok('the inbox person can log that they replied', r.error === null && r.rows[0].id, r.error);
  const m = (await q(`select direction, status, sent_by, body from public.inbox_messages where id=$1`, [r.rows[0]?.id]))[0];
  ok('it is in the thread, as theirs', m?.direction === 'out' && m.status === 'logged' && m.sent_by === U.aCare && m.body === 'Called her, sending pictures');
  const c = (await q(`select unread, last_outbound_at > last_inbound_at as answered from public.inbox_conversations where id=$1`, [CONV_A]))[0];
  ok('and the conversation is no longer waiting', c.unread === 0 && c.answered === true);

  const mgr = await asUser(U.aManager, `select public.inbox_log_reply($1, 'x')`, [CONV_A]);
  const bo = await asUser(U.bOwner, `select public.inbox_log_reply($1, 'x')`, [CONV_A]);
  const none = await asUser(U.bOwner, `select public.inbox_log_reply(gen_random_uuid(), 'x')`);
  ok('a teammate without `inbox` cannot', mgr.error !== null);
  ok('another studio cannot, and is told exactly what a made-up id is told',
    bo.error !== null && bo.error === none.error, bo.error + ' / ' + none.error);
  ok('the public key cannot', (await asAnon(`select public.inbox_log_reply($1, 'x')`, [CONV_A])).error !== null);
}

/* =====================================================================
   6. SENT FROM THE INBOX, FROM THE PHONE, AND WHAT META SAYS HAPPENED
   ===================================================================== */
section('6. Outbound, echoes and receipts');
{
  const conv = await one(`select id from public.inbox_conversations where contact_key='2348022222222'`);
  const out = await asService(`select public.inbox_record_outbound($1,$2,'Yes, size 14 is in stock','wamid.OUT1','sent',null) as id`, [conv, U.aCare]);
  ok('a reply sent through Meta is recorded', out.error === null && out.rows[0].id, out.error);
  const c = (await q(`select assigned_to, unread, last_outbound_at is not null o from public.inbox_conversations where id=$1`, [conv]))[0];
  ok('the person who answered an unclaimed conversation now has it', c.assigned_to === U.aCare && c.unread === 0 && c.o);

  const echoOwn = await asService(`select public.inbox_ingest_echo('whatsapp','PHONE_A','2348022222222','wamid.OUT1','Yes, size 14 is in stock',now()) as id`);
  ok('Meta echoing our own send back adds nothing',
    echoOwn.error === null && echoOwn.rows[0].id === null
    && await one(`select count(*)::int from public.inbox_messages where external_id='wamid.OUT1'`) === 1);
  const echo = await asService(`select public.inbox_ingest_echo('whatsapp','PHONE_A','2348022222222','wamid.PHONE1','Sent from my phone',now()) as id`);
  ok('a reply typed on the phone joins the thread', echo.error === null && echo.rows[0].id
    && await one(`select direction from public.inbox_messages where external_id='wamid.PHONE1'`) === 'out');
  const echoC = await asService(`select public.inbox_ingest_echo('whatsapp','PHONE_C','234','wamid.c2','x',now()) as id`);
  ok('an echo for a studio without the inbox lands nowhere', echoC.rows[0]?.id === null);

  const st = async (s) => { await asService(`select public.inbox_message_status('wamid.OUT1',$1,null)`, [s]); return one(`select status from public.inbox_messages where external_id='wamid.OUT1'`); };
  ok('delivered moves it forward', await st('delivered') === 'delivered');
  ok('a late "sent" does not move it back', await st('sent') === 'delivered');
  ok('read moves it forward again', await st('read') === 'read');
  await asService(`select public.inbox_message_status('wamid.1','read',null)`);
  ok('a receipt can never touch a customer\'s own message',
    await one(`select status from public.inbox_messages where external_id='wamid.1'`) === 'received');

  const failed = await asService(`select public.inbox_record_outbound($1,$2,'won''t go','',  'failed','More than 24 hours') as id`, [conv, U.aCare]);
  ok('a failed send is kept, with why', failed.error === null
    && await one(`select error from public.inbox_messages where id=$1`, [failed.rows[0].id]) === 'More than 24 hours');
}

/* =====================================================================
   7. THE WEBSITE FORM
   ===================================================================== */
section('7. The website form');
{
  const post = (key, name, email, phone, msg, trap = null) => asAnon(
    `select public.inbox_website_enquiry($1,$2,$3,$4,$5,$6) as r`, [key, name, email, phone, msg, trap]);
  const KA = 'key-for-studio-a-000000000000000000';

  const r = await post(KA, 'Ngozi', 'Ngozi@Example.com', '', 'I want a consultation for my wedding');
  ok('an anonymous visitor to A\'s website can send an enquiry', r.error === null && r.rows[0].r.ok === true, JSON.stringify(r));
  const conv = (await q(`select c.*, ch.kind from public.inbox_conversations c join public.inbox_channels ch on ch.id = c.channel_id
    where c.contact_key = 'ngozi@example.com'`))[0];
  ok('it lands in A, on a website channel made for it', conv?.business_id === A && conv.kind === 'website');
  ok('with their name and email, lower-cased so the next one joins it', conv.contact_name === 'Ngozi' && conv.contact_email === 'ngozi@example.com');
  ok('and A\'s inbox person can read it',
    (await asUser(U.aCare, `select id from public.inbox_conversations where id=$1`, [conv.id])).rows.length === 1);
  ok('and B\'s owner cannot',
    (await asUser(U.bOwner, `select id from public.inbox_conversations where id=$1`, [conv.id])).rows.length === 0);
  await post(KA, 'Ngozi', 'ngozi@example.com', '', 'Also, do you do aso-ebi?');
  ok('her second enquiry joins the first conversation',
    await one(`select count(*)::int from public.inbox_conversations where contact_key='ngozi@example.com'`) === 1
    && await one(`select count(*)::int from public.inbox_channels where business_id=$1 and kind='website'`, [A]) === 1);

  const wrong = await post('not-a-key', 'X', 'x@example.com', '', 'hi');
  ok('a wrong key is refused', wrong.rows[0]?.r.ok === false);
  const noContact = await post(KA, 'X', '', '', 'hi');
  ok('an enquiry with no way to reply is refused', noContact.rows[0]?.r.ok === false && /email or phone/.test(noContact.rows[0].r.error));
  ok('a bad email is refused', (await post(KA, 'X', 'not-an-email', '', 'hi')).rows[0].r.ok === false);
  ok('a bad phone is refused', (await post(KA, 'X', '', '12', 'hi')).rows[0].r.ok === false);
  ok('an empty message is refused', (await post(KA, 'X', 'x@example.com', '', '   ')).rows[0].r.ok === false);
  ok('a novel is refused', (await post(KA, 'X', 'x@example.com', '', 'x'.repeat(4001))).rows[0].r.ok === false);

  const before = await one(`select count(*)::int from public.inbox_messages`);
  const bot = await post(KA, 'Bot', 'bot@example.com', '', 'buy now', 'http://spam');
  ok('a bot that fills the hidden field is told it worked', bot.rows[0]?.r.ok === true);
  ok('and nothing was written', await one(`select count(*)::int from public.inbox_messages`) === before);

  const phone = await post(KA, 'Tolu', '', '+234 801 333 4444', 'Please call me');
  ok('a phone number on its own will do',
    phone.rows[0].r.ok === true && await one(`select contact_phone from public.inbox_conversations where contact_key='+2348013334444'`) === '+2348013334444');

  let refusedAt = null;
  for (let i = 1; i <= 7; i++) {
    const f = await post(KA, 'Flood', 'flood@example.com', '', 'message ' + i);
    if (f.rows[0].r.ok === false && refusedAt === null) refusedAt = i;
  }
  ok('one sender is stopped after five in an hour', refusedAt === 6, 'refused at ' + refusedAt);
  ok('which does not stop anybody else', (await post(KA, 'Fine', 'fine@example.com', '', 'hello')).rows[0].r.ok === true);

  const KB = 'key-for-studio-b-000000000000000000';
  await post(KB, 'Bee', 'bee@example.com', '', 'for B');
  ok('B\'s key files into B and never A',
    await one(`select business_id from public.inbox_conversations where contact_key='bee@example.com'`) === B);

  const noInbox = await asAnon(`select public.inbox_website_enquiry(null,'X','x@example.com','','hi') as r`);
  ok('no key at all is refused the same way', noInbox.rows[0]?.r.ok === false);
  const settings = await asAnon(`select website_key from public.inbox_settings`);
  ok('and no visitor can list studios\' keys', settings.rows.length === 0);
}

/* =====================================================================
   8. A STUDIO THAT CLOSES TAKES ITS CONVERSATIONS WITH IT
   ===================================================================== */
section('8. Removing a studio');
{
  await db.query(`delete from public.businesses where id=$1`, [B]);
  ok('B\'s conversations, messages, channels and settings go with it',
    await one(`select count(*)::int from public.inbox_conversations where business_id=$1`, [B]) === 0
    && await one(`select count(*)::int from public.inbox_messages where business_id=$1`, [B]) === 0
    && await one(`select count(*)::int from public.inbox_channels where business_id=$1`, [B]) === 0
    && await one(`select count(*)::int from public.inbox_settings where business_id=$1`, [B]) === 0);
  ok('and A\'s are untouched', await one(`select count(*)::int from public.inbox_conversations where business_id=$1`, [A]) >= 4);
}

console.log('\n' + '='.repeat(66));
if (failures.length) {
  console.log(`${pass} passed, ${failures.length} FAILED`);
  for (const f of failures) console.log('  - ' + f);
  process.exit(1);
}
console.log(`${pass} passed, 0 failed`);
console.log('A customer\'s conversation reaches its studio, the people the owner chose there,');
console.log('and nobody else; and nobody can put words in a customer\'s mouth.');
