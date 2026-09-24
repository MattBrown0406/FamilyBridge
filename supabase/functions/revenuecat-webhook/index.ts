// RevenueCat → family_subscriptions. One subscriber unlocks their whole family.
// In RevenueCat: Integrations → Webhooks → URL = <project>/functions/v1/revenuecat-webhook,
// Authorization header = the REVENUECAT_WEBHOOK_SECRET value.
import { createClient } from 'npm:@supabase/supabase-js@2';

const ACTIVE = new Set(['INITIAL_PURCHASE', 'RENEWAL', 'PRODUCT_CHANGE', 'UNCANCELLATION', 'NON_RENEWING_PURCHASE', 'SUBSCRIPTION_EXTENDED', 'TEMPORARY_ENTITLEMENT_GRANT']);
const ENDED = new Set(['EXPIRATION']);

Deno.serve(async (req) => {
  const secret = Deno.env.get('REVENUECAT_WEBHOOK_SECRET');
  if (!secret || req.headers.get('Authorization') !== secret) return new Response('unauthorized', { status: 401 });
  const payload = await req.json().catch(() => null);
  const ev = payload?.event;
  if (!ev?.type) return new Response('bad payload', { status: 400 });
  if (ev.type === 'TEST') return new Response('ok');

  const userId: string | undefined = [ev.app_user_id, ...(ev.aliases ?? [])].find((x: string) => /^[0-9a-f-]{36}$/i.test(x ?? ''));
  if (!userId) return new Response('no supabase user id', { status: 200 });

  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const { data: rows } = await admin.from('family_members').select('family_id').eq('user_id', userId).eq('status', 'active');
  if (!rows?.length) return new Response('no family', { status: 200 });

  let activeUntil: string | null = null;
  if (ACTIVE.has(ev.type)) activeUntil = ev.expiration_at_ms ? new Date(ev.expiration_at_ms).toISOString() : new Date(Date.now() + 100 * 365 * 864e5).toISOString();
  else if (ENDED.has(ev.type)) activeUntil = new Date().toISOString();
  else return new Response('ignored'); // CANCELLATION etc: stays active until EXPIRATION arrives.

  for (const r of rows) {
    await admin.from('family_subscriptions').upsert({ family_id: r.family_id, subscriber_user_id: userId, product_id: ev.product_id ?? null, active_until: activeUntil, updated_at: new Date().toISOString() });
  }
  return new Response('ok');
});
