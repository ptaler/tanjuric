// Čiste pomoćne funkcije za Stripe (bez mreže i baze), da se mogu testirati:
//   node --test supabase/functions/billing/stripe.test.ts

const enc = new TextEncoder();

function hex(buf: ArrayBuffer): string {
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
}

// Potpis Stripeovog webhooka: HMAC-SHA256 nad "t.tijelo", ključ je cijeli whsec_... niz.
export async function sign(secret: string, ts: string, rawBody: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, enc.encode(`${ts}.${rawBody}`)));
}

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

// Zaglavlje Stripe-Signature: "t=1700000000,v1=<hex>[,v1=<hex>][,v0=...]".
// Odbija potpis stariji ili noviji od toleranceSec (ponovljeni stari zahtjevi).
export async function verifySignature(rawBody: string, header: string | null, secret: string,
  nowSec: number, toleranceSec = 300): Promise<boolean> {
  if (!header || !secret) return false;
  let ts = '';
  const sigs: string[] = [];
  for (const part of header.split(',')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const k = part.slice(0, i).trim(), v = part.slice(i + 1).trim();
    if (k === 't') ts = v;
    else if (k === 'v1') sigs.push(v);
  }
  if (!/^\d+$/.test(ts) || !sigs.length) return false;
  if (Math.abs(nowSec - Number(ts)) > toleranceSec) return false;
  const expected = await sign(secret, ts, rawBody);
  return sigs.some((s) => safeEqual(s, expected));
}

// Parametri za Stripe API (application/x-www-form-urlencoded) iz ugniježđenog objekta:
// { line_items: [{ price: 'p', quantity: 1 }] } -> line_items[0][price]=p&line_items[0][quantity]=1
export function formBody(obj: Record<string, unknown>): string {
  const out: string[] = [];
  const walk = (prefix: string, v: unknown) => {
    if (v === undefined || v === null) return;
    if (Array.isArray(v)) v.forEach((x, i) => walk(`${prefix}[${i}]`, x));
    else if (typeof v === 'object') for (const [k, x] of Object.entries(v as Record<string, unknown>)) walk(`${prefix}[${k}]`, x);
    else out.push(`${encodeURIComponent(prefix)}=${encodeURIComponent(String(v))}`);
  };
  for (const [k, v] of Object.entries(obj)) walk(k, v);
  return out.join('&');
}

// Događaji nakon kojih se pretplata iznova dohvati i upiše.
export const SUBSCRIPTION_EVENTS = new Set([
  'checkout.session.completed',
  'customer.subscription.created',
  'customer.subscription.updated',
  'customer.subscription.deleted',
  'customer.subscription.paused',
  'customer.subscription.resumed',
  'customer.subscription.trial_will_end'
]);

// Iz događaja: ID pretplate i korisnik iz Checkouta (rezerva ako pretplata nema metapodataka).
export function eventTarget(ev: any): { subscriptionId: string | null; userId: string | null } {
  const o = ev?.data?.object || {};
  if (ev?.type === 'checkout.session.completed') {
    const sub = typeof o.subscription === 'string' ? o.subscription : o.subscription?.id;
    return { subscriptionId: sub || null, userId: o.client_reference_id || o.metadata?.user_id || null };
  }
  if (o.object === 'subscription') return { subscriptionId: o.id || null, userId: o.metadata?.user_id || null };
  return { subscriptionId: null, userId: null };
}

const iso = (sec: unknown): string | null =>
  typeof sec === 'number' && sec > 0 ? new Date(sec * 1000).toISOString() : null;

// Redak za public.apply_subscription iz Stripeovog objekta pretplate.
// current_period_end je od API verzije 2025-03-31 na stavci pretplate, prije na pretplati.
export function subscriptionRow(sub: any, eventCreated: number, fallbackUserId: string | null = null) {
  if (!sub || sub.object !== 'subscription' || !sub.id || !sub.status) throw new Error('nepotpuna pretplata');
  const customer = typeof sub.customer === 'string' ? sub.customer : sub.customer?.id;
  if (!customer) throw new Error('pretplata bez kupca');
  const item = sub.items?.data?.[0] || {};
  const price = item.price || {};
  const periodEnd = item.current_period_end ?? sub.current_period_end ?? null;
  return {
    id: sub.id,
    customer_id: customer,
    status: sub.status,
    user_id: sub.metadata?.user_id || fallbackUserId || null,
    price_id: price.id || null,
    product_id: (typeof price.product === 'string' ? price.product : price.product?.id) || null,
    billing_interval: price.recurring?.interval || null,
    current_period_end: iso(periodEnd),
    trial_end: iso(sub.trial_end),
    // otkazana na kraju razdoblja: vrijedi do tada
    cancel_at: iso(sub.cancel_at) || (sub.cancel_at_period_end ? iso(periodEnd) : null),
    canceled_at: iso(sub.canceled_at),
    livemode: !!sub.livemode,
    event_at: iso(eventCreated) || new Date().toISOString()
  };
}

// Dopuštene adrese za povratak iz Checkouta i portala (bez otvorenog preusmjeravanja).
export function safeOrigin(origin: string | null): string {
  const o = (origin || '').replace(/\/+$/, '');
  if (/^https:\/\/(www\.)?tanjuric\.com$/.test(o)) return o;
  if (/^https:\/\/tanjuric[a-z0-9-]*\.vercel\.app$/.test(o)) return o;
  if (/^http:\/\/(localhost|127\.0\.0\.1)(:\d{2,5})?$/.test(o)) return o;
  return 'https://www.tanjuric.com';
}
