// Pretplata Tanjurić Premium preko Stripea (Managed Payments: Stripe/Link je prodavač).
//
// Tri rute ove funkcije:
//   POST /billing/checkout  {price, lang}   prijavljeni korisnik -> {url} Stripe Checkouta
//   POST /billing/portal    {kind}          prijavljeni korisnik -> {url} Stripeovog portala za kupce
//                                           (kind 'cancel' otvara izravno otkazivanje)
//   POST /billing/webhook                   Stripeovi događaji -> public.apply_subscription()
//
// Deploy: verify_jwt = false. Webhook provjerava Stripeov potpis, ostale rute korisnikov token
//   (auth.getUser), što radi i s novim (asimetričnim) ključevima za potpis JWT-a.
// Tajne (Supabase > Edge Functions > Secrets):
//   STRIPE_SECRET_KEY     tajni ključ (sk_test_... u testnom načinu, sk_live_... ili rk_live_... uživo)
//   STRIPE_WEBHOOK_SECRET potpisni ključ webhook odredišta (whsec_...) za .../functions/v1/billing/webhook
// Na webhook odredištu uključiti: checkout.session.completed i customer.subscription.* (created,
//   updated, deleted, paused, resumed, trial_will_end).

import { createClient } from 'npm:@supabase/supabase-js@2';
import { eventTarget, formBody, safeOrigin, subscriptionRow, SUBSCRIPTION_EVENTS, verifySignature } from './stripe.ts';

function secretKey(): string {
  try {
    const keys = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') || '{}');
    if (keys.default) return keys.default;
  } catch { /* stari ključevi */ }
  return Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
}

const STRIPE_KEY = Deno.env.get('STRIPE_SECRET_KEY') || '';
const WEBHOOK_SECRET = Deno.env.get('STRIPE_WEBHOOK_SECRET') || '';
const LIVE = /^(sk|rk)_live_/.test(STRIPE_KEY);
const db = createClient(Deno.env.get('SUPABASE_URL')!, secretKey(), { auth: { persistSession: false } });

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS'
};
const reply = (body: unknown, status = 200) => Response.json(body, { status, headers: CORS });

