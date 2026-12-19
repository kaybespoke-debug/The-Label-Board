-- =====================================================================
-- One inbox for every channel.
--
-- Kayode, 19 December 2026: a new, high-paying customer said the service
-- was good and the only problem was how long it took to get a reply. Most
-- customers have the same experience. Every message waits for one person,
-- on one phone, in the UK. The fix is a person whose job is replying, and
-- a place where every message reaches that person without needing the
-- owner's phone: WhatsApp, Instagram, Facebook and the studio's website.
--
-- This migration is the database half. It does not talk to Meta; the Edge
-- Functions do (inbox-webhook, inbox-send), and they write here only
-- through the service-role functions at the end of this file.
--
-- WHO SEES IT. A new permission, `inbox`, enforced by the database. The
-- owner has it, as the owner has everything. Nobody else does until the
-- owner ticks it on a role. That is deliberate: conversations hold phone
-- numbers and whatever customers chose to write, and no existing role
-- should wake up one morning able to read them.
--
-- WHICH STUDIOS. Only those with a row in inbox_settings. This is built
-- for LAYI first, and rolled out to other studios only once it has proved
-- itself there, so the row for LAYI is the only one this file writes.
-- Every policy asks both questions, so an owner of any other studio sees
-- nothing at all and cannot write anything either.
--
-- WHAT THE BROWSER CAN WRITE. Almost nothing, and that is the point.
-- Messages arrive from Meta's servers and leave through Meta's servers, so
-- the only writer of a message is a function holding a token the browser
-- never sees. The browser may claim a conversation, mark it done, link it
-- to a client, clear its unread count, and record that somebody replied
-- by another route (inbox_log_reply). Column grants hold it to exactly
-- those columns; a policy alone could not.
--
-- THE WEBSITE is the one channel with no Meta in it. A form on any site
-- posts to inbox_website_enquiry with the studio's public key. That is an
-- anonymous write to a tenant's table, which is exactly what every other
-- table in this schema refuses, so it goes through one function that
-- checks the key, caps every field, and stops a flood.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. The permission
-- ---------------------------------------------------------------------
insert into public.permission_catalogue (key, label, grp, sort, tier_min, enforceable) values
  ('inbox', 'Inbox (customer messages)', 'Pages', 32, null, 'database')
on conflict (key) do update set label = excluded.label, grp = excluded.grp,
  sort = excluded.sort, enforceable = excluded.enforceable;

-- ---------------------------------------------------------------------
-- 2. Which studios have the inbox
-- ---------------------------------------------------------------------
create table if not exists public.inbox_settings (
  business_id uuid primary key references public.businesses(id) on delete cascade,
  enabled     boolean not null default true,
  -- Public by design: it is pasted into the studio's own website, where
  -- anybody can read it. It identifies a studio; it authorises nothing
  -- but posting an enquiry, which anybody with the website can do anyway.
  website_key text not null unique
              default replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''),
  created_at  timestamptz not null default now()
);

create or replace function app.inbox_on(p_business uuid)
returns boolean language sql stable security definer
set search_path = public, pg_temp as $$
  select exists (select 1 from public.inbox_settings s
                 where s.business_id = p_business and s.enabled);
$$;

-- Both questions, every time: is the inbox on for this studio, and may this
-- member use it. One function, so no policy can ask only one of them.
create or replace function app.inbox_can(p_business uuid)
returns boolean language sql stable security definer
set search_path = public, pg_temp as $$
  select app.inbox_on(p_business) and app.can(p_business, 'inbox');
$$;

-- ---------------------------------------------------------------------
-- 3. Channels: one row per connected WhatsApp number, Facebook Page,
--    Instagram account, and one for the website
-- ---------------------------------------------------------------------
create table if not exists public.inbox_channels (
  id          uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  kind        text not null check (kind in ('whatsapp','instagram','facebook','website')),
  -- Meta's id for the thing that receives the message: the WhatsApp
  -- phone_number_id, the Page id, the Instagram account id. It is how a
  -- webhook finds its studio, so it is unique across the whole platform:
  -- two studios claiming one number would hand one studio's customers to
  -- the other. Null for the website, which has no outside id.
  external_id text,
  label       text,
  status      text not null default 'active' check (status in ('active','paused')),
  created_at  timestamptz not null default now(),
  constraint inbox_channels_id_business_key unique (id, business_id),
  constraint inbox_channels_external_key unique (kind, external_id),
  constraint inbox_channels_external_needed
    check ((kind = 'website') = (external_id is null))
);
create unique index if not exists inbox_channels_one_website
  on public.inbox_channels (business_id) where kind = 'website';

