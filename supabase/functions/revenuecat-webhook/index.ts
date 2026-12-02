// RevenueCat → FamilyBridge.
//  - Subscriptions: family_subscriptions (one subscriber unlocks the whole family; period start = billing cycle start).
//  - Restores/transfers: a purchase moved to another account takes Plus with it, and a practice plan to the practice
//    that account owns (TRANSFER). When nothing is on file for the account it moved from (that account was deleted, or
//    the purchase was never under an account of ours), what the new account holds is read from RevenueCat itself
//    (REVENUECAT_SECRET_API_KEY: a RevenueCat secret API key, read access to customers is enough).
//  - Extra 24-hour SOS sessions (consumable): one crisis_credits row per store transaction (idempotent).
//  - Practice plans (Solo monthly/quarterly, Practice monthly): the buyer's practice, where they're the owner.
//    Bigger plans are paid on the web through Square (see square-webhook).
// In RevenueCat: Integrations → Webhooks → URL = <project>/functions/v1/revenuecat-webhook,
// Authorization header = the REVENUECAT_WEBHOOK_SECRET value.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { addNote, cancelSquareSubscription, editNote, paidThrough, sq, SQUARE_CANCEL_FAILED_NOTE, withoutNotes } from '../_shared/square.ts';
import { readJson, tooLarge } from '../_shared/body.ts';
/** A RevenueCat event is a few KB: generous, but bounded. */
const MAX_BODY = 256 * 1024;

const CRISIS_PRODUCT = Deno.env.get('CRISIS_PRODUCT_ID') ?? 'com.familybridgeapp.app.crisis_moderation_daily';
// REFUND_REVERSED: Apple took a refund back, so the purchase counts again (to its expiration_at_ms).
const ACTIVE = new Set(['INITIAL_PURCHASE', 'RENEWAL', 'PRODUCT_CHANGE', 'UNCANCELLATION', 'NON_RENEWING_PURCHASE', 'SUBSCRIPTION_EXTENDED', 'TEMPORARY_ENTITLEMENT_GRANT', 'REFUND_REVERSED']);
const ENDED = new Set(['EXPIRATION']);
const UUID = /^[0-9a-f-]{36}$/i;
/** How close a sandbox cancellation's expiration must be to the plan on file to be about that subscription. */
const SANDBOX_MATCH_MS = 60e3;
/** The note a failed App Store renewal leaves; a later active event clears this one note and keeps any other. */
const APPLE_PAST_DUE_NOTE = 'App Store renewal payment failed.';
/** square-webhook's PAST_DUE_NOTE: a failed Square renewal. Stale once the plan has moved to the App Store. */
const SQUARE_PAST_DUE_NOTE = 'A renewal payment failed.';
const REFUND_NOTE = 'Refunded through the App Store.';
// App Store products that pay for a practice plan. Product IDs are permanent in App Store Connect.
const PRACTICE_PRODUCTS: Record<string, { plan: 'solo' | 'practice'; period: 'monthly' | 'quarterly' }> = {
  'com.familybridgeapp.app.provider_monthly_v2': { plan: 'solo', period: 'monthly' },
  'com.familybridgeapp.app.provider_quarterly_v2': { plan: 'solo', period: 'quarterly' },
  'com.familybridgeapp.app.practice_monthly': { plan: 'practice', period: 'monthly' },
};

