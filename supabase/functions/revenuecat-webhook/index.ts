// RevenueCat → FamilyBridge.
//  - Subscriptions: family_subscriptions (one subscriber unlocks the whole family; period start = billing cycle start).
//  - Extra 24-hour SOS sessions (consumable): one crisis_credits row per store transaction (idempotent).
// In RevenueCat: Integrations → Webhooks → URL = <project>/functions/v1/revenuecat-webhook,
// Authorization header = the REVENUECAT_WEBHOOK_SECRET value.
import { createClient } from 'npm:@supabase/supabase-js@2';

const CRISIS_PRODUCT = Deno.env.get('CRISIS_PRODUCT_ID') ?? 'com.familybridgeapp.app.crisis_moderation_daily';
const ACTIVE = new Set(['INITIAL_PURCHASE', 'RENEWAL', 'PRODUCT_CHANGE', 'UNCANCELLATION', 'NON_RENEWING_PURCHASE', 'SUBSCRIPTION_EXTENDED', 'TEMPORARY_ENTITLEMENT_GRANT']);
const ENDED = new Set(['EXPIRATION']);

Deno.serve(async (req) => {
  const secret = Deno.env.get('REVENUECAT_WEBHOOK_SECRET');
  if (!secret || req.headers.get('Authorization') !== secret) return new Response('unauthorized', { status: 401 });
  const payload = await req.json().catch(() => null);
  const ev = payload?.event;
  if (!ev?.type) return new Response('bad payload', { status: 400 });
  if (ev.type === 'TEST') return new Response('ok');

  const userId: string | undefined = [ev.app_user_id, ev.original_app_user_id, ...(ev.aliases ?? [])].find((x: string) => /^[0-9a-f-]{36}$/i.test(x ?? ''));
  if (!userId) return new Response('no supabase user id', { status: 200 });

  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const { data: rows } = await admin.from('family_members').select('family_id').eq('user_id', userId).eq('status', 'active').order('created_at');
  if (!rows?.length) return new Response('no family', { status: 200 });

  // ---- Extra 24-hour crisis session (consumable) ----
  if (ev.product_id === CRISIS_PRODUCT) {
    const txn = String(ev.transaction_id ?? ev.id);
    if (ev.type === 'NON_RENEWING_PURCHASE' || ev.type === 'INITIAL_PURCHASE') {
      const { error } = await admin.from('crisis_credits').upsert(
        { family_id: rows[0].family_id, source: 'iap', purchased_by: userId, product_id: ev.product_id, transaction_id: txn },
        { onConflict: 'transaction_id', ignoreDuplicates: true },
      );
      if (error) return new Response(error.message, { status: 500 }); // RevenueCat retries on 5xx
      return new Response('credit granted');
    }
    if (ev.type === 'CANCELLATION') {
      // Refund: take back the credit if it hasn't been used.
      await admin.from('crisis_credits').update({ refunded_at: new Date().toISOString() }).eq('transaction_id', txn).is('used_at', null);
      return new Response('credit refunded');
    }
    return new Response('ignored');
  }

  // ---- Subscription ----
  let activeUntil: string | null = null;
  if (ACTIVE.has(ev.type)) activeUntil = ev.expiration_at_ms ? new Date(ev.expiration_at_ms).toISOString() : new Date(Date.now() + 100 * 365 * 864e5).toISOString();
  else if (ENDED.has(ev.type)) activeUntil = new Date().toISOString();
  else return new Response('ignored'); // CANCELLATION etc: stays active until EXPIRATION arrives.
  const periodStart = ev.purchased_at_ms ? new Date(ev.purchased_at_ms).toISOString() : null;

  for (const r of rows) {
    await admin.from('family_subscriptions').upsert({
      family_id: r.family_id, subscriber_user_id: userId, product_id: ev.product_id ?? null, active_until: activeUntil,
      ...(periodStart ? { period_start: periodStart } : {}), updated_at: new Date().toISOString(),
    });
  }
  return new Response('ok');
});