-- ---------------------------------------------------------------------
-- 4. Conversations: one per customer per channel
-- ---------------------------------------------------------------------
create table if not exists public.inbox_conversations (
  id              uuid primary key default gen_random_uuid(),
  business_id     uuid not null,
  channel_id      uuid not null,
  -- Who the customer is on that channel: a WhatsApp number, a Messenger or
  -- Instagram scoped id, or for the website their email or phone.
  contact_key     text not null,
  contact_name    text,
  contact_phone   text,
  contact_email   text,
  -- The client this conversation belongs to in the app, by the app's own
  -- client key. Text, because that is what the app keys clients by.
  customer_key    text,
  status          text not null default 'open' check (status in ('open','done')),
  assigned_to     uuid,
  last_message_at timestamptz not null default now(),
  -- The two that make waiting visible. A conversation is waiting for us
  -- when the customer spoke last. last_inbound_at is also Meta's clock:
  -- a free-form reply is only allowed within 24 hours of it.
  last_inbound_at  timestamptz,
  last_outbound_at timestamptz,
  last_preview    text,
  unread          integer not null default 0 check (unread >= 0),
  created_at      timestamptz not null default now(),
  constraint inbox_conversations_id_business_key unique (id, business_id),
  constraint inbox_conversations_contact_key unique (channel_id, contact_key),
  -- A conversation can only belong to the studio its channel belongs to.
  constraint inbox_conversations_channel_in_business
    foreign key (channel_id, business_id)
    references public.inbox_channels(id, business_id) on delete cascade
);
create index if not exists inbox_conversations_business_recent
  on public.inbox_conversations (business_id, last_message_at desc);

-- ---------------------------------------------------------------------
-- 5. Messages
-- ---------------------------------------------------------------------
create table if not exists public.inbox_messages (
  id              uuid primary key default gen_random_uuid(),
  business_id     uuid not null,
  conversation_id uuid not null,
  direction       text not null check (direction in ('in','out')),
  body            text,
  media           jsonb,
  -- Meta's message id. Meta retries a webhook it thinks failed, so the same
  -- message can arrive twice; this is what makes the second one a no-op.
  external_id     text,
  sent_by         uuid,
  -- 'logged' is a reply somebody made outside the inbox, on the phone or by
  -- email, and recorded here so the conversation stops showing as waiting.
  status          text not null default 'received'
                  check (status in ('received','sending','sent','delivered','read','failed','logged')),
  error           text,
  created_at      timestamptz not null default now(),
  constraint inbox_messages_once unique (conversation_id, external_id),
  constraint inbox_messages_conversation_in_business
    foreign key (conversation_id, business_id)
    references public.inbox_conversations(id, business_id) on delete cascade
);
create index if not exists inbox_messages_thread
  on public.inbox_messages (conversation_id, created_at);
create index if not exists inbox_messages_external
  on public.inbox_messages (external_id) where external_id is not null;

-- ---------------------------------------------------------------------
-- 6. Row level security
-- ---------------------------------------------------------------------
alter table public.inbox_settings      enable row level security;
alter table public.inbox_settings      force  row level security;
alter table public.inbox_channels      enable row level security;
alter table public.inbox_channels      force  row level security;
alter table public.inbox_conversations enable row level security;
alter table public.inbox_conversations force  row level security;
alter table public.inbox_messages      enable row level security;
alter table public.inbox_messages      force  row level security;

revoke all on public.inbox_settings, public.inbox_channels,
              public.inbox_conversations, public.inbox_messages from anon, authenticated;

grant select on public.inbox_settings, public.inbox_channels,
                public.inbox_conversations, public.inbox_messages to authenticated;
-- The only columns a member may change. Everything else on a conversation
-- is a fact about what Meta delivered, and only the ingest function writes it.
grant update (status, assigned_to, customer_key, unread, contact_name)
  on public.inbox_conversations to authenticated;