// Poziv Stripeovog API-ja; vraća {ok, status, data}.
async function stripe(method: 'GET' | 'POST', path: string, params?: Record<string, unknown>) {
  const res = await fetch(`https://api.stripe.com/v1/${path}`, {
    method,
    headers: { Authorization: `Bearer ${STRIPE_KEY}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: params ? formBody(params) : undefined
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) console.error('Stripe', method, path, res.status, JSON.stringify(data?.error || data).slice(0, 300));
  return { ok: res.ok, status: res.status, data };
}

async function caller(req: Request) {
  const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  const { data, error } = await db.auth.getUser(token);
  return error || !data?.user ? null : data.user;
}

async function isAdmin(userId: string) {
  const { data, error } = await db.from('admins').select('user_id').eq('user_id', userId).maybeSingle();
  if (error) throw error;
  return !!data;
}

// Korisnikove pretplate u trenutnom načinu (testni / pravi): najprije ona koja vrijedi.
const RANK: Record<string, number> = { active: 0, trialing: 0, past_due: 0, paused: 1, unpaid: 2 };
async function userSubs(userId: string) {
  const { data, error } = await db.from('subscriptions')
    .select('id, customer_id, status, updated_at').eq('user_id', userId).eq('livemode', LIVE)
    .order('updated_at', { ascending: false }).limit(20);
  if (error) throw error;
  return (data || []).slice().sort((a, b) => (RANK[a.status] ?? 3) - (RANK[b.status] ?? 3));
}

async function checkout(req: Request) {
  const user = await caller(req);
  if (!user) return reply({ error: 'auth' }, 401);
  const body = await req.json().catch(() => ({}));
  const priceId = String(body.price || '');
  if (!/^price_[A-Za-z0-9]{1,250}$/.test(priceId)) return reply({ error: 'price' }, 400);
  // Testni način prima javne testne kartice: tada kupnju smiju samo administratori (public.admins),
  // inače bi svatko izravnim pozivom ove rute „platio” karticom 4242 i dobio Premium.
  if (!LIVE && !(await isAdmin(user.id))) return reply({ error: 'test' }, 403);

  const subs = await userSubs(user.id);
  if (subs.some((s) => s.status in RANK && RANK[s.status] <= 1)) return reply({ error: 'exists' }, 409);

  // samo aktivna mjesečna ili godišnja cijena u eurima iz ovog Stripe računa
  const price = await stripe('GET', `prices/${priceId}`);
  if (!price.ok || !price.data?.active || price.data.type !== 'recurring' || price.data.currency !== 'eur') {
    return reply({ error: 'price' }, 400);
  }

  const origin = safeOrigin(req.headers.get('origin'));
  const known = subs.find((s) => s.customer_id)?.customer_id;   // isti Stripe kupac kao prije
  const session = await stripe('POST', 'checkout/sessions', {
    mode: 'subscription',
    line_items: [{ price: priceId, quantity: 1 }],
    managed_payments: { enabled: true },
    client_reference_id: user.id,
    metadata: { user_id: user.id },
    subscription_data: { metadata: { user_id: user.id } },
    ...(known ? { customer: known } : { customer_email: user.email || undefined }),
    locale: body.lang === 'en' ? 'en' : 'hr',
    success_url: `${origin}/?pretplata=ok`,
    cancel_url: `${origin}/?pretplata=odustao`
  });
  if (!session.ok || !session.data?.url) return reply({ error: 'stripe' }, 502);
  return reply({ url: session.data.url });
}

async function portal(req: Request) {
  const user = await caller(req);
  if (!user) return reply({ error: 'auth' }, 401);
  const body = await req.json().catch(() => ({}));
  const sub = (await userSubs(user.id))[0];
  if (!sub) return reply({ error: 'none' }, 404);

  const origin = safeOrigin(req.headers.get('origin'));
  const params: Record<string, unknown> = {
    customer: sub.customer_id, return_url: `${origin}/`, locale: body.lang === 'en' ? 'en' : 'hr'
  };
  if (body.kind === 'cancel' && RANK[sub.status] === 0) {
    params.flow_data = { type: 'subscription_cancel', subscription_cancel: { subscription: sub.id } };
  }
  let session = await stripe('POST', 'billing_portal/sessions', params);
  if (!session.ok) {   // npr. već otkazana: otvori običan portal, jezik prema pregledniku
    delete params.flow_data;
    delete params.locale;
    session = await stripe('POST', 'billing_portal/sessions', params);
  }
  if (!session.ok || !session.data?.url) return reply({ error: 'stripe' }, 502);
  return reply({ url: session.data.url });
}

async function webhook(req: Request) {
  if (!WEBHOOK_SECRET || !STRIPE_KEY) {
    console.error('STRIPE_WEBHOOK_SECRET ili STRIPE_SECRET_KEY nije postavljen');
    return new Response('Not configured', { status: 500 });
  }
  const raw = await req.text();
  const ok = await verifySignature(raw, req.headers.get('stripe-signature'), WEBHOOK_SECRET, Math.floor(Date.now() / 1000));
  if (!ok) return new Response('Bad signature', { status: 401 });

  let ev: any;
  try { ev = JSON.parse(raw); } catch { return new Response('Bad JSON', { status: 400 }); }
  if (!SUBSCRIPTION_EVENTS.has(ev?.type)) return Response.json({ ignored: ev?.type || null });
  if (!!ev.livemode !== LIVE) return Response.json({ ignored: 'mode' });   // drugi način od ključa

  const target = eventTarget(ev);
  if (!target.subscriptionId) return Response.json({ ignored: 'no subscription' });

  // Pretplata se uvijek iznova dohvati: događaji ne stižu nužno redom, a ovako je stanje svježe.
  const sub = await stripe('GET', `subscriptions/${encodeURIComponent(target.subscriptionId)}`);
  if (!sub.ok) return new Response('Stripe error', { status: 502 });   // Stripe će ponoviti

  let row;
  try { row = subscriptionRow(sub.data, ev.created, target.userId); }
  catch (e) { return new Response(String((e as Error).message), { status: 400 }); }

  const { data, error } = await db.rpc('apply_subscription', { p: row });
  if (error) {
    console.error('billing webhook: upis pretplate', error.message);
    return new Response('DB error', { status: 500 });
  }
  if (data && data.linked === false) console.warn('billing webhook: pretplata bez računa', row.id);
  return Response.json({ event: ev.type, ...data });
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });
  if (req.method !== 'POST') return reply({ error: 'method' }, 405);
  const route = new URL(req.url).pathname.replace(/\/+$/, '').split('/').pop();
  if (route === 'webhook') return webhook(req);
  if (!STRIPE_KEY) {
    console.error('STRIPE_SECRET_KEY nije postavljen');
    return reply({ error: 'config' }, 500);
  }
  try {
    if (route === 'checkout') return await checkout(req);
    if (route === 'portal') return await portal(req);
  } catch (e) {
    console.error('billing', route, (e as Error).message);
    return reply({ error: 'server' }, 500);
  }
  return reply({ error: 'route' }, 404);
});
