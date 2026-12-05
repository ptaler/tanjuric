-- Poveznica za liječnika: izvještaj za dijete koji liječnik otvara bez prijave.
--
-- Roditelj (vlasnik ili član djeteta) u panelu za izvoz odabere sadržaj i razdoblje
-- kao za CSV ili ispis. Aplikacija složi izvještaj (zaglavlje, retke, sažetak) i
-- spremi ga kao snimku u public.doctor_links. Liječnik otvara izvjestaj.html#<token>,
-- a stranica snimku čita funkcijom doctor_report(), koju smije zvati i anon.
--
-- Snimka se ne mijenja: liječnik vidi stanje u trenutku izrade, i samo zapise koje
-- je roditelj odabrao (bez fotografija i bez podataka o računu). Poveznica vrijedi
-- 1, 7 ili 30 dana; roditelj je može poništiti i prije. Brisanjem djeteta ili računa
-- autora brišu se i njegove poveznice.

create table public.doctor_links (
  token          text primary key check (token ~ '^[0-9a-f]{32}$'),
  owner_id       uuid not null,
  child_id       text not null,
  created_by     uuid not null references auth.users (id) on delete cascade,
  title          text not null default '' check (char_length(title) <= 200),
  report         jsonb not null check (jsonb_typeof(report) = 'object' and octet_length(report::text) <= 500000),
  created_at     timestamptz not null default now(),
  expires_at     timestamptz not null,
  views          integer not null default 0,
  last_viewed_at timestamptz,
  foreign key (owner_id, child_id) references public.children (user_id, id) on delete cascade on update cascade
);

create index doctor_links_child_idx on public.doctor_links (owner_id, child_id);
create index doctor_links_created_by_idx on public.doctor_links (created_by);

-- Poveznice djeteta vide svi koji vide dijete; poništiti je može autor ili vlasnik djeteta.
-- Nastaju samo kroz create_doctor_link(), a liječnik ih čita samo kroz doctor_report().
alter table public.doctor_links enable row level security;
revoke all on public.doctor_links from anon, authenticated;
grant select, delete on public.doctor_links to authenticated;

create policy "doctor links: read own or shared child" on public.doctor_links for select to authenticated
  using (owner_id = (select auth.uid())
    or (owner_id, child_id) in (select m.owner_id, m.child_id from public.child_members m where m.member_id = (select auth.uid())));
create policy "doctor links: cancel" on public.doctor_links for delete to authenticated
  using (created_by = (select auth.uid()) or owner_id = (select auth.uid()));

-- Nova poveznica. p_days: 1, 7 ili 30. Najviše 20 važećih poveznica po djetetu.
create function public.create_doctor_link(p_owner_id uuid, p_child_id text, p_days integer, p_title text, p_report jsonb)
returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  me   uuid := (select auth.uid());
  link public.doctor_links;
begin
  if me is null or not (
    (p_owner_id = me and exists (select 1 from public.children c where c.user_id = me and c.id = p_child_id))
    or exists (select 1 from public.child_members m where m.owner_id = p_owner_id and m.child_id = p_child_id and m.member_id = me)
  ) then
    raise exception 'Poveznicu može napraviti samo roditelj s pristupom djetetu.' using errcode = '42501';
  end if;
  if p_days is null or p_days not in (1, 7, 30) then
    raise exception 'Poveznica može vrijediti 1, 7 ili 30 dana.' using errcode = '22023';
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

-- Izvještaj za liječnika prema tokenu, bez prijave. Svako otvaranje broji se u views.
-- Za nepostojeću, isteklu ili poništenu poveznicu vraća {"status": "invalid"}.
create function public.doctor_report(p_token text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  link public.doctor_links;
begin
  if p_token is null or p_token !~ '^[0-9a-f]{32}$' then
    return jsonb_build_object('status', 'invalid');
  end if;
  update public.doctor_links l
     set views = l.views + 1, last_viewed_at = now()
   where l.token = p_token and l.expires_at > now()
  returning * into link;
  if not found then
    return jsonb_build_object('status', 'invalid');
  end if;
  return jsonb_build_object('status', 'ok', 'report', link.report,
    'created_at', link.created_at, 'expires_at', link.expires_at);
end;
$$;

revoke execute on function public.create_doctor_link(uuid, text, integer, text, jsonb) from public, anon;
grant execute on function public.create_doctor_link(uuid, text, integer, text, jsonb) to authenticated;
revoke execute on function public.doctor_report(text) from public;
grant execute on function public.doctor_report(text) to anon, authenticated;