Deno.serve(async (req) => {
  const secret = Deno.env.get('REVENUECAT_WEBHOOK_SECRET');
  if (!secret || req.headers.get('Authorization') !== secret) return new Response('unauthorized', { status: 401 });
  const got = await readJson(req, MAX_BODY);
  if (!got.ok && got.tooLarge) return tooLarge();
  const payload = got.ok ? got.value : null;
  const ev = payload?.event;
  if (!ev?.type) return new Response('bad payload', { status: 400 });
  if (ev.type === 'TEST') return new Response('ok');

  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  // Sandbox purchases (TestFlight, App Review) are test money on real accounts. App Review must still be able to
  // unlock Plus and a practice plan with one, so a sandbox event may start Plus or move it to a later date, and give a
  // practice plan to a practice that has none running, and nothing else: it never shortens, cancels or ends one (a
  // stored row doesn't say whether it came from the sandbox, so it may be a real purchase), never replaces another
  // payer's or a Square plan, moves nothing on a transfer, and grants an SOS credit only where
  // REVENUECAT_SANDBOX_CREDITS is 'true'.
  const sandbox = String(ev.environment ?? '').toUpperCase() === 'SANDBOX';
  // A restore on another account moves the purchase there (no app_user_id; transferred_from / transferred_to instead).
  if (ev.type === 'TRANSFER') return transfer(admin, ev, sandbox);

  const userId: string | undefined = [ev.app_user_id, ev.original_app_user_id, ...(ev.aliases ?? [])].find((x: string) => UUID.test(x ?? ''));
  if (!userId) {
    // Logged so the purchase can be found and matched (or refunded) by hand.
    console.error('revenuecat: no Supabase user id on the event', { type: ev.type, transaction_id: ev.transaction_id ?? ev.id ?? null, product_id: ev.product_id ?? null, app_user_id: ev.app_user_id ?? null });
    return new Response('no supabase user id', { status: 200 });
  }

  // A reversed refund of a subscription or plan only ever adds time: one without an expiration can't say how long it
  // runs (it isn't taken as a lifetime purchase), and one whose period has already ended adds nothing.
  const reversal = ev.type === 'REFUND_REVERSED' && ev.product_id !== CRISIS_PRODUCT;
  if (reversal && !ev.expiration_at_ms) return new Response('ignored: no expiration');
  if (reversal && ev.expiration_at_ms <= Date.now()) return new Response('ignored: already ended');
  // A refund ends access now: a CANCELLATION whose cancel_reason is CUSTOMER_SUPPORT (RevenueCat's reason for a refund).
  // Any other cancellation (UNSUBSCRIBE, BILLING_ERROR, DEVELOPER_INITIATED, PRICE_INCREASE, UNKNOWN, none) runs to the
  // end of what's paid and ends with its EXPIRATION, even when it is delivered (or retried) after that expiration.
  const refunded = ev.type === 'CANCELLATION' && String(ev.cancel_reason ?? '').toUpperCase() === 'CUSTOMER_SUPPORT';

  // ---- Practice plan ----
  // On a product change, `product_id` is the old product and `new_product_id` the new one. Apple upgrades apply now
  // (Solo → Practice); downgrades and crossgrades wait for the next RENEWAL, which carries the new product.
  const practice = PRACTICE_PRODUCTS[ev.product_id ?? ''];
  const next = ev.type === 'PRODUCT_CHANGE' ? PRACTICE_PRODUCTS[ev.new_product_id ?? ''] : undefined;
  if (next && (!practice || (next.plan === 'practice' && practice.plan === 'solo'))) return practicePlan(admin, ev, userId, next, refunded, sandbox);
  if (ev.type === 'PRODUCT_CHANGE' && practice) return new Response('change applies at renewal');
  if (practice) return practicePlan(admin, ev, userId, practice, refunded, sandbox);

  // ---- Extra 24-hour crisis session (consumable) ----
  if (ev.product_id === CRISIS_PRODUCT) {
    const txn = String(ev.transaction_id ?? ev.id);
    if (ev.type === 'NON_RENEWING_PURCHASE' || ev.type === 'INITIAL_PURCHASE') {
      if (sandbox && Deno.env.get('REVENUECAT_SANDBOX_CREDITS') !== 'true') {
        console.log('revenuecat: sandbox SOS purchase, no credit granted', { transaction_id: txn, user_id: userId });
        return new Response('sandbox: no credit');
      }
      const { data: rows, error: rowsErr } = await admin.from('family_members').select('id, family_id').eq('user_id', userId).eq('status', 'active').order('created_at');
      if (rowsErr) return new Response(rowsErr.message, { status: 500 }); // a failed read isn't "no family": retry
      // The buyer left every family before this was handled: the family the app tagged on the purchase still gets it
      // (purchased_by records who paid). With no such family, it is logged so the purchase can be refunded.
      let familyId: string | null;
      if (!rows?.length) {
        const tagged = ev.subscriber_attributes?.crisis_family?.value;
        const { data: fam, error: famErr } = typeof tagged === 'string' && UUID.test(tagged)
          ? await admin.from('families').select('id').eq('id', tagged).maybeSingle()
          : { data: null, error: null };
        if (famErr) return new Response(famErr.message, { status: 500 }); // RevenueCat retries on 5xx
        if (!fam) {
          console.error('crisis credit: the buyer is in no family and the purchase names none still there; refund it', { transaction_id: txn, user_id: userId });
          return new Response('no family', { status: 200 });
        }
        familyId = fam.id;
      } else familyId = await crisisFamily(admin, ev, rows);
      if (!familyId) return new Response('crisis family read failed', { status: 500 }); // RevenueCat retries on 5xx
      const credit = (by: string | null) => admin.from('crisis_credits').upsert(
        { family_id: familyId, source: 'iap', purchased_by: by, product_id: ev.product_id, transaction_id: txn },
        { onConflict: 'transaction_id', ignoreDuplicates: true },
      );
      let { error } = await credit(userId);
      // The buyer's account was deleted (purchased_by references auth.users): the family still gets what was paid
      // for, with no buyer on record (as the column becomes once an account is deleted). A 500 would retry forever.
      if (error?.code === '23503') ({ error } = await credit(null));
      if (error) return new Response(error.message, { status: 500 }); // RevenueCat retries on 5xx
      return new Response('credit granted');
    }
    if (ev.type === 'CANCELLATION') {
      // Refund: take back the credit if it hasn't been used. Keyed on the transaction, so it works even after the
      // buyer has left every family.
      const { error } = await admin.from('crisis_credits').update({ refunded_at: new Date().toISOString() }).eq('transaction_id', txn).is('used_at', null);
      if (error) return new Response(error.message, { status: 500 }); // RevenueCat retries on 5xx
      return new Response('credit refunded');
    }
    if (ev.type === 'REFUND_REVERSED') {
      // The refund was taken back: the credit is usable again.
      const { error } = await admin.from('crisis_credits').update({ refunded_at: null }).eq('transaction_id', txn);
      if (error) return new Response(error.message, { status: 500 }); // RevenueCat retries on 5xx
      return new Response('credit restored');
    }
    return new Response('ignored');
  }

  // ---- Subscription ----
  let activeUntil: string | null = null;
  const ended = ENDED.has(ev.type) || refunded;
  if (ACTIVE.has(ev.type)) activeUntil = ev.expiration_at_ms ? new Date(ev.expiration_at_ms).toISOString() : new Date(Date.now() + 100 * 365 * 864e5).toISOString();
  else if (ended) activeUntil = new Date().toISOString();
  else return new Response('ignored'); // CANCELLATION etc: stays active until EXPIRATION arrives.
  // A sandbox event only adds time: no ending, and no open-ended grant without an expiration.
  if (sandbox && (ended || !ev.expiration_at_ms)) return new Response('sandbox: only adds time');
  // A late ending (a retried expiration, a refund of an older purchase) never cuts off a period bought since: nothing
  // else would put Plus back until the next renewal.
  if (ended && ev.purchased_at_ms) {
    const { data: saved, error } = await admin.from('plus_subscribers').select('period_start').eq('user_id', userId).maybeSingle();
    if (error) return new Response(error.message, { status: 500 }); // RevenueCat retries on 5xx
    if (saved?.period_start && new Date(saved.period_start).getTime() > ev.purchased_at_ms) return new Response('a newer purchase is on file');
  }
  // A reversal of an older transaction (or a sandbox purchase) never cuts short a newer one already on file, and
  // keeps its billing cycle.
  let keepCycle = reversal;
  if (reversal || sandbox) {
    const { data: saved, error } = await admin.from('plus_subscribers').select('active_until').eq('user_id', userId).maybeSingle();
    if (error) return new Response(error.message, { status: 500 }); // RevenueCat retries on 5xx
    if (saved?.active_until && new Date(saved.active_until).getTime() >= ev.expiration_at_ms) return new Response('already paid through');
    // A sandbox purchase moving a running subscription to a later date leaves its billing cycle as it is.
    if (sandbox && saved?.active_until && new Date(saved.active_until).getTime() > Date.now()) keepCycle = true;
  }
  const periodStart = ev.purchased_at_ms && !keepCycle ? new Date(ev.purchased_at_ms).toISOString() : null;
  const product = (ev.type === 'PRODUCT_CHANGE' ? ev.new_product_id : null) ?? ev.product_id ?? null;

  // Each subscriber is tracked on their own (two parents may each have subscribed); the family has Plus while any
  // active member's subscription runs. One person's ending never cuts off Plus someone else is still paying for.
  // Recorded even before they're in a family: Plus follows the subscriber into the family they join.
  const { error: subErr } = await admin.from('plus_subscribers').upsert({
    user_id: userId, product_id: product, active_until: activeUntil,
    ...(periodStart && !ended ? { period_start: periodStart } : {}), updated_at: new Date().toISOString(),
  });
  // The account was deleted (plus_subscribers.user_id references auth.users): nothing to record, and a 5xx would make
  // RevenueCat retry forever.
  if (subErr?.code === '23503') return new Response('no such user', { status: 200 });
  if (subErr) return new Response(subErr.message, { status: 500 }); // RevenueCat retries on 5xx
  const failed = await recomputeFamilies(admin, [userId]);
  return failed ? new Response(failed, { status: 500 }) : new Response('ok');
});

