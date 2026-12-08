// Administrator trajno briše korisnički račun (admin.js, sb.functions.invoke('admin-delete-user')).
//
// Brisanje računa u auth.users kaskadno briše sve njegove retke (djeca, obroci, lijekovi, doze,
// temperature, termini, dijeljenja, poveznice za liječnika, Premium dodjele, push pretplate).
// Fotografije su u Storageu i ne brišu se same, pa ih funkcija prvo makne preko Storage API-ja.
// Paddle pretplata ostaje (user_id = null) radi računa, ali račun s pretplatom koja će se još
// naplaćivati se ne briše: najprije je treba otkazati u Paddleu.
//
// Ne briše: vlastiti račun ni račun drugog administratora (najprije ga ukloniti iz public.admins).
//
// Deploy: verify_jwt = false; funkcija sama provjerava token pozivatelja (auth.getUser), kao paddle-portal.
//   supabase functions deploy admin-delete-user --no-verify-jwt

import { createClient } from 'npm:@supabase/supabase-js@2';

function secretKey(): string {
  try {
    const keys = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') || '{}');
    if (keys.default) return keys.default;
  } catch { /* stari ključevi */ }
  return Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
}

const db = createClient(Deno.env.get('SUPABASE_URL')!, secretKey(), { auth: { persistSession: false } });
const BUCKET = 'photos';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS'
};
const reply = (body: unknown, status = 200) => Response.json(body, { status, headers: CORS });

// Sve datoteke u mapi <user_id>/ (pune slike i sličice). Vraća broj obrisanih ili baca grešku.
async function deletePhotos(userId: string): Promise<number> {
  const store = db.storage.from(BUCKET);
  let removed = 0;
  for (let round = 0; round < 1000; round++) {
    const { data, error } = await store.list(userId, { limit: 1000 });
    if (error) throw new Error('list: ' + error.message);
    const names = (data || []).filter((f) => f.id).map((f) => `${userId}/${f.name}`);
    if (!names.length) return removed;
    const { error: rmErr } = await store.remove(names);
    if (rmErr) throw new Error('remove: ' + rmErr.message);
    removed += names.length;
  }
  throw new Error('previše datoteka');
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });
  if (req.method !== 'POST') return reply({ error: 'method' }, 405);

  const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  const { data: auth, error: authErr } = await db.auth.getUser(token);
  if (authErr || !auth?.user) return reply({ error: 'auth' }, 401);
  const adminId = auth.user.id;

  const { data: me, error: meErr } = await db.from('admins').select('user_id').eq('user_id', adminId).maybeSingle();
  if (meErr) {
    console.error('admin-delete-user: provjera admina', meErr.message);
    return reply({ error: 'db' }, 500);
  }
  if (!me) return reply({ error: 'forbidden' }, 403);

  const body = await req.json().catch(() => null);
  const userId = String(body?.user_id || '');
  if (!UUID.test(userId)) return reply({ error: 'input' }, 400);
  if (userId === adminId) return reply({ error: 'self' }, 400);

  const { data: target, error: tErr } = await db.auth.admin.getUserById(userId);
  if (tErr || !target?.user) return reply({ error: 'not_found' }, 404);

  const [admin, subs] = await Promise.all([
    db.from('admins').select('user_id').eq('user_id', userId).maybeSingle(),
    db.from('subscriptions').select('id, status, cancel_at').eq('user_id', userId)
  ]);
  if (admin.error || subs.error) {
    console.error('admin-delete-user: provjere', admin.error?.message || subs.error?.message);
    return reply({ error: 'db' }, 500);
  }
  if (admin.data) return reply({ error: 'is_admin' }, 409);
  // Pretplata koja će se još naplatiti (nije zakazano otkazivanje): račun se ne briše.
  const live = (subs.data || []).filter((s) => s.status !== 'canceled' && !s.cancel_at);
  if (live.length) return reply({ error: 'subscription', subscriptions: live.map((s) => s.id) }, 409);

  let photos = 0;
  try {
    photos = await deletePhotos(userId);
  } catch (e) {
    console.error('admin-delete-user: fotografije', userId, (e as Error).message);
    return reply({ error: 'storage' }, 500);
  }

  const { error: delErr } = await db.auth.admin.deleteUser(userId);
  if (delErr) {
    console.error('admin-delete-user: brisanje računa', userId, delErr.message);
    return reply({ error: 'delete', photos }, 500);
  }

  // Trag u zapisima funkcije: tko je koga obrisao (bez e-maila i sadržaja).
  console.log('admin-delete-user: admin', adminId, 'obrisao korisnika', userId, 'fotografija', photos);
  return reply({ ok: true, photos });
});
