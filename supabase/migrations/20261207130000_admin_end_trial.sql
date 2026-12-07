-- Administrator može korisniku odmah završiti probni rok (npr. prebaciti ga u besplatnu verziju).
-- Probni rok se dobiva samo jednom, pa se nakon toga ne vraća; Premium se tada daje samo ručno.

create function public.admin_end_trial(p_user uuid) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
begin
  if not public.is_admin() then
    raise exception 'Nemaš administratorska prava.' using errcode = '42501';
  end if;
  update public.premium_grants g set ends_at = now()
   where g.user_id = p_user and g.kind = 'trial' and (g.ends_at is null or g.ends_at > now());
  if not found then
    raise exception 'Korisnik nema aktivan probni rok.' using errcode = 'P0002';
  end if;
  return public.premium_info(p_user);
end;
$$;

revoke execute on function public.admin_end_trial(uuid) from public, anon;
grant execute on function public.admin_end_trial(uuid) to authenticated;

-- Kao u 20261207120000_premium.sql, uz trial_end (kraj probnog roka, i kad je istekao).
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
                    from public.premium_grants g where g.user_id = u.id and g.kind = 'admin'),
    'trial_end', (select g.ends_at from public.premium_grants g where g.user_id = u.id and g.kind = 'trial')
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