/**
 * family_subscriptions for every family these people are active in: the longest-running subscription among the
 * family's active members. `lost` = accounts whose subscription just moved away; a family left with nobody paying
 * loses the Plus that came from them.
 */
// deno-lint-ignore no-explicit-any
/**
 * Which of the buyer's families an extra SOS session is for (credits are per family; the app waits for it in the family
 * on screen). 1) The `crisis_family` subscriber attribute the app sets just before the purchase, used only when the
 * buyer is an active member of that family (attributes are client-written). 2) Without it (an older app, or setting it
 * failed), the family where the buyer most recently started an SOS session: an extra one is bought when the included
 * one is used. 3) Their oldest family. null when that read fails (the caller answers 5xx so RevenueCat retries).
 */
async function crisisFamily(admin: any, ev: any, rows: { id: string; family_id: string }[]): Promise<string | null> {
  const mine = new Set(rows.map((r) => r.family_id));
  const tagged = ev.subscriber_attributes?.crisis_family?.value;
  if (typeof tagged === 'string' && mine.has(tagged)) return tagged;
  if (rows.length === 1) return rows[0].family_id;
  const { data: last, error } = await admin.from('crisis_sessions').select('family_id').in('started_by', rows.map((r) => r.id)).order('started_at', { ascending: false }).limit(1);
  if (error) {
    console.error('crisis family read failed', error.message);
    return null;
  }
  const recent = last?.[0]?.family_id;
  return recent && mine.has(recent) ? recent : rows[0].family_id;
}

async function recomputeFamilies(admin: any, userIds: string[], lost: string[] = []): Promise<string | null> {
  // Every read is checked: a failed one is returned (the caller answers 500 so RevenueCat retries), never read as
  // "nothing there". Every step is safe to repeat.
  const { data: rows, error: rowsErr } = await admin.from('family_members').select('family_id').in('user_id', userIds).eq('status', 'active');
  if (rowsErr) return rowsErr.message;
  const families = [...new Set(((rows ?? []) as { family_id: string }[]).map((r) => r.family_id))];
  const now = new Date().toISOString();
  for (const fid of families) {
    const { data: members, error: membersErr } = await admin.from('family_members').select('user_id').eq('family_id', fid).eq('status', 'active').not('user_id', 'is', null);
    if (membersErr) return membersErr.message;
    const ids = ((members ?? []) as { user_id: string }[]).map((m) => m.user_id);
    const { data: best, error: bestErr } = await admin.from('plus_subscribers').select('*').in('user_id', ids.length ? ids : userIds).order('active_until', { ascending: false, nullsFirst: false }).limit(1).maybeSingle();
    if (bestErr) return bestErr.message;
    if (!best) {
      if (lost.length) {
        const { error } = await admin.from('family_subscriptions').update({ active_until: now, updated_at: now }).eq('family_id', fid).in('subscriber_user_id', lost).gt('active_until', now);
        if (error) return error.message;
      }
      continue;
    }
    const { error } = await admin.from('family_subscriptions').upsert({
      family_id: fid, subscriber_user_id: best.user_id, product_id: best.product_id, active_until: best.active_until,
      ...(best.period_start ? { period_start: best.period_start } : {}), updated_at: now,
    });
    if (error) return error.message;
  }
  return null;
}

/** A subscription RevenueCat says an account holds now: its product, when it runs out and when this period began. */
type Held = { product: string; until: number; since: number | null };
const RC_SUBSCRIBER = 'https://api.revenuecat.com/v1/subscribers/';
/** RevenueCat hasn't answered by then: the transfer answers 500 and RevenueCat sends it again. */
const RC_READ_MS = 10_000;