drop policy if exists inbox_settings_select on public.inbox_settings;
create policy inbox_settings_select on public.inbox_settings
  for select to authenticated using (app.inbox_can(business_id));

drop policy if exists inbox_channels_select on public.inbox_channels;
create policy inbox_channels_select on public.inbox_channels
  for select to authenticated using (app.inbox_can(business_id));

drop policy if exists inbox_conversations_select on public.inbox_conversations;
create policy inbox_conversations_select on public.inbox_conversations
  for select to authenticated using (app.inbox_can(business_id));

drop policy if exists inbox_conversations_update on public.inbox_conversations;
create policy inbox_conversations_update on public.inbox_conversations
  for update to authenticated using (app.inbox_can(business_id))
  with check (app.inbox_can(business_id));

drop policy if exists inbox_messages_select on public.inbox_messages;
create policy inbox_messages_select on public.inbox_messages
  for select to authenticated using (app.inbox_can(business_id));

-- Insert and delete have no policy for the browser on any of the four, and
-- no grant either. A conversation that is finished is marked done, not
-- deleted: deleting a customer's messages is not a thing a staff member
-- should be able to do quietly.

-- A conversation can only be handed to somebody who works at that studio.
-- Without this, assigned_to would accept any user id on the platform.
create or replace function app.inbox_guard_assignee()
returns trigger language plpgsql security definer
set search_path = public, pg_temp as $$
begin
  if new.assigned_to is not null
     and new.assigned_to is distinct from old.assigned_to
     and not exists (select 1 from public.memberships m
                     where m.user_id = new.assigned_to
                       and m.business_id = new.business_id
                       and m.status = 'active') then
    raise exception 'That person is not on this studio''s team.'
      using errcode = '42501';
  end if;
  -- Only the ingest path counts a message in, and it says so for the length
  -- of its own transaction. A member can clear the count, never raise it.
  if new.unread > old.unread
     and coalesce(current_setting('app.inbox_ingest', true), '') <> 'on' then
    raise exception 'Unread counts only go down from the app.' using errcode = '42501';
  end if;
  return new;
end $$;

drop trigger if exists inbox_guard_assignee on public.inbox_conversations;
create trigger inbox_guard_assignee before update on public.inbox_conversations
  for each row execute function app.inbox_guard_assignee();

-- ---------------------------------------------------------------------
-- 7. The one write the browser makes to messages: "I replied elsewhere"
-- ---------------------------------------------------------------------
-- A website enquiry cannot be answered on the website, and a WhatsApp may
-- be answered from the phone. Either way the conversation should stop
-- showing as waiting, and the thread should say who dealt with it.
create or replace function public.inbox_log_reply(p_conversation uuid, p_note text)
returns uuid language plpgsql security definer
set search_path = public, pg_temp as $$
declare c public.inbox_conversations; v_id uuid;
begin
  select * into c from public.inbox_conversations where id = p_conversation;
  -- Not found and not allowed read the same, so the answer does not confirm
  -- that somebody else's conversation exists.
  if c.id is null or not app.inbox_can(c.business_id) then
    raise exception 'No such conversation.' using errcode = '42501';
  end if;
  insert into public.inbox_messages (business_id, conversation_id, direction, body, sent_by, status)
  values (c.business_id, c.id, 'out',
          left(coalesce(nullif(btrim(p_note), ''), 'Replied outside the inbox'), 2000),
          auth.uid(), 'logged')
  returning id into v_id;
  update public.inbox_conversations
     set last_outbound_at = now(), last_message_at = now(), unread = 0,
         assigned_to = coalesce(assigned_to, auth.uid())
   where id = c.id;
  return v_id;
end $$;
revoke all on function public.inbox_log_reply(uuid, text) from public, anon;
grant execute on function public.inbox_log_reply(uuid, text) to authenticated;

-- ---------------------------------------------------------------------
-- 8. Inbound: the only way a message arrives
-- ---------------------------------------------------------------------
-- Called by inbox-webhook under the service role, after it has checked
-- Meta's signature, and by inbox_website_enquiry below. Returns the
-- message id, the existing one for a repeat, or null for a channel nobody
-- has connected (which is ignored rather than raised, so Meta does not
-- retry a message that will never have anywhere to go).
create or replace function app.inbox_ingest_into(
  p_channel uuid, p_contact_key text, p_contact_name text,
  p_contact_phone text, p_contact_email text,
  p_external_id text, p_body text, p_media jsonb, p_at timestamptz)
