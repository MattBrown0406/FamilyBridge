// Deletes the signed-in person's account and their data (App Store 5.1.1(v)). See _shared/deleteAccount.ts.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { deleteAccount } from '../_shared/deleteAccount.ts';
import { readJson, SMALL_BODY, tooLarge } from '../_shared/body.ts';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  const url = Deno.env.get('SUPABASE_URL')!;
  const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const auth = req.headers.get('Authorization') ?? '';
  const asUser = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: auth } } });
  const { data: u } = await asUser.auth.getUser(auth.replace(/^Bearer\s+/i, ''));
  if (!u?.user) return json({ error: 'Please sign in first.' }, 401);
  const got = await readJson(req, SMALL_BODY);
  if (!got.ok && got.tooLarge) return tooLarge(CORS);
  const body = ((got.ok ? got.value : null) ?? {}) as { confirm?: string };
  if (body.confirm !== 'DELETE') return json({ error: 'confirmation required' }, 400);
  const r = await deleteAccount(admin, u.user.id);
  return json(r.body, r.status);
});

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });
}
