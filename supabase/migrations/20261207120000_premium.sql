-- Tanjurić Premium: tko ima Premium i što to otključava na poslužitelju.
--
-- Premium ima korisnik s aktivnom Paddle pretplatom (public.subscriptions) ili s važećom
-- dodjelom u public.premium_grants: probni rok (14 dana od registracije) ili ručna dodjela
-- administratora (s rokom ili bez roka).
--
-- Za podijeljeno dijete vrijedi Premium vlasnika: jedna pretplata pokriva sve koji vode
-- dnevnik za to dijete. Kad vlasniku Premium istekne, članovima se pristup pauzira:
-- članstvo i zapisi ostaju, a vraćaju se čim vlasnik obnovi Premium.
--
-- Na poslužitelju se provodi samo ono što ima trošak ili vrijednost: dijeljenje, podsjetnici,
-- nove fotografije, broj djece i razdoblje poveznice za liječnika. Prikaz samo zadnjih 30
-- dana provodi aplikacija (korisnik ionako ima sve svoje podatke, i u CSV-u).
--
-- Greška "treba Premium" ima vlastiti SQLSTATE PREM1, koji aplikacija prepoznaje.

-- ---------- dodjele ----------
create table public.premium_grants (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references auth.users (id) on delete cascade,
  kind       text not null check (kind in ('trial', 'admin')),
  ends_at    timestamptz,   -- null = bez roka
  note       text not null default '' check (char_length(note) <= 200),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);

-- Probni rok samo jednom; ručna dodjela jedna po korisniku (mijenja se, ne gomila).
create unique index premium_grants_trial_uq on public.premium_grants (user_id) where kind = 'trial';
create unique index premium_grants_admin_uq on public.premium_grants (user_id) where kind = 'admin';

alter table public.premium_grants enable row level security;
revoke all on public.premium_grants from anon, authenticated;
grant select on public.premium_grants to authenticated;
create policy "premium grants: own" on public.premium_grants for select to authenticated
  using (user_id = (select auth.uid()));