returns uuid language plpgsql security definer
set search_path = public, pg_temp as $$
declare ch public.inbox_channels; v_conv uuid; v_msg uuid; v_at timestamptz;
begin
  select * into ch from public.inbox_channels where id = p_channel;
  if ch.id is null or ch.status <> 'active' or not app.inbox_on(ch.business_id) then
    return null;
  end if;
  if coalesce(btrim(p_contact_key), '') = '' then
    raise exception 'A message needs somebody to have sent it.';
  end if;
  v_at := least(coalesce(p_at, now()), now());
  perform set_config('app.inbox_ingest', 'on', true);

  insert into public.inbox_conversations
    (business_id, channel_id, contact_key, contact_name, contact_phone, contact_email,
     last_message_at)
  values (ch.business_id, ch.id, left(p_contact_key, 200), left(p_contact_name, 200),
          left(p_contact_phone, 40), left(p_contact_email, 200), v_at)
  on conflict (channel_id, contact_key) do update
    set contact_name  = coalesce(public.inbox_conversations.contact_name,  excluded.contact_name),
        contact_phone = coalesce(excluded.contact_phone, public.inbox_conversations.contact_phone),
        contact_email = coalesce(excluded.contact_email, public.inbox_conversations.contact_email)
  returning id into v_conv;

  insert into public.inbox_messages
    (business_id, conversation_id, direction, body, media, external_id, status, created_at)
  values (ch.business_id, v_conv, 'in', left(p_body, 8000), p_media,
          nullif(p_external_id, ''), 'received', v_at)
  on conflict (conversation_id, external_id) do nothing
  returning id into v_msg;

  if v_msg is null then
    -- Meta sent it again. Same message, nothing to count twice.
    select id into v_msg from public.inbox_messages
     where conversation_id = v_conv and external_id = p_external_id;
    return v_msg;
  end if;

  update public.inbox_conversations
     set last_message_at = greatest(last_message_at, v_at),
         last_inbound_at = greatest(coalesce(last_inbound_at, v_at), v_at),
         last_preview    = left(coalesce(nullif(btrim(p_body), ''), '[attachment]'), 140),
         unread          = unread + 1,
         status          = 'open'
   where id = v_conv;
  perform set_config('app.inbox_ingest', '', true);
  return v_msg;
end $$;
revoke all on function app.inbox_ingest_into(uuid, text, text, text, text, text, text, jsonb, timestamptz)
  from public, anon, authenticated;

-- The service-role door to the above, addressed the way Meta addresses
-- things: by kind and the receiving id.
create or replace function public.inbox_ingest(
  p_kind text, p_channel_external_id text, p_contact_key text, p_contact_name text,
  p_contact_phone text, p_external_id text, p_body text, p_media jsonb, p_at timestamptz)
returns uuid language plpgsql security definer
set search_path = public, pg_temp as $$
declare v_channel uuid;
begin
  select id into v_channel from public.inbox_channels
   where kind = p_kind and external_id = p_channel_external_id;
  if v_channel is null then return null; end if;
  return app.inbox_ingest_into(v_channel, p_contact_key, p_contact_name,
                               p_contact_phone, null, p_external_id, p_body, p_media, p_at);
end $$;
revoke all on function public.inbox_ingest(text, text, text, text, text, text, text, jsonb, timestamptz)
  from public, anon, authenticated;
grant execute on function public.inbox_ingest(text, text, text, text, text, text, text, jsonb, timestamptz)
  to service_role;

-- ---------------------------------------------------------------------
-- 9. Outbound: recorded by inbox-send after Meta has answered
-- ---------------------------------------------------------------------
create or replace function public.inbox_record_outbound(
  p_conversation uuid, p_sent_by uuid, p_body text, p_external_id text,
  p_status text, p_error text)
