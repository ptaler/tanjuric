-- Izvještaji (PDF, ispis, poveznica za liječnika) samo uz Premium; prije je bez Premiuma
-- poveznica smjela pokrivati zadnjih 30 dana. Već izrađene poveznice vrijede do svog isteka.
-- Kao u 20261207120000_premium.sql, samo s drugačijom provjerom Premiuma.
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
    raise exception 'Poveznica za liječnika dio je Premiuma.' using errcode = 'PREM1';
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
