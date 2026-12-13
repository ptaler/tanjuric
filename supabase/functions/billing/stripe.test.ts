// node --test supabase/functions/billing/stripe.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { eventTarget, formBody, safeOrigin, sign, subscriptionRow, verifySignature } from './stripe.ts';

const SECRET = 'whsec_test123';
const BODY = '{"id":"evt_1","type":"customer.subscription.updated"}';

test('potpis: ispravan, krivi, istekao i bez v1', async () => {
  const now = 1765600000;
  const good = await sign(SECRET, String(now), BODY);
  assert.equal(await verifySignature(BODY, `t=${now},v1=${good}`, SECRET, now), true);
  assert.equal(await verifySignature(BODY, `t=${now},v1=deadbeef,v1=${good}`, SECRET, now + 10), true);
  assert.equal(await verifySignature(BODY + ' ', `t=${now},v1=${good}`, SECRET, now), false);
  assert.equal(await verifySignature(BODY, `t=${now},v1=${good}`, 'whsec_other', now), false);
  assert.equal(await verifySignature(BODY, `t=${now},v1=${good}`, SECRET, now + 301), false);
  assert.equal(await verifySignature(BODY, `t=${now},v0=${good}`, SECRET, now), false);
  assert.equal(await verifySignature(BODY, null, SECRET, now), false);
});

test('formBody: ugniježđeni objekti i nizovi', () => {
  assert.equal(
    formBody({ mode: 'subscription', line_items: [{ price: 'price_1', quantity: 1 }], managed_payments: { enabled: true }, x: undefined }),
    'mode=subscription&line_items%5B0%5D%5Bprice%5D=price_1&line_items%5B0%5D%5Bquantity%5D=1&managed_payments%5Benabled%5D=true'
  );
  assert.equal(formBody({ success_url: 'https://www.tanjuric.com/?pretplata=ok' }),
    'success_url=https%3A%2F%2Fwww.tanjuric.com%2F%3Fpretplata%3Dok');
});

test('eventTarget: checkout i pretplata', () => {
  assert.deepEqual(eventTarget({ type: 'checkout.session.completed', data: { object: { subscription: 'sub_A1', client_reference_id: 'u1' } } }),
    { subscriptionId: 'sub_A1', userId: 'u1' });
  assert.deepEqual(eventTarget({ type: 'customer.subscription.updated', data: { object: { object: 'subscription', id: 'sub_B2', metadata: { user_id: 'u2' } } } }),
    { subscriptionId: 'sub_B2', userId: 'u2' });
  assert.deepEqual(eventTarget({ type: 'invoice.paid', data: { object: { object: 'invoice' } } }), { subscriptionId: null, userId: null });
});

const SUB = {
  object: 'subscription', id: 'sub_1QxYz', customer: 'cus_AbC', status: 'active', livemode: false,
  metadata: { user_id: '11111111-2222-3333-4444-555555555555' },
  cancel_at: null, cancel_at_period_end: false, canceled_at: null, trial_end: null,
  items: { data: [{ current_period_end: 1768000000, price: { id: 'price_M', product: 'prod_P', recurring: { interval: 'month' } } }] }
};

test('subscriptionRow: aktivna pretplata (razdoblje na stavci)', () => {
  const r = subscriptionRow(SUB, 1765600000);
  assert.equal(r.id, 'sub_1QxYz');
  assert.equal(r.customer_id, 'cus_AbC');
  assert.equal(r.user_id, '11111111-2222-3333-4444-555555555555');
  assert.equal(r.price_id, 'price_M');
  assert.equal(r.product_id, 'prod_P');
  assert.equal(r.billing_interval, 'month');
  assert.equal(r.current_period_end, new Date(1768000000 * 1000).toISOString());
  assert.equal(r.cancel_at, null);
  assert.equal(r.livemode, false);
  assert.equal(r.event_at, new Date(1765600000 * 1000).toISOString());
});

test('subscriptionRow: otkazana na kraju razdoblja, starija API verzija, rezervni korisnik', () => {
  const old = { ...SUB, metadata: {}, cancel_at_period_end: true, current_period_end: 1769000000,
    items: { data: [{ price: { id: 'price_Y', product: { id: 'prod_P' }, recurring: { interval: 'year' } } }] } };
  const r = subscriptionRow(old, 1765600000, 'u-fallback');
  assert.equal(r.user_id, 'u-fallback');
  assert.equal(r.product_id, 'prod_P');
  assert.equal(r.billing_interval, 'year');
  assert.equal(r.cancel_at, new Date(1769000000 * 1000).toISOString());
});

test('subscriptionRow: nepotpuni podaci', () => {
  assert.throws(() => subscriptionRow({ object: 'invoice' }, 1));
  assert.throws(() => subscriptionRow({ ...SUB, customer: null }, 1));
});

test('safeOrigin: dopuštene adrese i rezerva', () => {
  assert.equal(safeOrigin('https://www.tanjuric.com'), 'https://www.tanjuric.com');
  assert.equal(safeOrigin('https://tanjuric.com/'), 'https://tanjuric.com');
  assert.equal(safeOrigin('http://localhost:8080'), 'http://localhost:8080');
  assert.equal(safeOrigin('https://tanjuric-git-stripe-ptaler.vercel.app'), 'https://tanjuric-git-stripe-ptaler.vercel.app');
  assert.equal(safeOrigin('https://evil.com'), 'https://www.tanjuric.com');
  assert.equal(safeOrigin('https://tanjuric.com.evil.com'), 'https://www.tanjuric.com');
  assert.equal(safeOrigin(null), 'https://www.tanjuric.com');
});