returns uuid language plpgsql security definer
set search_path = public, pg_temp as $$
declare c public.inbox_conversations; v_id uuid;
begin
  select * into c from public.inbox_conversations where id = p_conversation;
  if c.id is null then raise exception 'No such conversation.'; end if;
  insert into public.inbox_messages
    (business_id, conversation_id, direction, body, external_id, sent_by, status, error)
  values (c.business_id, c.id, 'out', left(p_body, 8000), nullif(p_external_id, ''),
          p_sent_by, p_status, left(p_error, 500))
  returning id into v_id;
  if p_status <> 'failed' then
    update public.inbox_conversations
       set last_outbound_at = now(), last_message_at = now(), unread = 0,
           assigned_to = coalesce(assigned_to, p_sent_by)
     where id = c.id;
  end if;
  return v_id;
end $$;
revoke all on function public.inbox_record_outbound(uuid, uuid, text, text, text, text)
  from public, anon, authenticated;
grant execute on function public.inbox_record_outbound(uuid, uuid, text, text, text, text)
  to service_role;

-- A reply the studio typed somewhere else: the WhatsApp Business app on
-- the phone, Meta Business Suite, the Instagram app. Meta tells us about
-- it (an "echo"), and it belongs in the thread, so the person on the
-- inbox sees that it was answered and the conversation stops waiting. Our
-- own sends come back as echoes too, with the id we already stored, and
-- the unique key makes those a no-op.
create or replace function public.inbox_ingest_echo(
  p_kind text, p_channel_external_id text, p_contact_key text,
  p_external_id text, p_body text, p_at timestamptz)
returns uuid language plpgsql security definer
set search_path = public, pg_temp as $$
declare ch public.inbox_channels; v_conv uuid; v_id uuid; v_at timestamptz;
begin
  select * into ch from public.inbox_channels
   where kind = p_kind and external_id = p_channel_external_id;
  if ch.id is null or ch.status <> 'active' or not app.inbox_on(ch.business_id)
     or coalesce(btrim(p_contact_key), '') = '' or coalesce(p_external_id, '') = '' then
    return null;
  end if;
  v_at := least(coalesce(p_at, now()), now());
  insert into public.inbox_conversations (business_id, channel_id, contact_key, last_message_at)
  values (ch.business_id, ch.id, left(p_contact_key, 200), v_at)
  on conflict (channel_id, contact_key) do update set contact_key = excluded.contact_key
  returning id into v_conv;
  insert into public.inbox_messages
    (business_id, conversation_id, direction, body, external_id, status, created_at)
  values (ch.business_id, v_conv, 'out', left(p_body, 8000), p_external_id, 'sent', v_at)
  on conflict (conversation_id, external_id) do nothing
  returning id into v_id;
  if v_id is not null then
    update public.inbox_conversations
       set last_outbound_at = greatest(coalesce(last_outbound_at, v_at), v_at),
           last_message_at  = greatest(last_message_at, v_at),
           unread = 0
     where id = v_conv;
  end if;
  return v_id;
end $$;
revoke all on function public.inbox_ingest_echo(text, text, text, text, text, timestamptz)
  from public, anon, authenticated;
grant execute on function public.inbox_ingest_echo(text, text, text, text, text, timestamptz)
  to service_role;

-- Delivery receipts. Only ever moves a message forward: Meta's statuses
-- can arrive out of order, and "delivered" must not overwrite "read".
create or replace function public.inbox_message_status(p_external_id text, p_status text, p_error text)
returns void language plpgsql security definer
set search_path = public, pg_temp as $$
begin
  update public.inbox_messages m
     set status = p_status, error = coalesce(left(p_error, 500), m.error)
   where m.external_id = p_external_id and m.direction = 'out'
     and (p_status = 'failed'
          or array_position(array['sending','sent','delivered','read'], p_status)
             > coalesce(array_position(array['sending','sent','delivered','read'], m.status), 0));
end $$;
revoke all on function public.inbox_message_status(text, text, text) from public, anon, authenticated;
grant execute on function public.inbox_message_status(text, text, text) to service_role;

-- ---------------------------------------------------------------------
-- 10. The website form
-- ---------------------------------------------------------------------
-- Anonymous on purpose: it is a contact form on a public website. What
-- keeps it from being a hole is that it can do exactly one thing, to
-- exactly the studio whose key it was given, within caps on every field
-- and on how often.
create or replace function public.inbox_website_enquiry(
  p_key text, p_name text, p_email text, p_phone text, p_message text,
  p_trap text default null)   -- honeypot, as submit_enquiry: filled in means a bot
