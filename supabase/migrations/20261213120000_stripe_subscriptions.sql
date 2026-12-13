-- Pretplate preko Stripea (Managed Payments) umjesto Paddlea.
--
-- Stripe je preko Linka prodavač (Merchant of Record): naplaćuje, obračunava PDV i izdaje račune
-- kupcima. Edge Function billing (supabase/functions/billing) otvara Stripe Checkout, prima
-- webhookove i preko apply_subscription() upisuje stanje pretplate ovdje. Klijent tablicu samo čita.
--
-- Paddle je ostao samo u sandboxu (probna pretplata administratora), pa se njegovi reci brišu.
-- livemode razlikuje Stripeov testni način od pravih pretplata: pri prelasku na pravi način
-- testni reci se brišu (delete from public.subscriptions where not livemode).

delete from public.subscriptions where customer_id like 'ctm\_%';
drop function public.paddle_apply_subscription(jsonb);

alter table public.subscriptions
  drop constraint subscriptions_id_check,
  drop constraint subscriptions_customer_id_check,
  drop constraint subscriptions_status_check,
  add constraint subscriptions_id_check check (id ~ '^sub_[A-Za-z0-9]{1,250}$'),
  add constraint subscriptions_customer_id_check check (customer_id ~ '^cus_[A-Za-z0-9]{1,250}$'),
  -- Stripeovi statusi; Premium daju samo active, trialing i past_due (premium_info)
  add constraint subscriptions_status_check check (status in
    ('active', 'trialing', 'past_due', 'paused', 'canceled', 'unpaid', 'incomplete', 'incomplete_expired')),
  add column livemode boolean not null default false;

-- Upis stanja pretplate iz webhooka (samo Edge Function, ključem service_role).
-- p: redak koji složi stripe.ts (subscriptionRow). Vraća {result, linked}:
-- result = inserted | updated | stale (stariji događaj, ništa nije promijenjeno),
-- linked = je li pretplata povezana s računom.
create function public.apply_subscription(p jsonb) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_user   uuid;
  v_result text;
  v_linked boolean;
begin
  -- korisnik iz metapodataka Checkouta: samo ispravan UUID postojećeg računa
  if coalesce(p->>'user_id', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    select u.id into v_user from auth.users u where u.id = (p->>'user_id')::uuid;
  end if;

  insert into public.subscriptions as s (id, user_id, customer_id, status, price_id, product_id, billing_interval,
    current_period_end, trial_end, cancel_at, canceled_at, livemode, event_at)
  values (p->>'id', v_user, p->>'customer_id', p->>'status', p->>'price_id', p->>'product_id', p->>'billing_interval',
    (p->>'current_period_end')::timestamptz, (p->>'trial_end')::timestamptz, (p->>'cancel_at')::timestamptz,
    (p->>'canceled_at')::timestamptz, coalesce((p->>'livemode')::boolean, false), (p->>'event_at')::timestamptz)
  on conflict (id) do update set
    -- prvi povezani račun ostaje; kasniji događaji bez metapodataka ga ne brišu
    user_id            = coalesce(s.user_id, excluded.user_id),
    customer_id        = excluded.customer_id,
    status             = excluded.status,
    price_id           = excluded.price_id,
    product_id         = excluded.product_id,
    billing_interval   = excluded.billing_interval,
    current_period_end = excluded.current_period_end,
    trial_end          = excluded.trial_end,
    cancel_at          = excluded.cancel_at,
    canceled_at        = excluded.canceled_at,
    livemode           = excluded.livemode,
    event_at           = excluded.event_at,
    updated_at         = now()
  where s.event_at <= excluded.event_at
  returning case when xmax = 0 then 'inserted' else 'updated' end, user_id is not null
  into v_result, v_linked;

  if v_result is null then
    select 'stale', s.user_id is not null into v_result, v_linked from public.subscriptions s where s.id = p->>'id';
  end if;
  return jsonb_build_object('result', v_result, 'linked', v_linked);
end;
$$;

revoke execute on function public.apply_subscription(jsonb) from public, anon, authenticated;
grant execute on function public.apply_subscription(jsonb) to service_role;

-- Izvor Premiuma za pretplatu: 'stripe' (prije 'paddle').
create or replace function public.premium_info(p_user uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  s public.subscriptions;
  g public.premium_grants;
begin
  select * into s from public.subscriptions x
   where x.user_id = p_user and x.status in ('active', 'trialing', 'past_due')
   order by x.updated_at desc limit 1;
  if found then
    return jsonb_build_object('on', true, 'source', 'stripe', 'until', s.cancel_at);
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
