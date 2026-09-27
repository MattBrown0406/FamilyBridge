// RevenueCat → FamilyBridge.
//  - Subscriptions: family_subscriptions (one subscriber unlocks the whole family; period start = billing cycle start).
//  - Extra 24-hour SOS sessions (consumable): one crisis_credits row per store transaction (idempotent).
//  - Practice plans (Solo monthly/quarterly, Practice monthly): the buyer's practice, where they're the owner.
//    Bigger plans are paid on the web through Square (see square-webhook).
// In RevenueCat: Integrations → Webhooks → URL = <project>/functions/v1/revenuecat-webhook,
// Authorization header = the REVENUECAT_WEBHOOK_SECRET value.
import { createClient } from 'npm:@supabase/supabase-js@2';

const CRISIS_PRODUCT = Deno.env.get('CRISIS_PRODUCT_ID') ?? 'com.familybridgeapp.app.crisis_moderation_daily';
const ACTIVE = new Set(['INITIAL_PURCHASE', 'RENEWAL', 'PRODUCT_CHANGE', 'UNCANCELLATION', 'NON_RENEWING_PURCHASE', 'SUBSCRIPTION_EXTENDED', 'TEMPORARY_ENTITLEMENT_GRANT']);
const ENDED = new Set(['EXPIRATION']);
// App Store products that pay for a practice plan. Product IDs are permanent in App Store Connect.
const PRACTICE_PRODUCTS: Record<string, { plan: 'solo' | 'practice'; period: 'monthly' | 'quarterly' }> = {
  'com.familybridgeapp.app.provider_monthly_v2': { plan: 'solo', period: 'monthly' },
  'com.familybridgeapp.app.provider_quarterly_v2': { plan: 'solo', period: 'quarterly' },
  'com.familybridgeapp.app.practice_monthly': { plan: 'practice', period: 'monthly' },
};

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

  // ---- Practice plan ----
  const practice = PRACTICE_PRODUCTS[ev.product_id ?? ''];
  if (practice) return practicePlan(admin, ev, userId, practice);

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

// deno-lint-ignore no-explicit-any
async function practicePlan(admin: any, ev: any, userId: string, p: { plan: 'solo' | 'practice'; period: 'monthly' | 'quarterly' }) {
  const { data: staff } = await admin.from('org_staff').select('org_id').eq('user_id', userId).eq('role', 'owner').eq('status', 'active').order('created_at').limit(1);
  const orgId = staff?.[0]?.org_id;
  if (!orgId) return new Response('no practice', { status: 200 });
  const now = new Date().toISOString();
  const { data: bill } = await admin.from('practice_billing').select('source, status').eq('org_id', orgId).maybeSingle();
  // A practice already renewing on Square keeps that; the App Store purchase is logged for follow-up.
  const { data: orgNow } = await admin.from('organizations').select('plan_until').eq('id', orgId).maybeSingle();
  const squarePaid = bill?.source === 'square' && (['active', 'past_due'].includes(bill.status) || (!!orgNow?.plan_until && new Date(orgNow.plan_until).getTime() > Date.now()));
  if (squarePaid && ACTIVE.has(ev.type)) {
    await admin.from('practice_billing').update({ note: `Also bought ${ev.product_id} in the App Store — check for double billing.`, updated_at: now }).eq('org_id', orgId);
    return new Response('square active');
  }
  // Once a practice has moved to Square, later App Store cancellations/expirations don't touch its plan.
  if (bill?.source === 'square' && !ACTIVE.has(ev.type)) return new Response('square owns this plan');
  const until = ev.expiration_at_ms ? new Date(ev.expiration_at_ms).toISOString() : null;
  const base = { org_id: orgId, source: 'apple', apple_user_id: userId, plan: p.plan, period: p.period, updated_at: now };
  if (ACTIVE.has(ev.type)) {
    const { error } = await admin.from('organizations').update({ plan: p.plan, plan_until: until, billing_period: p.period }).eq('id', orgId);
    if (error) return new Response(error.message, { status: 500 });
    await admin.from('practice_billing').upsert({ ...base, status: 'active', last_payment_at: now, note: null, square_subscription_id: null });
  } else if (ev.type === 'CANCELLATION') {
    await admin.from('practice_billing').upsert({ ...base, status: 'canceling' }); // runs to the expiration date
  } else if (ev.type === 'BILLING_ISSUE') {
    await admin.from('practice_billing').upsert({ ...base, status: 'past_due', note: 'App Store renewal payment failed.' });
  } else if (ENDED.has(ev.type)) {
    await admin.from('organizations').update({ plan_until: now }).eq('id', orgId);
    await admin.from('practice_billing').upsert({ ...base, status: 'canceled' });
  } else {
    return new Response('ignored');
  }
  return new Response('ok');
}