/**
 * What RevenueCat itself has for this account now: its longest-running Family Plus subscription and its longest-running
 * practice plan (real purchases still running and not refunded; sandbox ones never count). Used only when a transfer
 * finds nothing of ours to move (see transfer). Null when it can't be read and trying again won't help: no
 * REVENUECAT_SECRET_API_KEY is set, or RevenueCat refuses the key. Throws when it couldn't be reached (the caller
 * answers 500 so RevenueCat retries).
 */
async function heldAtStore(userId: string): Promise<{ plus: Held | null; practice: Held | null } | null> {
  const key = Deno.env.get('REVENUECAT_SECRET_API_KEY');
  if (!key) {
    console.error('revenuecat transfer: nothing on file for the account the purchase moved from, and REVENUECAT_SECRET_API_KEY is not set, so what the new account holds could not be read. It gets its plan at the next renewal; set the secret to give it at once.', { user_id: userId });
    return null;
  }
  const res = await fetch(RC_SUBSCRIBER + encodeURIComponent(userId), { headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' }, signal: AbortSignal.timeout(RC_READ_MS) });
  if (res.status === 401 || res.status === 403) {
    console.error('revenuecat transfer: RevenueCat refused REVENUECAT_SECRET_API_KEY, so what the new account holds could not be read. It gets its plan at the next renewal.', { status: res.status, user_id: userId });
    return null;
  }
  if (!res.ok) throw new Error(`revenuecat subscriber read failed (${res.status})`);
  const body = await res.json().catch(() => null);
  const subs = body?.subscriber?.subscriptions;
  if (!subs || typeof subs !== 'object') throw new Error('revenuecat subscriber read: no subscriptions in the answer');
  const ms = (v: unknown) => (typeof v === 'string' && v ? new Date(v).getTime() : NaN);
  const now = Date.now();
  const out: { plus: Held | null; practice: Held | null } = { plus: null, practice: null };
  // deno-lint-ignore no-explicit-any
  for (const [product, sub] of Object.entries(subs) as [string, any][]) {
    const until = ms(sub?.expires_date);
    // Still running, a real purchase, not refunded. One without an end date can't say how long it runs (as elsewhere).
    if (!Number.isFinite(until) || until <= now || sub?.is_sandbox || sub?.refunded_at || product === CRISIS_PRODUCT) continue;
    const since = ms(sub?.purchase_date);
    const held: Held = { product, until, since: Number.isFinite(since) ? since : null };
    const kind = PRACTICE_PRODUCTS[product] ? 'practice' : 'plus';
    if (!out[kind] || until > out[kind]!.until) out[kind] = held;
  }
  return out;
}

/** Restore Purchases on another account (or a new install) moved the subscription: Plus follows it. */
// deno-lint-ignore no-explicit-any
async function transfer(admin: any, ev: any, sandbox: boolean): Promise<Response> {
  const ids = (xs: unknown) => (Array.isArray(xs) ? xs : []).filter((x): x is string => typeof x === 'string' && UUID.test(x));
  const from = ids(ev.transferred_from);
  const to = ids(ev.transferred_to)[0];
  if (!to) return new Response('ignored');
  // A sandbox restore moves nothing: what the old accounts hold may be a real purchase (copying it would give two
  // accounts Plus on one payment), and App Review doesn't need transfers.
  if (sandbox) {
    console.log('revenuecat: sandbox transfer ignored', { from, to });
    return new Response('sandbox: transfer ignored');
  }
  const time = (v: string | null | undefined) => (v ? new Date(v).getTime() : 0);
  // Reads are checked like writes: a failed one answers 500 so RevenueCat retries (every step is safe to repeat).
  // What is on file for the account(s) the purchase moved from: its Family Plus, and any App Store practice plan.
  // deno-lint-ignore no-explicit-any
  let moved: any = null;
  let oldPlans: { org_id: string }[] = [];
  if (from.length) {
    const { data, error: movedErr } = await admin.from('plus_subscribers').select('*').in('user_id', from).order('active_until', { ascending: false, nullsFirst: false }).limit(1).maybeSingle();
    if (movedErr) return new Response(movedErr.message, { status: 500 });
    moved = data;
    const { data: plans, error: plansErr } = await admin.from('practice_billing').select('org_id').eq('source', 'apple').in('apple_user_id', from);
    if (plansErr) return new Response(plansErr.message, { status: 500 });
    oldPlans = plans ?? [];
  }
  // Nothing of ours to move: the old account was deleted (its rows went with it), or the purchase was never under an
  // account of ours (made before an account existed; `from` is then no account id at all). Without more, the new
  // account paid and had nothing until its next renewal, while the app said its purchase was restored. So what the
  // new account holds is read from RevenueCat itself (null: it can't be, and things stay as they were before).
  let held: Awaited<ReturnType<typeof heldAtStore>> = null;
  if (!moved && !oldPlans.length) {
    try {
      held = await heldAtStore(to);
    } catch (e) {
      console.error('revenuecat transfer: could not read the new account from RevenueCat', e);
      return new Response('revenuecat read failed', { status: 500 });
    }
    // No account of ours on either end of what we know, and nothing read: as before, nothing to do.
    if (!from.length && !held?.plus && !held?.practice) return new Response('ignored');
  }
  // Family Plus: the old account's row, or (none on file) what RevenueCat has for the new account.
  const plus: { product_id: string | null; active_until: string | null; period_start: string | null } | null = moved
    ? { product_id: moved.product_id, active_until: moved.active_until, period_start: moved.period_start }
    : held?.plus
    ? { product_id: held.plus.product, active_until: new Date(held.plus.until).toISOString(), period_start: held.plus.since ? new Date(held.plus.since).toISOString() : null }
    : null;
  if (plus) {
    const { data: mine, error: mineErr } = await admin.from('plus_subscribers').select('active_until').eq('user_id', to).maybeSingle();
    if (mineErr) return new Response(mineErr.message, { status: 500 });
    // The new account keeps its own subscription if that one runs longer.
    if (time(plus.active_until) > time(mine?.active_until)) {
      const { error } = await admin.from('plus_subscribers').upsert({
        user_id: to, product_id: plus.product_id, active_until: plus.active_until, period_start: plus.period_start, updated_at: new Date().toISOString(),
      });
      // 23503: the new account was deleted (as on the main path). Nothing to move it to, but the old account's
      // subscription still goes and families are recomputed; anything else is retried (RevenueCat retries on 5xx).
      if (error && error.code !== '23503') return new Response(error.message, { status: 500 });
    }
  }
  if (moved) {
    const { error } = await admin.from('plus_subscribers').delete().in('user_id', from);
    if (error) return new Response(error.message, { status: 500 });
  }
  // A practice plan bought in the App Store moves too: to the practice the new account owns, if it has another.
  const carried = from.length ? await carryPracticePlan(admin, from, to) : null;
  if (carried) return new Response(carried, { status: 500 });
  // Nothing on file, and RevenueCat has a practice plan for the new account: it goes to the practice that account owns.
  if (held?.practice) {
    const restored = await restorePracticePlan(admin, to, held.practice);
    if (restored) return new Response(restored, { status: 500 });
  }
  // Whatever is still on the old account follows the purchase: its renewals now come for the new account, and would
  // otherwise find no practice.
  if (from.length) {
    const { error: billErr } = await admin.from('practice_billing').update({ apple_user_id: to, updated_at: new Date().toISOString() }).eq('source', 'apple').in('apple_user_id', from);
    if (billErr) return new Response(billErr.message, { status: 500 });
  }
  const failed = await recomputeFamilies(admin, [...from, to], from);
  return failed ? new Response(failed, { status: 500 }) : new Response('transferred');
}

/**
 * A transfer with no practice plan of ours to move: the plan RevenueCat has for the new account goes to the practice
 * that account owns, as its next renewal would have done, but now. Only for a practice with no plan running (a plan
 * paid another way, or set by an admin, is never replaced here), and only when this account isn't already on file as
 * paying for a practice. Returns an error to answer 500 with, or null.
 */
// deno-lint-ignore no-explicit-any
async function restorePracticePlan(admin: any, to: string, held: Held): Promise<string | null> {
  const { data: mine, error: mineErr } = await admin.from('practice_billing').select('org_id, status').eq('source', 'apple').eq('apple_user_id', to);
  if (mineErr) return mineErr.message;
  // deno-lint-ignore no-explicit-any
  if (((mine ?? []) as any[]).some((r) => r.status !== 'canceled')) return null;
  const { data: seats, error: seatsErr } = await admin.from('org_staff').select('org_id').eq('user_id', to).eq('role', 'owner').eq('status', 'active').order('created_at').limit(1);
  if (seatsErr) return seatsErr.message;
  const orgId = seats?.[0]?.org_id;
  if (!orgId) return null;
  const { data: org, error: orgErr } = await admin.from('organizations').select('plan, plan_until').eq('id', orgId).maybeSingle();
  if (orgErr) return orgErr.message;
  if (org?.plan && org.plan !== 'none' && org.plan_until && new Date(org.plan_until).getTime() > Date.now()) return null;
  const res = await practicePlan(admin, { type: 'INITIAL_PURCHASE', product_id: held.product, expiration_at_ms: held.until, purchased_at_ms: held.since ?? undefined, transaction_id: null }, to, PRACTICE_PRODUCTS[held.product], false, false);
  return res.status >= 500 ? await res.text() : null;
}

/**
 * What's left of the paid time on an App Store plan when it ends now: none, unless a Square subscription left behind by
 * a takeover whose cancel failed has charged for a period that is still running. Throws when Square can't say.
 */
async function endOfPaidTime(squareSubscriptionId: string | null | undefined, now: string): Promise<string> {
  if (!squareSubscriptionId) return now;
  const { subscription } = await sq(`/v2/subscriptions/${squareSubscriptionId}`);
  const paid = subscription?.charged_through_date ? paidThrough(subscription.charged_through_date) : null;
  return paid && new Date(paid).getTime() > Date.now() ? paid : now;
}

/**
 * A restore on another account: the practice plan goes to the practice that account owns. It stays where it is when
 * there's nowhere to take it, or the plan shouldn't move: the new account has no practice of its own (say a colleague
 * who keeps paying), it owns the practice already paying, or its practice is paid for by Square or for longer (as a new
 * account keeps its own subscription if that runs longer). Returns an error to answer 500 with (RevenueCat retries),
 * or null. Each step can run again: the move itself is one transaction, and its old row is what a retry looks for.
 */
// deno-lint-ignore no-explicit-any
async function carryPracticePlan(admin: any, from: string[], to: string): Promise<string | null> {
  const { data: paid, error: paidErr } = await admin.from('practice_billing').select('org_id, status, square_subscription_id').eq('source', 'apple').in('apple_user_id', from);
  if (paidErr) return paidErr.message;
  // deno-lint-ignore no-explicit-any
  const live = ((paid ?? []) as any[]).filter((r) => r.status !== 'canceled');
  if (!live.length) return null;
  const { data: seats, error: seatsErr } = await admin.from('org_staff').select('org_id').eq('user_id', to).eq('role', 'owner').eq('status', 'active').order('created_at');
  if (seatsErr) return seatsErr.message;
  const owned = ((seats ?? []) as { org_id: string }[]).map((s) => s.org_id);
  if (!owned.length || live.some((r) => owned.includes(r.org_id))) return null;
  const target = owned[0];
  const { data: orgs, error: orgsErr } = await admin.from('organizations').select('id, plan, plan_until').in('id', [...live.map((r) => r.org_id), target]);
  if (orgsErr) return orgsErr.message;
  const time = (v: string | null | undefined) => (v ? new Date(v).getTime() : 0);
  // deno-lint-ignore no-explicit-any
  const until = (id: string) => time(((orgs ?? []) as any[]).find((o) => o.id === id)?.plan_until);
  const now = Date.now();
  // Should one purchase be on more than one practice, the one with the most paid time moves; the rest stay on the buyer.
  const source = live.filter((r) => until(r.org_id) > now).sort((a, b) => until(b.org_id) - until(a.org_id) || String(a.org_id).localeCompare(String(b.org_id)))[0];
  if (!source) return null;
  // deno-lint-ignore no-explicit-any
  const mine = ((orgs ?? []) as any[]).find((o) => o.id === target);
  const { data: bill, error: billErr } = await admin.from('practice_billing').select('source').eq('org_id', target).maybeSingle();
  if (billErr) return billErr.message;
  const nowIso = new Date(now).toISOString();
  try {
    // Square owns a plan while its paid time runs, as with a new App Store purchase (practicePlan): noted for follow-up.
    if (bill?.source === 'square' && until(target) > now) {
      await editNote(admin, target, addNote('An App Store plan was moved to this practice\'s owner — check for double billing.', SQUARE_CANCEL_FAILED_NOTE), { updated_at: nowIso });
      return null;
    }
    if (mine?.plan && mine.plan !== 'none' && until(target) > until(source.org_id)) return null;
    // Taking over from a lapsed Square plan stops its renewal, as practicePlan does. If the cancel fails, its id stays and
    // a note asks for it to be cancelled in Square.
    let squareStopped = false;
    if (bill?.source === 'square') {
      try {
        await cancelSquareSubscription(admin, target);
        squareStopped = true;
      } catch (e) {
        console.error('cancel square on transfer', e);
        await editNote(admin, target, addNote(SQUARE_CANCEL_FAILED_NOTE));
      }
    }
    const oldEnds = await endOfPaidTime(source.square_subscription_id, nowIso);
    const { error } = await admin.rpc('move_apple_plan', {
      p_from_org: source.org_id, p_to_org: target, p_user: to, p_old_ends: oldEnds, p_square_stopped: squareStopped,
      p_stale_notes: [APPLE_PAST_DUE_NOTE, SQUARE_PAST_DUE_NOTE, REFUND_NOTE, ...(squareStopped ? [SQUARE_CANCEL_FAILED_NOTE] : [])],
    });
    if (error) return error.message;
  } catch (e) {
    console.error('revenuecat transfer: practice plan not moved', e);
    return e instanceof Error ? e.message : String((e as { message?: string })?.message ?? e);
  }
  return null;
}

// deno-lint-ignore no-explicit-any
async function practicePlan(admin: any, ev: any, userId: string, p: { plan: 'solo' | 'practice'; period: 'monthly' | 'quarterly' }, refunded: boolean, sandbox = false) {
  // Every read and write is checked: a failure returns 500 so RevenueCat retries, and each step is safe to repeat.
  const fail = (e: { message: string }) => new Response(e.message, { status: 500 });
  // A sandbox event only starts a plan or moves it to a later date (see the top): no ending, failed renewal or refund,
  // and none without an expiration. A plain cancellation (it runs to its date) is let through for the buyer's own
  // plan below.
  const sandboxCancel = sandbox && ev.type === 'CANCELLATION' && !refunded;
  if (sandbox && !sandboxCancel && (!ACTIVE.has(ev.type) || !ev.expiration_at_ms)) return new Response('sandbox: only adds time');
  // A note change (editNote throws) as an error to answer with, like the other writes here.
  const noteError = (f: () => Promise<void>) => f().then(() => null, (e) => ({ message: e instanceof Error ? e.message : String(e?.message ?? e) }));
  // A subscription already paying for a practice keeps paying for that one: its renewals, failed renewals,
  // cancellation and expiration follow the practice whose App Store plan this buyer pays, even once they are no
  // longer its owner (another member was made owner and they were demoted, or they were removed from the practice) —
  // Apple keeps charging them for it. Only a live plan counts: one that has ended ('canceled') no longer pays for
  // anything, so a lapsed buyer resubscribing (RevenueCat sends that as a RENEWAL) goes, like a new purchase, by the
  // practice they own now. Only events that start or renew a plan leave ended plans out: an ending (expiration,
  // cancellation, refund, failed renewal) still finds a plan it already ended, so a retry or a repeat of it lands on
  // the same practice rather than on one the buyer owns now; it prefers a live plan. A reversed refund brings back
  // the purchase whose refund ended that plan, so it looks at ended plans first. A new purchase, or a buyer with no
  // such plan, goes by the owner seat.
  let orgId: string | undefined;
  if (ev.type !== 'INITIAL_PURCHASE' && ev.type !== 'NON_RENEWING_PURCHASE') {
    const { data: paid, error: paidErr } = await admin.from('practice_billing').select('org_id, status, plan, period, updated_at').eq('source', 'apple').eq('apple_user_id', userId);
    if (paidErr) return fail(paidErr);
    const reversal = ev.type === 'REFUND_REVERSED';
    const starts = ACTIVE.has(ev.type) && !reversal;
    const time = (v: string | null | undefined) => (v ? new Date(v).getTime() : 0);
    // An ending may only find a plan that ended during this subscription's current period (it was ended at or after
    // the period this event belongs to began, as when it is a retry or a repeat of the event that ended it). A plan
    // that ended before then was another, earlier subscription's: this one (e.g. a lapsed buyer's resubscription) never
    // paid for it, so its failed renewal or expiration must not touch that practice. Without the period's start
    // (purchased_at_ms) nothing shows the two are the same subscription, so an ended plan isn't used.
    const periodStart = Number(ev.purchased_at_ms) || 0;
    const sameSubscription = (r: { updated_at?: string | null }) => periodStart > 0 && time(r.updated_at) >= periodStart;
    // deno-lint-ignore no-explicit-any
    const rows = ((paid ?? []) as any[]).filter((r) => r.status !== 'canceled' || reversal || (!starts && sameSubscription(r)));
    // Should a buyer's subscription be on more than one practice, one is chosen the same way every time: an ended plan
    // first for a reversed refund and a live one first otherwise, then the one on this event's plan and period, then
    // the newest.
    const rank = (r: { status: string; plan: string | null; period: string | null }) =>
      ((r.status === 'canceled') === reversal ? 2 : 0) + (r.plan === p.plan && r.period === p.period ? 1 : 0);
    rows.sort((a, b) => rank(b) - rank(a) || time(b.updated_at) - time(a.updated_at) || String(a.org_id).localeCompare(String(b.org_id)));
    if (rows.length > 1) console.error('revenuecat: one App Store buyer pays for more than one practice', userId, rows.map((r) => r.org_id));
    orgId = rows[0]?.org_id;
  }
  if (!orgId) {
    const { data: staff, error: staffErr } = await admin.from('org_staff').select('org_id').eq('user_id', userId).eq('role', 'owner').eq('status', 'active').order('created_at').limit(1);
    if (staffErr) return fail(staffErr);
    orgId = staff?.[0]?.org_id;
  }
  if (!orgId) return new Response('no practice', { status: 200 });
  const now = new Date().toISOString();
  const { data: bill, error: billErr } = await admin.from('practice_billing').select('source, status, square_subscription_id, apple_user_id, plan, period, purchased_at').eq('org_id', orgId).maybeSingle();
  if (billErr) return fail(billErr);
  // A practice already renewing on Square keeps that; the App Store purchase is logged for follow-up.
  const { data: orgNow, error: orgErr } = await admin.from('organizations').select('plan_until').eq('id', orgId).maybeSingle();
  if (orgErr) return fail(orgErr);
  if (sandbox) {
    // A sandbox purchase only ever gives a plan to a practice without one: the write below replaces the whole plan
    // (tier, payer, status), so a practice with a running plan (paid, or set by an admin), a Square row, or another
    // payer's App Store row is left as it is. A lapsed App Store row of this same buyer (e.g. their own sandbox plan
    // renewing) may be renewed. The buyer's own App Store row on this same plan and period may also be moved to a
    // later date (their sandbox plan renewing before it ends) or set to cancel at its date, never changed in tier or
    // cut short. Logged, and 200 so RevenueCat doesn't retry.
    const untilMs = orgNow?.plan_until ? new Date(orgNow.plan_until).getTime() : 0;
    const running = untilMs > Date.now();
    const mine = !!bill && bill.source === 'apple' && bill.apple_user_id === userId;
    const otherRow = !!bill && bill.status !== 'canceled' && !mine;
    const samePlan = mine && bill.plan === p.plan && bill.period === p.period && bill.status !== 'canceled';
    // A cancellation (or its undoing) is about the subscription on file only when it ends when that plan does: one of
    // another subscription (e.g. a TestFlight one, in minutes, of a buyer with a real plan) is left alone.
    const onFile = !!ev.expiration_at_ms && Math.abs(ev.expiration_at_ms - untilMs) <= SANDBOX_MATCH_MS;
    const allowed = sandboxCancel
      ? samePlan && running && onFile
      : ev.type === 'UNCANCELLATION' && samePlan && running
      ? bill.status === 'canceling' && ev.expiration_at_ms >= untilMs - SANDBOX_MATCH_MS
      : bill?.source !== 'square' && !otherRow && (!running || (samePlan && ev.expiration_at_ms > untilMs));
    if (!allowed) {
      console.log('revenuecat: sandbox practice purchase not applied, the practice has a plan', { org_id: orgId, user_id: userId, product_id: ev.product_id, transaction_id: ev.transaction_id ?? null });
      return new Response('sandbox: practice already has a plan');
    }
  }
  if (ev.type === 'REFUND_REVERSED') {
    // A reversed refund is no new purchase: it never moves a practice off Square (or flags double billing), and never
    // cuts short time already paid through (e.g. a newer purchase).
    if (bill?.source === 'square') return new Response('square owns this plan');
    if (orgNow?.plan_until && new Date(orgNow.plan_until).getTime() >= ev.expiration_at_ms) return new Response('already paid through');
  }
  // Square only "owns" the plan while its paid time is still running. Once that has lapsed (e.g. a failed renewal),
  // an App Store purchase takes over — and the Square subscription is stopped so the card isn't charged as well.
  const squarePaid = bill?.source === 'square' && !!orgNow?.plan_until && new Date(orgNow.plan_until).getTime() > Date.now();
  if (squarePaid && ACTIVE.has(ev.type)) {
    // Next to any other (e.g. an admin's) note, never in its place; a renewal of the same product doesn't add it twice.
    // It takes the place of "cancel it in Square": an earlier attempt at a takeover may have written that before its
    // record failed to save, and Square has since been paid, so the practice never moved.
    const error = await noteError(() => editNote(admin, orgId, addNote(`Also bought ${ev.new_product_id ?? ev.product_id} in the App Store — check for double billing.`, SQUARE_CANCEL_FAILED_NOTE), { updated_at: now }));
    if (error) return fail(error);
    return new Response('square active');
  }
  // Taking over from Square: stop the Square renewal. Only once it is stopped (cancelled now, or already canceled or
  // canceling, or none on file) is square_subscription_id forgotten; if the cancel fails, the id stays so the
  // subscription can still be found, and a note asks for it to be cancelled in Square.
  let squareNote = false;
  let squareStopped = false;
  if (bill?.source === 'square' && ACTIVE.has(ev.type)) {
    try {
      await cancelSquareSubscription(admin, orgId);
      squareStopped = true;
    } catch (e) {
      console.error('cancel square on apple takeover', e);
      squareNote = true;
    }
  }
  // Once a practice has moved to Square, later App Store cancellations/expirations don't touch its plan.
  if (bill?.source === 'square' && !ACTIVE.has(ev.type)) return new Response('square owns this plan');
  const until = ev.expiration_at_ms ? new Date(ev.expiration_at_ms).toISOString() : null;
  const base = { org_id: orgId, source: 'apple', apple_user_id: userId, plan: p.plan, period: p.period, updated_at: now };
  if (ACTIVE.has(ev.type)) {
    // practice_billing first: until it says 'apple', a retry still takes over from Square (organizations is only
    // updated after), so a failure part-way never leaves the plan on Square with App Store renewals ignored.
    // Other notes (an admin's double-billing note, "confirm who pays", a failed Square cancel) stay until resolved.
    // "Cancel it in Square" is written first, next to any other note: once the row says 'apple' a retry no longer tries
    // the Square cancel, so a note written after it would be lost for good if that write failed.
    if (squareNote) {
      const error = await noteError(() => editNote(admin, orgId, addNote(SQUARE_CANCEL_FAILED_NOTE)));
      if (error) return fail(error);
    }
    const { error: upErr } = await admin.from('practice_billing').upsert({
      // A reversed refund takes back an old payment: no new one is recorded.
      ...base, status: 'active', ...(ev.type === 'REFUND_REVERSED' ? {} : { last_payment_at: now, ...(ev.purchased_at_ms ? { purchased_at: new Date(ev.purchased_at_ms).toISOString() } : {}) }),
      ...(squareStopped ? { square_subscription_id: null } : {}),
    });
    if (upErr) return fail(upErr);
    // The row is the App Store's now, so a failed Square renewal's note is stale (square-webhook only notes one on a
    // Square row), also on a retry of this event whose row is already 'apple'; a refund's is stale once the App Store
    // plan is paid again (e.g. the refund was reversed). "Cancel it in Square" is stale once the subscription is
    // stopped: e.g. a retry whose cancel worked after an earlier attempt noted it and then failed to save the record.
    const squareGone = squareStopped || (bill?.source === 'apple' && !bill.square_subscription_id);
    const stale = [APPLE_PAST_DUE_NOTE, SQUARE_PAST_DUE_NOTE, REFUND_NOTE, ...(squareGone ? [SQUARE_CANCEL_FAILED_NOTE] : [])];
    const noteErr = await noteError(() => editNote(admin, orgId, withoutNotes(...stale)));
    if (noteErr) return fail(noteErr);
    const { error } = await admin.from('organizations').update({ plan: p.plan, plan_until: until, billing_period: p.period }).eq('id', orgId);
    if (error) return fail(error);
  } else if (refunded || ENDED.has(ev.type)) {
    // A late ending (a retried expiration, a refund of an older purchase) never ends a period bought since: nothing else
    // would put the plan back until the next renewal, and its families would lose what it sponsors.
    if (ev.purchased_at_ms && bill?.purchased_at && new Date(bill.purchased_at).getTime() > ev.purchased_at_ms) return new Response('a newer purchase is on file');
    // The App Store time ends now, but never time Square has been paid for: a Square subscription left behind by a
    // takeover whose cancel failed may have charged for a period that is still running.
    let endAt = now;
    try {
      endAt = await endOfPaidTime(bill?.square_subscription_id, now);
    } catch (e) {
      console.error('square paid-through on apple end', e);
      return new Response('square lookup failed', { status: 500 });
    }
    const { error: upErr } = await admin.from('practice_billing').upsert({ ...base, status: 'canceled' });
    if (upErr) return fail(upErr);
    if (refunded) {
      // Next to any other (e.g. "cancel it in Square") note, never in its place.
      const error = await noteError(() => editNote(admin, orgId, addNote(REFUND_NOTE)));
      if (error) return fail(error);
    }
    const { error } = await admin.from('organizations').update({ plan_until: endAt }).eq('id', orgId);
    if (error) return fail(error);
  } else if (ev.type === 'CANCELLATION') {
    // A late or retried cancellation of a plan that has already ended (its EXPIRATION came first) doesn't reopen it:
    // 'canceling' would read as live, and a later subscription of the buyer's could land on this practice.
    if (bill?.status === 'canceled') return new Response('ignored: already ended');
    const { error } = await admin.from('practice_billing').upsert({ ...base, status: 'canceling' }); // runs to the expiration date
    if (error) return fail(error);
  } else if (ev.type === 'BILLING_ISSUE') {
    // A late or retried one, after the plan ended, doesn't reopen it.
    if (bill?.status === 'canceled') return new Response('ignored: already ended');
    const { error: upErr } = await admin.from('practice_billing').upsert({ ...base, status: 'past_due' });
    if (upErr) return fail(upErr);
    // Next to any other (e.g. an admin's) note, never in its place.
    const error = await noteError(() => editNote(admin, orgId, addNote(APPLE_PAST_DUE_NOTE)));
    if (error) return fail(error);
  } else {
    return new Response('ignored');
  }
  return new Response('ok');
}