returns jsonb language plpgsql security definer
set search_path = public, pg_temp as $$
declare
  s public.inbox_settings;
  v_channel uuid;
  v_email text := lower(nullif(btrim(coalesce(p_email, '')), ''));
  v_phone text := nullif(regexp_replace(coalesce(p_phone, ''), '[^0-9+]', '', 'g'), '');
  v_name  text := nullif(btrim(coalesce(p_name, '')), '');
  v_msg   text := nullif(btrim(coalesce(p_message, '')), '');
  v_contact text;
begin
  -- Answer as if it worked, so a bot learns nothing, and write nothing.
  if coalesce(btrim(p_trap), '') <> '' then
    return jsonb_build_object('ok', true);
  end if;
  select * into s from public.inbox_settings where website_key = p_key and enabled;
  -- A wrong key and a studio without the inbox answer identically.
  if s.business_id is null then
    return jsonb_build_object('ok', false, 'error', 'This form is not connected.');
  end if;
  if v_msg is null then
    return jsonb_build_object('ok', false, 'error', 'Please write a message.');
  end if;
  if v_email is null and v_phone is null then
    return jsonb_build_object('ok', false, 'error', 'Please leave an email or phone number so we can reply.');
  end if;
  if v_email is not null and v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    return jsonb_build_object('ok', false, 'error', 'That email address does not look right.');
  end if;
  if v_phone is not null and length(regexp_replace(v_phone, '\D', '', 'g')) not between 7 and 15 then
    return jsonb_build_object('ok', false, 'error', 'That phone number does not look right.');
  end if;
  if length(v_msg) > 4000 or length(coalesce(v_name, '')) > 120 or length(coalesce(v_email, '')) > 200 then
    return jsonb_build_object('ok', false, 'error', 'That message is too long.');
  end if;

  v_contact := coalesce(v_email, v_phone);

  insert into public.inbox_channels (business_id, kind, label)
  values (s.business_id, 'website', 'Website')
  on conflict (business_id) where kind = 'website' do nothing;
  select id into v_channel from public.inbox_channels
   where business_id = s.business_id and kind = 'website';

  -- Flood control. Per sender, so one person resubmitting cannot bury the
  -- inbox; per studio, so a script cannot either.
  if (select count(*) from public.inbox_messages m
        join public.inbox_conversations c on c.id = m.conversation_id
       where c.channel_id = v_channel and c.contact_key = v_contact
         and m.created_at > now() - interval '1 hour') >= 5
  or (select count(*) from public.inbox_messages m
        join public.inbox_conversations c on c.id = m.conversation_id
       where c.channel_id = v_channel and m.direction = 'in'
         and m.created_at > now() - interval '1 day') >= 300 then
    return jsonb_build_object('ok', false, 'error', 'We have your message already. We will be in touch soon.');
  end if;

  perform app.inbox_ingest_into(v_channel, v_contact, v_name, v_phone, v_email,
                                null, v_msg, null, now());
  return jsonb_build_object('ok', true);
end $$;
revoke all on function public.inbox_website_enquiry(text, text, text, text, text, text) from public;
grant execute on function public.inbox_website_enquiry(text, text, text, text, text, text) to anon, authenticated;

-- ---------------------------------------------------------------------
-- 11. Live updates
-- ---------------------------------------------------------------------
-- Supabase Realtime applies these same policies to what it sends, so a
-- member without `inbox` receives nothing. Absent on a bare Postgres, hence
-- the check.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime'
                   and schemaname = 'public' and tablename = 'inbox_conversations') then
      alter publication supabase_realtime add table public.inbox_conversations;
    end if;
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime'
                   and schemaname = 'public' and tablename = 'inbox_messages') then
      alter publication supabase_realtime add table public.inbox_messages;
    end if;
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 12. LAYI first
-- ---------------------------------------------------------------------
-- Matched on the slug, as 20260921140000 prepared it. A project without
-- LAYI (every test database) gets no row, and no studio has the inbox.
insert into public.inbox_settings (business_id)
select id from public.businesses where slug = 'layi'
on conflict (business_id) do nothing;
