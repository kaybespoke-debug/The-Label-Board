-- =====================================================================
-- The inbox reaches a closed phone, keeps the photos, can write after a
-- day, and says how fast we answer.
--
-- Kayode, 19 December 2026, after the first slice: build the four things
-- it was missing, then release it.
--
--   1. ALERTS WITH THE APP CLOSED. Web Push. A device that turned alerts
--      on leaves a subscription here, and the Edge Functions send to it
--      when a customer writes. Who receives is decided at the moment of
--      sending, from who holds `inbox` NOW, so taking the permission away
--      stops the alerts without anybody having to find the phone.
--
--   2. PHOTOS. Meta keeps a WhatsApp photo for a few weeks and will only
--      hand it over with the token. A customer's reference picture for a
--      dress is the brief, so it is fetched as it arrives and kept in our
--      own private bucket, inbox-media, readable by exactly the people who
--      can read the conversation.
--
--   3. AFTER 24 HOURS. WhatsApp allows a pre-approved template outside
--      the window, and Meta charges for each one. Spending money is a
--      different decision from answering a message, so it has its own
--      permission, inbox.templates, and only the owner holds it until the
--      owner gives it to somebody.
--
--   4. HOW FAST WE ANSWER. The reason this exists is that replies took
--      too long, so the inbox measures it: for every time a customer
--      starts waiting, how long until somebody answered, and who.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. The permission to spend money on a message
-- ---------------------------------------------------------------------
insert into public.permission_catalogue (key, label, grp, sort, tier_min, enforceable) values
  ('inbox.templates', 'Send paid WhatsApp templates', 'Pages', 33, null, 'database')
on conflict (key) do update set label = excluded.label, grp = excluded.grp,
  sort = excluded.sort, enforceable = excluded.enforceable;

-- The owner role is seeded with the whole catalogue when a studio is made.
-- A studio made BEFORE this key existed has an owner role without it. The
-- owner passes app.can() regardless; this is so the role editor's ticks
-- tell the truth.
insert into public.business_role_permissions (role_id, permission_key)
select r.id, k.key from public.business_roles r
cross join (values ('inbox'), ('inbox.templates')) k(key)
where r.key = 'owner'
on conflict do nothing;

-- Asked by inbox-send, as the caller, before it spends anything.
create or replace function public.inbox_can_template(p_business uuid)
returns boolean language sql stable security definer
set search_path = public, pg_temp as $$
  select app.inbox_can(p_business) and app.can(p_business, 'inbox.templates');
$$;
revoke all on function public.inbox_can_template(uuid) from public, anon;
grant execute on function public.inbox_can_template(uuid) to authenticated;

-- The WhatsApp Business Account id, which is where templates are listed.
-- Written with the channel, by us, like the rest of the channel row.
alter table public.inbox_channels add column if not exists meta_account_id text;

-- ---------------------------------------------------------------------
-- 2. Push subscriptions
-- ---------------------------------------------------------------------
create table if not exists public.inbox_push_subscriptions (
  id          uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  user_id     uuid not null,
  -- The push service's address for this browser on this device. Unique,
  -- because one device is one person at a time: whoever subscribed last.
  endpoint    text not null unique,
  p256dh      text not null,
  auth        text not null,
  user_agent  text,
  created_at  timestamptz not null default now(),
  last_ok_at  timestamptz
);
create index if not exists inbox_push_subscriptions_business
  on public.inbox_push_subscriptions (business_id);

alter table public.inbox_push_subscriptions enable row level security;
alter table public.inbox_push_subscriptions force  row level security;
revoke all on public.inbox_push_subscriptions from anon, authenticated;
grant select on public.inbox_push_subscriptions to authenticated;

-- You can see your own devices, and nobody else's.
drop policy if exists inbox_push_select on public.inbox_push_subscriptions;
create policy inbox_push_select on public.inbox_push_subscriptions
  for select to authenticated using (user_id = auth.uid());

-- WHY ONLY THESE HOSTS. The Edge Function POSTs to whatever endpoint is
-- stored here, with our server's network position. An endpoint is supplied
-- by a browser, so without this a member could aim our server at any
-- address they liked. These are the push services the browsers use.
create or replace function app.inbox_push_endpoint_ok(p_endpoint text)
returns boolean language sql immutable set search_path = pg_catalog as $$
  select coalesce(p_endpoint, '') ~ '^https://([a-z0-9-]+\.)*(fcm\.googleapis\.com|push\.services\.mozilla\.com|push\.apple\.com|notify\.windows\.com)/'
     and length(p_endpoint) <= 1000;
$$;

-- Subscribing. A function, not an insert grant, because the same device may
-- have been somebody else's subscription a moment ago (a shared shop
-- tablet), and the person now holding it is the one who should hear.
create or replace function public.inbox_push_subscribe(
  p_business uuid, p_endpoint text, p_p256dh text, p_auth text, p_user_agent text)