-- ---------- stanje ----------
-- Stanje Premiuma za korisnika: {on, source, until}. source: paddle | admin | trial | null.
-- until: kraj razdoblja (null = bez roka ili se pretplata obnavlja). Samo za funkcije ispod.
create function public.premium_info(p_user uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  s public.subscriptions;
  g public.premium_grants;
begin
  select * into s from public.subscriptions x
   where x.user_id = p_user and x.status in ('active', 'trialing', 'past_due')
   order by x.updated_at desc limit 1;
  if found then
    return jsonb_build_object('on', true, 'source', 'paddle', 'until', s.cancel_at);
  end if;
  -- ručna dodjela ima prednost pred probnim rokom; među dodjelama ona koja dulje traje
  select * into g from public.premium_grants x
   where x.user_id = p_user and (x.ends_at is null or x.ends_at > now())
   order by (x.kind = 'admin') desc, x.ends_at desc nulls first limit 1;
  if found then
    return jsonb_build_object('on', true, 'source', g.kind, 'until', g.ends_at);
  end if;
  return jsonb_build_object('on', false, 'source', null, 'until', null);
end;
$$;

create function public.user_premium(p_user uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select p_user is not null and (public.premium_info(p_user)->>'on')::boolean;
$$;

-- Ima li prijavljeni korisnik Premium (zamjenjuje verziju iz migracije pretplata).
create or replace function public.has_premium() returns boolean
language sql stable security definer set search_path = '' as $$
  select public.user_premium((select auth.uid()));
$$;

-- Stanje za aplikaciju: Premium sada i kraj probnog roka (i kad je istekao).
create function public.premium_status() returns jsonb
language sql stable security definer set search_path = '' as $$
  select public.premium_info((select auth.uid())) || jsonb_build_object(
    'trial_end', (select g.ends_at from public.premium_grants g
                  where g.user_id = (select auth.uid()) and g.kind = 'trial'));
$$;

-- ---------- probni rok ----------
create function public.grant_trial() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.premium_grants (user_id, kind, ends_at, note)
  values (new.id, 'trial', now() + interval '14 days', 'probni rok')
  on conflict do nothing;
  return new;
end;
$$;

create trigger premium_trial after insert on auth.users
  for each row execute function public.grant_trial();

-- Postojeći računi dobivaju isti probni rok od danas, da ih uvođenje Premiuma ne zaključa.
insert into public.premium_grants (user_id, kind, ends_at, note)
select u.id, 'trial', now() + interval '14 days', 'probni rok (uvođenje Premiuma)'
from auth.users u
on conflict do nothing;

-- ---------- pauza dijeljenja ----------
-- Djeca koja prijavljeni korisnik vidi kao član: samo ona čiji vlasnik ima Premium.
create function public.active_memberships() returns table (owner_id uuid, child_id text)
language sql stable security definer set search_path = '' as $$
  select m.owner_id, m.child_id
  from public.child_members m
  where m.member_id = (select auth.uid())
    and public.user_premium(m.owner_id);
$$;

drop policy "children: read own or shared" on public.children;
drop policy "children: update own or shared" on public.children;
drop policy "children: insert own or upsert shared" on public.children;
create policy "children: read own or shared" on public.children for select to authenticated
  using (user_id = (select auth.uid())
    or (user_id, id) in (select a.owner_id, a.child_id from public.active_memberships() a));
create policy "children: update own or shared" on public.children for update to authenticated
  using (user_id = (select auth.uid())
    or (user_id, id) in (select a.owner_id, a.child_id from public.active_memberships() a))
  with check (user_id = (select auth.uid())
    or (user_id, id) in (select a.owner_id, a.child_id from public.active_memberships() a));
create policy "children: insert own or upsert shared" on public.children for insert to authenticated
  with check (user_id = (select auth.uid())
    or (user_id, id) in (select a.owner_id, a.child_id from public.active_memberships() a));

do $$
declare t text;
begin
  foreach t in array array['meals', 'meds', 'doses', 'temps', 'med_slots'] loop
    execute format('drop policy "own or shared child" on public.%I', t);
    execute format($p$
      create policy "own or shared child" on public.%I for all to authenticated
        using (user_id = (select auth.uid())
          or (user_id, child_id) in (select a.owner_id, a.child_id from public.active_memberships() a))
        with check (user_id = (select auth.uid())
          or (user_id, child_id) in (select a.owner_id, a.child_id from public.active_memberships() a))
    $p$, t);
  end loop;
end;
$$;

drop policy "doctor links: read own or shared child" on public.doctor_links;
create policy "doctor links: read own or shared child" on public.doctor_links for select to authenticated
  using (owner_id = (select auth.uid())
    or (owner_id, child_id) in (select a.owner_id, a.child_id from public.active_memberships() a));

-- ---------- fotografije: nove samo uz Premium ----------
-- Smije li prijavljeni korisnik spremiti fotografiju u mapu p_owner (vlasnik djeteta).
create function public.photo_upload_ok(p_owner text) returns boolean
language sql stable security definer set search_path = '' as $$
  select case
    when (select auth.uid()) is null then false
    when p_owner = (select auth.uid())::text then public.user_premium((select auth.uid()))
    else exists (select 1 from public.active_memberships() a where a.owner_id::text = p_owner)
  end;
$$;

drop policy "photos: upload own" on storage.objects;
drop policy "photos: upload shared" on storage.objects;
create policy "photos: upload premium" on storage.objects for insert to authenticated
  with check (bucket_id = 'photos' and public.photo_upload_ok((storage.foldername(name))[1]));

-- ---------- djeca: bez Premiuma samo jedno vlastito ----------
-- Upsert postojećeg djeteta (i člana) prolazi; ograničava se samo novi redak.
create function public.children_premium_limit() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.children c where c.user_id = new.user_id and c.id = new.id) then
    return new;
  end if;
  if not public.user_premium(new.user_id)
     and (select count(*) from public.children c where c.user_id = new.user_id) >= 1 then
    raise exception 'Bez Premiuma možeš voditi dnevnik za jedno dijete.' using errcode = 'PREM1';
  end if;
  return new;
end;
$$;

create trigger children_premium_limit before insert on public.children
  for each row execute function public.children_premium_limit();

-- ---------- dijeljenje ----------
create or replace function public.create_child_invite(p_child_id text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  me  uuid := (select auth.uid());
  inv public.child_invites;
begin
  if me is null or not exists (select 1 from public.children c where c.user_id = me and c.id = p_child_id) then
    raise exception 'Pozivnicu može napraviti samo vlasnik djeteta.' using errcode = '42501';
  end if;
  if not public.user_premium(me) then
    raise exception 'Dijeljenje dnevnika dio je Premiuma.' using errcode = 'PREM1';
  end if;
  delete from public.child_invites i where i.owner_id = me and (i.child_id = p_child_id or i.expires_at < now());
  insert into public.child_invites (token, owner_id, child_id)
  values (replace(gen_random_uuid()::text, '-', ''), me, p_child_id)
  returning * into inv;
  return jsonb_build_object('token', inv.token, 'child_id', inv.child_id, 'expires_at', inv.expires_at);
end;
$$;

-- status: ok | own | member | paused (vlasnik trenutno nema Premium) | invalid
create or replace function public.child_invite_info(p_token text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  me  uuid := (select auth.uid());
  inv public.child_invites;
  child_name text;
begin
  select * into inv from public.child_invites i where i.token = p_token and i.expires_at > now();
  if me is null or not found then
    return jsonb_build_object('status', 'invalid');
  end if;
  select c.name into child_name from public.children c where c.user_id = inv.owner_id and c.id = inv.child_id;
  return jsonb_build_object(
    'status', case
      when inv.owner_id = me then 'own'
      when exists (select 1 from public.child_members m
                   where m.owner_id = inv.owner_id and m.child_id = inv.child_id and m.member_id = me) then 'member'
      when not public.user_premium(inv.owner_id) then 'paused'
      else 'ok' end,
    'child_id', inv.child_id,
    'child_name', child_name,
    'owner', public.user_label(inv.owner_id));
end;
$$;

create or replace function public.accept_child_invite(p_token text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  me  uuid := (select auth.uid());
  inv public.child_invites;
begin
  select * into inv from public.child_invites i where i.token = p_token and i.expires_at > now() for update;
  if me is null or not found then
    raise exception 'Pozivnica ne postoji ili je istekla.' using errcode = 'P0002';
  end if;
  if inv.owner_id = me then
    raise exception 'Ovo je tvoje dijete.' using errcode = '22023';
  end if;
  if not public.user_premium(inv.owner_id) then
    raise exception 'Vlasnik dnevnika trenutno nema Premium.' using errcode = 'PREM1';
  end if;
  insert into public.child_members (owner_id, child_id, member_id)
  values (inv.owner_id, inv.child_id, me)
  on conflict do nothing;
  if found then
    delete from public.child_invites i where i.token = inv.token;
  end if;
  return jsonb_build_object('owner_id', inv.owner_id, 'child_id', inv.child_id);
end;
$$;

-- Kao prije, uz paused: vlasnik nema Premium, pa članovi trenutno ne vide dijete.
create or replace function public.child_shares() returns jsonb
language sql stable security definer set search_path = '' as $$
  with mine as (
    select distinct m.owner_id, m.child_id
    from public.child_members m
    where m.owner_id = (select auth.uid()) or m.member_id = (select auth.uid())
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'owner_id', s.owner_id,
    'child_id', s.child_id,
    'child_name', (select c.name from public.children c where c.user_id = s.owner_id and c.id = s.child_id),
    'paused', not public.user_premium(s.owner_id),
    'owner', public.user_label(s.owner_id),
    'members', (
      select jsonb_agg(public.user_label(m.member_id) || jsonb_build_object('since', m.created_at) order by m.created_at)
      from public.child_members m where m.owner_id = s.owner_id and m.child_id = s.child_id)
  )), '[]'::jsonb)
  from mine s;
$$;

-- ---------- poveznica za liječnika ----------
-- Bez Premiuma vlasnika izvještaj smije pokrivati samo zadnjih 30 dana.
create or replace function public.create_doctor_link(p_owner_id uuid, p_child_id text, p_days integer, p_title text, p_report jsonb)
returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  me   uuid := (select auth.uid());
  link public.doctor_links;
begin
  if me is null or not (
    (p_owner_id = me and exists (select 1 from public.children c where c.user_id = me and c.id = p_child_id))
    or exists (select 1 from public.active_memberships() a where a.owner_id = p_owner_id and a.child_id = p_child_id)
  ) then
    raise exception 'Poveznicu može napraviti samo roditelj s pristupom djetetu.' using errcode = '42501';
  end if;
  if p_days is null or p_days not in (1, 7, 30) then
    raise exception 'Poveznica može vrijediti 1, 7 ili 30 dana.' using errcode = '22023';
  end if;
  if not public.user_premium(p_owner_id) then
    if coalesce(p_report->>'from', '') !~ '^\d{4}-\d{2}-\d{2}$' then
      raise exception 'Izvještaj nema ispravno razdoblje.' using errcode = '22023';
    end if;
    if (p_report->>'from')::date < (now() at time zone 'Europe/Zagreb')::date - 29 then
      raise exception 'Bez Premiuma izvještaj može pokrivati zadnjih 30 dana.' using errcode = 'PREM1';
    end if;
  end if;
  delete from public.doctor_links l where l.expires_at < now();
  if (select count(*) from public.doctor_links l
      where l.owner_id = p_owner_id and l.child_id = p_child_id) >= 20 then
    raise exception 'Za ovo dijete već postoji 20 važećih poveznica. Poništi neku od njih.' using errcode = '54000';
  end if;
  insert into public.doctor_links (token, owner_id, child_id, created_by, title, report, expires_at)
  values (replace(gen_random_uuid()::text, '-', ''), p_owner_id, p_child_id, me,
          left(coalesce(p_title, ''), 200), p_report, now() + make_interval(days => p_days))
  returning * into link;
  return jsonb_build_object('token', link.token, 'child_id', link.child_id, 'title', link.title,
    'created_at', link.created_at, 'expires_at', link.expires_at, 'views', 0, 'last_viewed_at', null);
end;
$$;

-- ---------- podsjetnici: samo uz Premium ----------
-- Kao u 20261119120000_push_moved_slot.sql, uz jednu promjenu u access: dijete ulazi samo
-- ako njegov vlasnik ima Premium (za vlastito dijete to je sam pretplatnik uređaja).
create or replace function public.push_due() returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  res jsonb;
begin
  delete from private.push_sent where sent_at < now() - interval '2 days';

  with subs as (
    select s.id, s.user_id, s.tz, s.daily, s.partner, (now() at time zone s.tz)::date as today
    from public.push_subscriptions s
  ),
  access as (
    select s.id as sub_id, c.user_id as owner_id, c.id as child_id, c.name as child_name
    from subs s
    join public.children c
      on c.user_id = s.user_id
      or exists (select 1 from public.child_members m
                 where m.owner_id = c.user_id and m.child_id = c.id and m.member_id = s.user_id)
    where public.user_premium(c.user_id)
  ),
  daily as (
    select s.id as sub_id,
      'd|' || a.owner_id || '|' || md.id || '|' || d.day || '|' || t.slot || '|' || coalesce(ms.time, t.slot) as key,
      jsonb_build_object('kind', 'daily', 'child', a.child_name, 'child_id', a.child_id, 'med', md.name,
        'dose', md.dose, 'unit', md.unit, 'time', coalesce(ms.time, t.slot)) as msg
    from subs s
    join access a on a.sub_id = s.id
    join public.meds md on md.user_id = a.owner_id and md.child_id = a.child_id and cardinality(md.times) > 0
    cross join lateral (values (s.today), (s.today - 1)) as d (day)
    cross join lateral unnest(md.times) as t (slot)
    left join public.med_slots ms
      on ms.user_id = a.owner_id and ms.med_id = md.id and ms.date = d.day and ms.slot = t.slot
    where s.daily
      and (md.since is null or md.since <= d.day)
      and (md.until is null or d.day <= md.until)
      and not coalesce(ms.skipped, false)
      and ((d.day + coalesce(ms.time, t.slot)::time) at time zone s.tz) between now() - interval '15 minutes' and now()
      and not exists (select 1 from public.doses x
                      where x.user_id = a.owner_id and x.med_id = md.id and x.slot_date = d.day and x.slot = t.slot)
  ),
  gap as (
    select s.id as sub_id, 'g|' || x.user_id || '|' || x.id as key,
      jsonb_build_object('kind', 'gap', 'child', a.child_name, 'child_id', a.child_id,
        'med', coalesce(md.name, x.med_name), 'hours', md.interval_h, 'time', x.time) as msg
    from subs s
    join access a on a.sub_id = s.id
    join public.doses x on x.user_id = a.owner_id and x.child_id = a.child_id
    left join public.meds md on md.user_id = x.user_id and md.id = x.med_id
    where x.remind_by = s.user_id
      and x.remind_at between now() - interval '15 minutes' and now()
      -- u međuvremenu je dana nova doza istog lijeka: podsjetnik više nema smisla
      and not exists (select 1 from public.doses y
                      where y.user_id = x.user_id and y.med_id = x.med_id and y.id <> x.id
                        and y.date + y.time::time > x.date + x.time::time)
  ),
  partner as (
    select s.id as sub_id, 'p|' || x.user_id || '|' || x.id as key,
      jsonb_build_object('kind', 'partner', 'child', a.child_name, 'child_id', a.child_id, 'med', x.med_name,
        'dose', x.dose, 'unit', x.unit, 'time', x.time,
        'who', coalesce(nullif(split_part(coalesce(nullif(u.raw_user_meta_data->>'full_name', ''), u.raw_user_meta_data->>'name', ''), ' ', 1), ''),
                        split_part(coalesce(u.email, ''), '@', 1))) as msg
    from subs s
    join access a on a.sub_id = s.id
    join public.doses x on x.user_id = a.owner_id and x.child_id = a.child_id
    join auth.users u on u.id = x.created_by
    where s.partner
      and x.created_by <> s.user_id
      and x.created_at between now() - interval '15 minutes' and now()
      -- naknadno upisane stare doze ne javljaju se
      and ((x.date + x.time::time) at time zone s.tz) > now() - interval '6 hours'
  ),
  due as (
    select distinct on (sub_id, key) sub_id, key, msg
    from (select * from daily union all select * from gap union all select * from partner) q
  ),
  claimed as (
    insert into private.push_sent (sub_id, key)
    select sub_id, key from due
    on conflict do nothing
    returning sub_id, key
  )
  select coalesce(jsonb_agg(d.msg || jsonb_build_object('sub', s.id, 'key', c.key, 'endpoint', s.endpoint,
           'p256dh', s.p256dh, 'auth', s.auth, 'lang', s.lang)), '[]'::jsonb)
  into res
  from claimed c
  join due d on d.sub_id = c.sub_id and d.key = c.key
  join public.push_subscriptions s on s.id = c.sub_id;

  return res;
end;
$$;

-- ---------- administracija ----------
-- Ručni Premium: p_until null = bez roka. Postojeća ručna dodjela se zamjenjuje.
create function public.admin_set_premium(p_user uuid, p_until timestamptz, p_note text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
begin
  if not public.is_admin() then
    raise exception 'Nemaš administratorska prava.' using errcode = '42501';
  end if;
  if not exists (select 1 from auth.users u where u.id = p_user) then
    raise exception 'Korisnik ne postoji.' using errcode = 'P0002';
  end if;
  if p_until is not null and p_until <= now() then
    raise exception 'Datum isteka mora biti u budućnosti.' using errcode = '22023';
  end if;
  insert into public.premium_grants (user_id, kind, ends_at, note, created_by)
  values (p_user, 'admin', p_until, left(coalesce(p_note, ''), 200), (select auth.uid()))
  on conflict (user_id) where kind = 'admin' do update
    set ends_at = excluded.ends_at, note = excluded.note,
        created_by = excluded.created_by, created_at = now();
  return public.premium_info(p_user);
end;
$$;

create function public.admin_revoke_premium(p_user uuid) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
begin
  if not public.is_admin() then
    raise exception 'Nemaš administratorska prava.' using errcode = '42501';
  end if;
  delete from public.premium_grants g where g.user_id = p_user and g.kind = 'admin';
  return public.premium_info(p_user);
end;
$$;

-- Kao u 20261112180000_admin_dashboard.sql, uz premium i admin_note (napomena ručne dodjele).
create or replace function public.admin_users() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  tz constant text := 'Europe/Zagreb';
  result jsonb;
begin
  if not public.is_admin() then
    raise exception 'Nemaš administratorska prava.' using errcode = '42501';
  end if;

  with
  act as (
    select user_id, updated_at as ts from public.children
    union all select user_id, updated_at from public.meals
    union all select user_id, updated_at from public.meds
    union all select user_id, updated_at from public.doses
    union all select user_id, updated_at from public.temps
    union all select user_id, updated_at from public.med_slots
  ),
  last_act as (
    select user_id, max(ts) as last_ts,
      count(distinct (ts at time zone tz)::date) filter (where ts >= now() - interval '30 days') as days_30
    from act group by user_id
  ),
  c  as (select user_id, count(*) as n from public.children group by user_id),
  m  as (select user_id, count(*) as n, count(*) filter (where reaction) as r from public.meals group by user_id),
  md as (select user_id, count(*) as n from public.meds group by user_id),
  d  as (select user_id, count(*) as n from public.doses group by user_id),
  t  as (select user_id, count(*) as n from public.temps group by user_id),
  p  as (
    select split_part(name, '/', 1) as uid,
      count(*) filter (where name not like '%\_t.jpg') as n,
      sum(coalesce((metadata->>'size')::bigint, 0)) as bytes
    from storage.objects where bucket_id = 'photos' group by 1
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', u.id,
    'email', u.email,
    'name', coalesce(u.raw_user_meta_data->>'full_name', u.raw_user_meta_data->>'name', ''),
    'provider', coalesce(u.raw_app_meta_data->>'provider', ''),
    'created_at', u.created_at,
    'last_sign_in_at', u.last_sign_in_at,
    'last_activity', la.last_ts,
    'active_days_30', coalesce(la.days_30, 0),
    'children', coalesce(c.n, 0),
    'meals', coalesce(m.n, 0),
    'reactions', coalesce(m.r, 0),
    'meds', coalesce(md.n, 0),
    'doses', coalesce(d.n, 0),
    'temps', coalesce(t.n, 0),
    'photos', coalesce(p.n, 0),
    'photo_bytes', coalesce(p.bytes, 0),
    'is_admin', exists (select 1 from public.admins a where a.user_id = u.id),
    'premium', public.premium_info(u.id),
    'admin_grant', (select jsonb_build_object('until', g.ends_at, 'note', g.note)
                    from public.premium_grants g where g.user_id = u.id and g.kind = 'admin')
  ) order by u.created_at desc), '[]'::jsonb)
  into result
  from auth.users u
  left join last_act la on la.user_id = u.id
  left join c  on c.user_id  = u.id
  left join m  on m.user_id  = u.id
  left join md on md.user_id = u.id
  left join d  on d.user_id  = u.id
  left join t  on t.user_id  = u.id
  left join p  on p.uid = u.id::text
  where u.deleted_at is null;

  return result;
end;
$$;

-- ---------- prava ----------
-- Supabase novim funkcijama u public shemi daje EXECUTE i ulogama anon/authenticated.
-- Interne funkcije (stanje bilo kojeg korisnika, okidači) ne smiju se zvati izvana.
revoke execute on function public.premium_info(uuid) from public, anon, authenticated;
revoke execute on function public.user_premium(uuid) from public, anon, authenticated;
revoke execute on function public.grant_trial() from public, anon, authenticated;
revoke execute on function public.children_premium_limit() from public, anon, authenticated;
-- Pravila (RLS) izvode se s pravima korisnika, pa ove dvije treba smjeti zvati;
-- obje vraćaju samo podatke o prijavljenom korisniku.
revoke execute on function public.active_memberships() from public, anon;
revoke execute on function public.photo_upload_ok(text) from public, anon;
grant execute on function public.active_memberships() to authenticated;
grant execute on function public.photo_upload_ok(text) to authenticated;
revoke execute on function public.premium_status() from public, anon;
revoke execute on function public.admin_set_premium(uuid, timestamptz, text) from public, anon;
revoke execute on function public.admin_revoke_premium(uuid) from public, anon;
grant execute on function public.premium_status() to authenticated;
grant execute on function public.admin_set_premium(uuid, timestamptz, text) to authenticated;
grant execute on function public.admin_revoke_premium(uuid) to authenticated;