returns boolean language plpgsql security definer
set search_path = public, pg_temp as $$
begin
  if auth.uid() is null or not app.inbox_can(p_business) then
    raise exception 'Alerts are for people who can use this studio''s inbox.' using errcode = '42501';
  end if;
  if not app.inbox_push_endpoint_ok(p_endpoint) then
    raise exception 'That is not a push service this app sends to.' using errcode = '22023';
  end if;
  -- An uncompressed P-256 key is 65 bytes, 87 base64url characters; the
  -- auth secret is 16 bytes, 22. Anything else will never decrypt.
  if coalesce(p_p256dh, '') !~ '^[A-Za-z0-9_-]{86,88}=?$' or coalesce(p_auth, '') !~ '^[A-Za-z0-9_-]{21,24}=*$' then
    raise exception 'That subscription is malformed.' using errcode = '22023';
  end if;
  insert into public.inbox_push_subscriptions (business_id, user_id, endpoint, p256dh, auth, user_agent)
  values (p_business, auth.uid(), p_endpoint, p_p256dh, p_auth, left(p_user_agent, 300))
  on conflict (endpoint) do update
    set business_id = excluded.business_id, user_id = excluded.user_id,
        p256dh = excluded.p256dh, auth = excluded.auth,
        user_agent = excluded.user_agent, created_at = now();
  -- Ten devices a person is plenty; past that, the oldest goes.
  delete from public.inbox_push_subscriptions
   where id in (select id from public.inbox_push_subscriptions
                 where user_id = auth.uid()
                 order by created_at desc offset 10);
  return true;
end $$;
revoke all on function public.inbox_push_subscribe(uuid, text, text, text, text) from public, anon;
grant execute on function public.inbox_push_subscribe(uuid, text, text, text, text) to authenticated;

create or replace function public.inbox_push_unsubscribe(p_endpoint text)
returns void language sql security definer
set search_path = public, pg_temp as $$
  delete from public.inbox_push_subscriptions where endpoint = p_endpoint and user_id = auth.uid();
$$;
revoke all on function public.inbox_push_unsubscribe(text) from public, anon;
grant execute on function public.inbox_push_unsubscribe(text) to authenticated;

-- ---------------------------------------------------------------------
-- 3. Who to alert, claimed once
-- ---------------------------------------------------------------------
alter table public.inbox_messages add column if not exists notified_at timestamptz;
create index if not exists inbox_messages_to_notify
  on public.inbox_messages (created_at) where notified_at is null and direction = 'in';

-- Every inbound message not yet announced is claimed, atomically, so two
-- functions running at once cannot both announce it. Only the recent ones
-- are announced: a backlog found after an outage is a list to read, not
-- forty buzzes. One row per message per device of every person who holds
-- `inbox` at this moment.
create or replace function public.inbox_push_claim()
returns table (endpoint text, p256dh text, auth text, title text, body text,
               conversation_id uuid, message_id uuid)
language plpgsql security definer
set search_path = public, pg_temp as $$
begin
  return query
  with claimed as (
    update public.inbox_messages m set notified_at = now()
     where m.notified_at is null and m.direction = 'in'
    returning m.id, m.business_id, m.conversation_id, m.body, m.created_at
  ),
  fresh as (
    select c.* from claimed c where c.created_at > now() - interval '15 minutes'
  ),
  people as (
    select mb.business_id, mb.user_id
      from public.memberships mb
     where mb.status = 'active'
       and (mb.role = 'owner' or exists (
             select 1 from public.business_role_permissions p
              where p.role_id = mb.role_id and p.permission_key = 'inbox'))
  )
  select s.endpoint, s.p256dh, s.auth,
         left(case ch.kind when 'whatsapp' then 'WhatsApp' when 'instagram' then 'Instagram'
                           when 'facebook' then 'Facebook' else 'Website' end
              || ': ' || coalesce(cv.contact_name, cv.contact_phone, cv.contact_email, 'a customer'), 120),
         left(coalesce(nullif(btrim(f.body), ''), 'Sent an attachment'), 160),
         f.conversation_id, f.id
    from fresh f
    join public.inbox_conversations cv on cv.id = f.conversation_id
    join public.inbox_channels ch on ch.id = cv.channel_id
    join people pe on pe.business_id = f.business_id
    join public.inbox_push_subscriptions s
      on s.business_id = f.business_id and s.user_id = pe.user_id
   where app.inbox_on(f.business_id);
end $$;
revoke all on function public.inbox_push_claim() from public, anon, authenticated;
grant execute on function public.inbox_push_claim() to service_role;

-- What a push service says about a device: still there, or gone.
create or replace function public.inbox_push_result(p_endpoint text, p_gone boolean)
returns void language plpgsql security definer
set search_path = public, pg_temp as $$
begin
  if p_gone then
    delete from public.inbox_push_subscriptions where endpoint = p_endpoint;
  else
    update public.inbox_push_subscriptions set last_ok_at = now() where endpoint = p_endpoint;
  end if;
end $$;
revoke all on function public.inbox_push_result(text, boolean) from public, anon, authenticated;
grant execute on function public.inbox_push_result(text, boolean) to service_role;

-- ---------------------------------------------------------------------
-- 4. Photos and files customers send
-- ---------------------------------------------------------------------
-- Private, one folder per studio, like studio-media. 16 MB is WhatsApp's
-- own ceiling for a photo or a video note. Not counted against the plan's
-- storage: the studio did not choose to upload these, its customers sent them.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('inbox-media', 'inbox-media', false, 16777216,
  array['image/jpeg','image/png','image/webp','image/gif','video/mp4','video/3gpp',
        'audio/ogg','audio/mpeg','audio/mp4','audio/aac','audio/amr','application/pdf'])
on conflict (id) do update set public = false,
  file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- Read: the people who can read the conversation. Write: nobody but the
-- service role, which needs no policy. A member cannot plant a "customer
-- photo" any more than they can plant a customer's words.
drop policy if exists inbox_media_select on storage.objects;
create policy inbox_media_select on storage.objects
  for select to authenticated
  using (bucket_id = 'inbox-media' and app.inbox_can(app.media_business_of(name)));

-- The webhook records where it put the file. Service role only.
create or replace function public.inbox_attach_media(p_message uuid, p_media jsonb)
returns void language plpgsql security definer
set search_path = public, pg_temp as $$
begin
  if jsonb_typeof(p_media) is distinct from 'array' then
    raise exception 'media must be a list';
  end if;
  update public.inbox_messages set media = p_media where id = p_message;
end $$;
revoke all on function public.inbox_attach_media(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.inbox_attach_media(uuid, jsonb) to service_role;

-- ---------------------------------------------------------------------
-- 5. How fast we answer
-- ---------------------------------------------------------------------
-- A customer STARTS WAITING with the first message after our last reply
-- (or their first message ever). They STOP waiting at our next reply:
-- sent through the inbox, typed on the phone, or logged by hand. A failed
-- send answers nobody. That reply's time, minus the start, is the
-- response time, and it belongs to whoever sent it ("from the phone" when
-- Meta only told us it was sent).
--
-- Who sees what: everybody with the inbox sees the studio's overall row
-- and their own. The owner, and anybody trusted with the Team page, sees
-- everyone's, because comparing people is a manager's job.
--
-- Plain clock time, nights included. A message at 11pm answered at 8am is
-- nine hours. That is what the customer experienced; opening hours are a
-- refinement for later, and the median keeps one night from swamping it.
create or replace function public.inbox_response_report(p_business uuid, p_days integer default 30)
returns table (person uuid, is_total boolean, answered integer, median_mins numeric,
               p90_mins numeric, within_hour integer, unanswered integer)
language plpgsql stable security definer
set search_path = public, pg_temp as $$
declare v_all boolean; v_since timestamptz;
begin
  if not app.inbox_can(p_business) then return; end if;
  v_all := app.is_owner(p_business) or app.can(p_business, 'team');
  v_since := now() - make_interval(days => greatest(1, least(coalesce(p_days, 30), 366)));
  return query
  with msgs as (
    select x.id, x.conversation_id, x.direction, x.sent_by, x.created_at,
           lag(x.direction) over (partition by x.conversation_id order by x.created_at, x.id) as prev_dir
      from public.inbox_messages x
     where x.business_id = p_business and (x.direction = 'in' or x.status <> 'failed')
  ),
  asks as (
    select a.created_at as asked_at, r.created_at as replied_at, r.sent_by as replier
      from msgs a
      left join lateral (
        select o.created_at, o.sent_by from msgs o
         where o.conversation_id = a.conversation_id and o.direction = 'out'
           and o.created_at >= a.created_at
         order by o.created_at, o.id limit 1) r on true
     where a.direction = 'in' and a.prev_dir is distinct from 'in' and a.created_at >= v_since
  ),
  done as (
    select k.replier, extract(epoch from (k.replied_at - k.asked_at)) / 60.0 as mins
      from asks k where k.replied_at is not null
  )
  select d.replier, false, count(*)::int,
         round(percentile_cont(0.5) within group (order by d.mins)::numeric, 1),
         round(percentile_cont(0.9) within group (order by d.mins)::numeric, 1),
         (count(*) filter (where d.mins <= 60))::int, 0
    from done d
   where v_all or d.replier = auth.uid()
   group by d.replier
  union all
  select null::uuid, true,
         (select count(*) from done)::int,
         (select round(percentile_cont(0.5) within group (order by d2.mins)::numeric, 1) from done d2),
         (select round(percentile_cont(0.9) within group (order by d2.mins)::numeric, 1) from done d2),
         (select count(*) from done d2 where d2.mins <= 60)::int,
         (select count(*) from asks k2 where k2.replied_at is null)::int;
end $$;
revoke all on function public.inbox_response_report(uuid, integer) from public, anon;
grant execute on function public.inbox_response_report(uuid, integer) to authenticated;
