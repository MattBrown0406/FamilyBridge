// Square billing for practice plans (paid on the web, auto-renewing).
// Flow: a hosted Square Payment Link charges the first period → finalizeCheckout() verifies the payment, turns the
// plan on for one period, saves the card and starts a Square subscription from the next period → square-webhook
// extends the plan on every renewal and records failures and cancellations.
// Secrets: SQUARE_ACCESS_TOKEN (required), SQUARE_ENVIRONMENT = 'sandbox' to test (default production).
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';
import { esc, sendEach } from './email.ts';

// Cut text by characters (code points, as Postgres char_length counts them), never through an emoji: a cut by
// UTF-16 units can leave half a surrogate pair, which fails length checks and isn't valid text to send on.
// The raw string is sliced first (n code points are at most 2n code units), so a huge field isn't spread whole.
const cut = (s: string, n: number) => (s.length <= n ? s : Array.from(s.slice(0, 2 * n)).slice(0, n).join(''));

export type Plan = 'solo' | 'practice' | 'organization';
export type Period = 'monthly' | 'quarterly' | 'annual';
type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

export const PLANS: Plan[] = ['solo', 'practice', 'organization'];
export const PERIODS: Period[] = ['monthly', 'quarterly', 'annual'];
export const PERIOD_MONTHS: Record<Period, number> = { monthly: 1, quarterly: 3, annual: 12 };
/** Price per period in cents. Matches the app (src/types.ts PLAN_PRICES) and familybridgeapp.com/for-providers. */
export const PLAN_CENTS: Record<Plan, Record<Period, number>> = {
  solo: { monthly: 14900, quarterly: 42499, annual: 152000 },
  practice: { monthly: 39900, quarterly: 113700, annual: 407000 },
  organization: { monthly: 149900, quarterly: 427200, annual: 1529000 },
};
const PLAN_NAMES: Record<Plan, string> = { solo: 'Solo', practice: 'Practice', organization: 'Organization' };
const PERIOD_NAMES: Record<Period, string> = { monthly: 'Monthly', quarterly: 'Quarterly', annual: 'Annual' };
const CADENCE: Record<Period, string> = { monthly: 'MONTHLY', quarterly: 'QUARTERLY', annual: 'ANNUAL' };

export const isPlan = (v: unknown): v is Plan => PLANS.includes(v as Plan);
export const isPeriod = (v: unknown): v is Period => PERIODS.includes(v as Period);
export const squareConfigured = () => !!Deno.env.get('SQUARE_ACCESS_TOKEN');

const BASE = () => (Deno.env.get('SQUARE_ENVIRONMENT') === 'sandbox' ? 'https://connect.squareupsandbox.com' : 'https://connect.squareup.com');

export class SquareError extends Error {
  constructor(message: string, readonly detail?: unknown) {
    super(message);
  }
}

/**
 * Square answered 5xx (it may or may not have done what was asked: a create may have gone through) or 429 (rate
 * limited: try again later). Not a SquareError, so callers treat it like a timeout (retry later), never as Square's
 * refusal. Other 4xx stay SquareError.
 */
export class SquareUnavailableError extends Error {
  constructor(readonly status: number, readonly detail?: unknown) {
    super(`Square answered ${status}`);
  }
}

/** The practice's billing moved to another Square subscription while it was being cancelled (cancelSquareSubscription). */
export class BillingChangedError extends Error {
  constructor() {
    super('Billing changed while cancelling.');
  }
}

/** A Square call that hasn't answered by then is given up (it throws, like a network failure), so it can't hold up a run. */
const SQUARE_TIMEOUT_MS = 15_000;

/** Call the Square API; throws SquareError with Square's own message on failure (and a plain error on a timeout). */
export async function sq(path: string, init: { method?: string; body?: unknown } = {}): Promise<Row> {
  const token = Deno.env.get('SQUARE_ACCESS_TOKEN');
  if (!token) throw new SquareError('Square is not set up yet.');
  const res = await fetch(BASE() + path, {
    method: init.method ?? (init.body ? 'POST' : 'GET'),
    headers: { 'Square-Version': '2024-01-18', Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: init.body ? JSON.stringify(init.body) : undefined,
    signal: AbortSignal.timeout(SQUARE_TIMEOUT_MS),
  });
  // An unreadable answer is only taken as empty on a refusal. A 2xx whose body can't be read may have created
  // something: thrown as a plain error (outcome unknown), never as an empty success.
  const json = await res.json().catch((e) => {
    if (res.ok) throw new Error(`Square answered ${res.status} but its reply couldn't be read: ${e instanceof Error ? e.message : String(e)}`);
    return {};
  });
  if (res.status >= 500 || res.status === 429) throw new SquareUnavailableError(res.status, json.errors);
  if (!res.ok || json.errors?.length) throw new SquareError(`Square: ${json.errors?.[0]?.detail ?? res.statusText}`, json.errors);
  return json;
}

/** `months` after `from` (or after now, whichever is later). */
export function addMonths(from: Date | string | null | undefined, months: number): Date {
  const d = new Date(Math.max(from ? new Date(from).getTime() : 0, Date.now()));
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  // Jan 31 + 1 month is Feb 28/29, not Mar 3.
  d.setUTCDate(Math.min(day, new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate()));
  return d;
}
const ymd = (d: Date) => d.toISOString().slice(0, 10);
const DAY_MS = 864e5;
/**
 * The plan_until for a paid period whose renewal is first charged on `start` (the subscription's start_date): as
 * paidThrough gives a renewal, through that charge day plus one more. Square charges on start_date in the seller's time
 * zone, which can be hours after `start` itself, so a plan ending at `start` would lapse (and its families lose
 * sponsored Plus) until the payment lands.
 */
const firstPeriodUntil = (start: Date) => new Date(paidThrough(ymd(new Date(start.getTime() - DAY_MS))));
/** The renewal's start for a plan_until written by firstPeriodUntil (one written before it is its own start). */
const renewalStartOf = (planUntil: string) => {
  const d = new Date(planUntil);
  return d.toISOString().endsWith('T23:59:59.000Z') ? new Date(Date.parse(`${ymd(new Date(d.getTime() - DAY_MS))}T00:00:00Z`)) : d;
};

/** Unused paid time on the current plan, converted to time on the new plan at its price. */
function carryOverMs(org: Row | null, plan: Plan, period: Period): number {
  if (!org || !isPlan(org.plan) || !org.plan_until) return 0;
  const left = new Date(org.plan_until).getTime() - Date.now();
  if (left <= 0) return 0;
  const oldPeriod: Period = isPeriod(org.billing_period) ? org.billing_period : 'monthly';
  const perMs = (p: Plan, per: Period) => PLAN_CENTS[p][per] / (PERIOD_MONTHS[per] * 30.4375 * 864e5);
  return Math.floor((left * perMs(org.plan, oldPeriod)) / perMs(plan, period));
}

let locationCache: string | null = null;
export async function locationId(): Promise<string> {
  if (locationCache) return locationCache;
  const { locations = [] } = await sq('/v2/locations');
  const loc = locations.find((l: Row) => l.status === 'ACTIVE') ?? locations[0];
  if (!loc) throw new SquareError('Square: no business location found.');
  return (locationCache = loc.id);
}

async function readVariation(db: SupabaseClient, plan: Plan, period: Period): Promise<Row | null> {
  const { data, error } = await db.from('square_plan_variations').select('variation_id, amount_cents').eq('plan', plan).eq('period', period).maybeSingle();
  // A failed read is not "none yet": creating one now would leave a duplicate plan in the Square catalog.
  if (error) throw new SquareError('Could not reach billing. Please try again.', error);
  return data;
}

/** The saved variation for a plan × period at today's price, or null if there is none yet. Never creates one. */
export async function knownVariation(db: SupabaseClient, plan: Plan, period: Period): Promise<string | null> {
  const known = await readVariation(db, plan, period);
  return known && known.amount_cents === PLAN_CENTS[plan][period] ? known.variation_id : null;
}

/**
 * The Square subscription-plan variation for a plan × period, created in the Square catalog on first use.
 * If the price changes, a new variation is created (existing subscribers keep theirs). When two calls create one at
 * once, the first saved wins and both use it (the other's catalog object is left unused).
 */
export async function ensureVariation(db: SupabaseClient, plan: Plan, period: Period): Promise<string> {
  const cents = PLAN_CENTS[plan][period];
  const known = await readVariation(db, plan, period);
  if (known && known.amount_cents === cents) return known.variation_id;

  const { object: planObj } = await sq('/v2/catalog/object', {
    body: {
      idempotency_key: crypto.randomUUID(),
      object: { type: 'SUBSCRIPTION_PLAN', id: '#plan', subscription_plan_data: { name: `FamilyBridge ${PLAN_NAMES[plan]}` } },
    },
  });
  const { object: variation } = await sq('/v2/catalog/object', {
    body: {
      idempotency_key: crypto.randomUUID(),
      object: {
        type: 'SUBSCRIPTION_PLAN_VARIATION',
        id: '#variation',
        subscription_plan_variation_data: {
          name: `FamilyBridge ${PLAN_NAMES[plan]} · ${PERIOD_NAMES[period]}`,
          subscription_plan_id: planObj.id,
          phases: [{ ordinal: 0, cadence: CADENCE[period], pricing: { type: 'STATIC', price_money: { amount: cents, currency: 'USD' } } }],
        },
      },
    },
  });
  // Saved only over what was read (insert when there was none, else a compare-and-set on the old id), so a call that
  // lost a race never points the plan at its own variation.
  const save = known
    ? db.from('square_plan_variations').update({ amount_cents: cents, variation_id: variation.id }).eq('plan', plan).eq('period', period).eq('variation_id', known.variation_id).select('variation_id')
    : db.from('square_plan_variations').insert({ plan, period, amount_cents: cents, variation_id: variation.id }).select('variation_id');
  const { data: saved, error: saveError } = await save;
  if (!saveError && saved?.length) return variation.id;
  if (saveError && saveError.code !== '23505') {
    // The variation exists in Square and works; not saving it only means the next call makes another one.
    console.error('square: could not save the new plan variation', variation.id, saveError.message);
    return variation.id;
  }
  // Another call saved one first: use that one.
  const winner = await readVariation(db, plan, period).catch(() => null);
  return winner && winner.amount_cents === cents ? winner.variation_id : variation.id;
}

/** Start a hosted checkout for the first period. Returns the Square URL the owner pays at. */
export async function createCheckout(db: SupabaseClient, o: { orgId: string; orgName: string; plan: Plan; period: Period; email: string | null; userId: string; returnUrl: string }) {
  const cents = PLAN_CENTS[o.plan][o.period];
  const { data: checkout, error } = await db
    .from('practice_checkouts')
    .insert({ org_id: o.orgId, plan: o.plan, period: o.period, amount_cents: cents, created_by: o.userId })
    .select('id')
    .single();
  if (error) throw error;
  const sep = o.returnUrl.includes('?') ? '&' : '?';
  const location = await locationId();
  const linkBody = (withEmail: boolean) => ({
      idempotency_key: withEmail ? checkout.id : `${checkout.id}-noemail`,
      quick_pay: {
        name: cut(`FamilyBridge ${PLAN_NAMES[o.plan]} plan — ${PERIOD_NAMES[o.period].toLowerCase()} (${o.orgName})`, 255),
        price_money: { amount: cents, currency: 'USD' },
        location_id: location,
      },
      pre_populated_data: withEmail && o.email ? { buyer_email: o.email } : undefined,
      checkout_options: {
        ask_for_shipping_address: false,
        redirect_url: `${o.returnUrl}${sep}checkout=${checkout.id}`,
        // No wallets: Square's Cards API can't save a card from an Apple Pay or Google Pay payment, so a plan paid that
        // way could never renew (saveRenewal). Every plan here renews.
        accepted_payment_methods: { apple_pay: false, google_pay: false },
      },
      payment_note: `FamilyBridge ${o.plan} ${o.period} · practice ${o.orgId} · checkout ${checkout.id}`,
  });
  // Pre-fill the owner's email; if Square rejects it, let them type it at checkout instead.
  const { payment_link: link } = await sq('/v2/online-checkout/payment-links', { body: linkBody(!!o.email) }).catch((e) => {
    if (o.email && e instanceof SquareError && /email/i.test(e.message)) return sq('/v2/online-checkout/payment-links', { body: linkBody(false) });
    throw e;
  });
  // Without the order id the paid checkout can't be matched to this practice later, so don't hand out the link.
  await db.from('practice_checkouts').update({ square_order_id: link.order_id, square_payment_link_id: link.id }).eq('id', checkout.id).throwOnError();
  return { id: checkout.id as string, url: link.url as string };
}

export type FinalizeResult = { ok: true; plan: Plan; period: Period; until: string; renews: boolean } | { ok: false; pending?: boolean; error: string };

/** A claimed checkout whose renewal record isn't saved yet is left to the call that claimed it for this long. */
const FINISHING_MS = 2 * 60e3;
/**
 * After that, a retry finishes it (Square retries a webhook for up to 3 days). Later than this nothing is redone.
 * Square publishes no retention period for idempotency keys, so a retry never relies on them: it looks up a
 * subscription the first attempt may have made before creating one (findCheckoutSubscription).
 */
const RESUME_MS = 3 * 864e5;
/** Leeway between our clock and Square's when matching a subscription to the moment a checkout was claimed. */
const CLOCK_SKEW_MS = 10 * 60e3;

const BILL_FIELDS = 'source, plan, period, square_subscription_id, last_payment_at';
/**
 * Whether this checkout's renewal record is saved: written after its claim (last_payment_at at that moment), as a
 * Square record for its plan and period. Anything else (an App Store row, another plan, nothing saved since the claim)
 * leaves it unfinished; a retry then finds and reuses what it already made in Square, so a false "unfinished" is
 * harmless while a false "saved" would leave a subscription charging untracked.
 */
function renewalRecorded(c: Row, bill: Row | null): boolean {
  if (!c.completed_at || !bill?.last_payment_at) return false;
  return new Date(bill.last_payment_at).getTime() >= new Date(c.completed_at).getTime() && bill.source === 'square' && bill.plan === c.plan && bill.period === c.period;
}

/**
 * The practice's latest paid checkout still has no renewal record (and is recent enough to be finished by a retry).
 * A new checkout waits for it: paying again would charge twice, and its record would hide the unfinished one's.
 */
export async function unfinishedCheckout(db: SupabaseClient, orgId: string): Promise<boolean> {
  const { data: rows, error } = await db.from('practice_checkouts').select('id, plan, period, completed_at').eq('org_id', orgId).eq('status', 'paid')
    .gt('completed_at', new Date(Date.now() - RESUME_MS).toISOString()).order('completed_at', { ascending: false }).limit(1);
  if (error) throw error;
  const c = rows?.[0];
  if (!c) return false;
  const { data: bill, error: billError } = await db.from('practice_billing').select(BILL_FIELDS).eq('org_id', orgId).maybeSingle();
  if (billError) throw billError;
  return !renewalRecorded(c, bill);
}

/**
 * Turn a paid checkout into an active plan. Idempotent — safe to call from the return page and the webhook.
 * Look up by checkout id or by Square order id. Throws when a read or write fails, so the webhook returns 500 and
 * Square sends the event again; a checkout whose plan was turned on but whose renewal record wasn't saved is finished
 * by a later call (the plan itself is not extended twice).
 */
// `settle` (settlePaidCheckouts): a superseded checkout that could only be flagged for an admin (its stray subscription
// not found or not cancelled) reads as pending, not done, so the practice isn't deleted with the note.
export async function finalizeCheckout(db: SupabaseClient, by: { checkoutId?: string; orderId?: string; paymentId?: string; settle?: boolean }): Promise<FinalizeResult> {
  const q = db.from('practice_checkouts').select('*');
  const { data: c, error: readError } = await (by.checkoutId ? q.eq('id', by.checkoutId) : q.eq('square_order_id', by.orderId!)).maybeSingle();
  if (readError) throw readError;
  if (!c) return { ok: false, error: 'Checkout not found.' };
  const plan = c.plan as Plan, period = c.period as Period;
  if (c.status === 'paid') {
    const { data: org, error: orgError } = await db.from('organizations').select('name, plan_until').eq('id', c.org_id).single();
    if (orgError) throw orgError;
    const { data: bill, error: billError } = await db.from('practice_billing').select(BILL_FIELDS).eq('org_id', c.org_id).maybeSingle();
    if (billError) throw billError;
    const done = { ok: true as const, plan, period, until: org?.plan_until, renews: !!bill?.square_subscription_id };
    const age = Date.now() - (c.completed_at ? new Date(c.completed_at).getTime() : 0);
    // Claimed, but the plan was never turned on: the call that claimed it stopped between the two (it was cut off, or
    // its release failed), so the practice paid and has nothing for it. Nothing was made in Square either (the renewal
    // comes after the plan), so the plan step and the renewal are done now as on a first run, whatever the checkout's
    // age. Only where the checkout records its plan step (plan_applied_at, 20261202000700): without the column a paid
    // checkout reads as before.
    // And only for a claim that carries its mark (claimMark): an empty plan_applied_at alone proves nothing. Functions
    // from before the column write the plan without recording it, so a checkout they finished on a database that has
    // the column (the migration applied before these functions were deployed) looks the same as one cut off, and
    // redoing its plan step would hand out a second period for one payment. Their claims carry no mark, so such a
    // checkout reads as it did to them. The mark and the empty plan step are the whole test: a marked claim never
    // writes its plan unrecorded (applyPlan), and a renewal record saved since the claim proves nothing here (on the
    // same plan it may be a later checkout's, or a renewal of the subscription the practice already had).
    if (c.completed_at && 'plan_applied_at' in c && !c.plan_applied_at && c.renewal_start) {
      // The call that claimed it may still be working.
      if (age < FINISHING_MS) return { ok: false, pending: true, error: 'Still finishing this checkout.' };
      const pay = await completedPayment(c, by.paymentId);
      if (!pay.ok) return pay;
      const variationId = await ensureVariation(db, plan, period); // a failure throws before anything is changed
      const step = await applyPlan(db, c, c.completed_at);
      // Another call got there at the same moment (it sets up the renewal), or the claim is no longer this one.
      if (step === 'lost' || step.already) return { ok: false, pending: true, error: 'Still finishing this checkout.' };
      return saveRenewal(db, c, step.org, pay.payment, pay.paymentId, step.until, variationId);
    }
    if (!c.completed_at || age > RESUME_MS) return done;
    // A later checkout for this practice has been paid since (e.g. both were opened at once): redoing this one would
    // overwrite its record. Checked before this one's own record, because on the same plan the later record reads as
    // this one's too. Once the later record is saved, a subscription this one made before its own record was lost is
    // told apart from the later one's (which is on practice_billing) and stopped, so it can't keep charging.
    const { data: later, error: laterError } = await db.from('practice_checkouts').select('id, plan, period, completed_at').eq('org_id', c.org_id).eq('status', 'paid')
      .gt('completed_at', c.completed_at).order('completed_at', { ascending: false }).limit(1);
    if (laterError) throw laterError;
    if (later?.length) {
      if (renewalRecorded(later[0], bill)) {
        const stopped = await stopSuperseded(db, c, later[0], by.paymentId);
        return stopped || !by.settle ? done : { ok: false, pending: true, error: 'A replaced checkout still needs an admin.' };
      }
      // Bounded: past RESUME_MS this checkout reads as done above.
      return renewalRecorded(c, bill) ? done : { ok: false, pending: true, error: 'Still finishing this checkout.' };
    }
    if (renewalRecorded(c, bill)) return done;
    // The plan is on but the renewal record isn't saved: the call that claimed the checkout (or the one that turned
    // its plan on later, after a first call was cut off) may still be working.
    const sinceApplied = c.plan_applied_at ? Date.now() - new Date(c.plan_applied_at).getTime() : age;
    if (Math.min(age, sinceApplied) < FINISHING_MS) return { ok: false, pending: true, error: 'Still finishing this checkout.' };
    // That call failed after turning the plan on: set up the renewal, reusing a subscription it already made in
    // Square, and save it, without extending the plan again.
    const pay = await completedPayment(c, by.paymentId);
    if (!pay.ok) return pay;
    const variationId = await ensureVariation(db, plan, period); // a failure throws before anything is changed
    // The renewal starts where the first call set it: as the checkout recorded it, or (a checkout from before it did)
    // worked back from plan_until, which carries a day's grace past that start.
    // (Recorded with the plan step: before it, renewal_start is only the claim's mark.)
    const until = c.plan_applied_at && c.renewal_start ? new Date(c.renewal_start) : org?.plan_until ? renewalStartOf(org.plan_until) : addMonths(null, PERIOD_MONTHS[period]);
    return saveRenewal(db, c, org, pay.payment, pay.paymentId, until, variationId, true);
  }
  if (!c.square_order_id) return { ok: false, error: 'Checkout was never opened.' };

  const pay = await completedPayment(c, by.paymentId);
  if (!pay.ok) return pay;
  // The renewal's plan variation, read before anything is claimed or changed: if it can't be read, this throws and the
  // call is retried, rather than saveRenewal taking the failure as "renewal couldn't be set up" and saving the plan as
  // manual. A missing one is created only by the call that wins the claim (below), so two calls don't both make one.
  let variationId = await knownVariation(db, plan, period);

  // Claim the checkout first so a concurrent call (return page + webhook) can't activate twice.
  const claimedAt = new Date().toISOString();
  // The claim's mark, on a database whose checkouts record their plan step: renewal_start is set with the claim (one
  // period from now, where the renewal starts unless the plan step works out otherwise; that step then writes the real
  // one). It says "claimed by a call that records its plan step", so a later call that finds plan_applied_at empty can
  // tell a claim that was cut off (marked: redo its plan step) from a checkout finished by functions from before the
  // column (never marked: leave it). Not on a checkout whose plan step is already recorded (its answer was lost and
  // the claim given back): that renewal_start is the real one and stays; the claim then only goes through while that is
  // still so, and is tried again otherwise.
  const mark = 'plan_applied_at' in c && 'renewal_start' in c && !c.plan_applied_at ? claimMark(period) : null;
  let claim = db.from('practice_checkouts').update({ status: 'paid', completed_at: claimedAt, ...(mark ? { renewal_start: mark } : {}) }).eq('id', c.id).eq('status', 'pending');
  if (mark) claim = claim.is('plan_applied_at', null);
  const { data: claimed, error: claimError } = await claim.select('id');
  if (claimError) throw claimError;
  if (!claimed?.length) return finalizeCheckout(db, { checkoutId: c.id });
  c.completed_at = claimedAt;

  // Release the claim so the return page or webhook can retry.
  const release = async (e: unknown) => {
    // The mark this call wrote goes back with its claim, in the one statement: left on a checkout nobody holds, it
    // would make a later claim by functions that record nothing read as "cut off". Only while no plan step is recorded:
    // once it is (its answer was lost), renewal_start is the real one, and the claim alone is given back below. If this
    // fails the claim stays, mark and all, and a later call finishes it.
    if (mark) {
      const { data: freed, error } = await db.from('practice_checkouts').update({ status: 'pending', completed_at: null, renewal_start: null }).eq('id', c.id).is('plan_applied_at', null).select('id');
      if (error) console.error('finalizeCheckout: release claim', c.id, error);
      if (error || freed?.length) throw e;
    }
    const { error } = await db.from('practice_checkouts').update({ status: 'pending', completed_at: null }).eq('id', c.id);
    if (error) console.error('finalizeCheckout: release claim', c.id, error);
    throw e;
  };
  // This plan's first purchase (or a new price): make the variation now, before any other write.
  if (!variationId) {
    try {
      variationId = await ensureVariation(db, plan, period);
    } catch (e) {
      return release(e);
    }
  }
  // Turn the plan on (recorded on the checkout in the same statement, so a retry knows whether it happened).
  let step: Awaited<ReturnType<typeof applyPlan>>;
  try {
    step = await applyPlan(db, c, claimedAt);
  } catch (e) {
    return release(e);
  }
  // The checkout is no longer this call's (it went with its practice, say): nothing more to do here.
  if (step === 'lost') return { ok: false, pending: true, error: 'Still finishing this checkout.' };
  // step.already: an earlier attempt turned the plan on and then gave its claim back (its answer was lost). It never
  // reached the renewal, which is set up now, from where that attempt put the period's end.
  return saveRenewal(db, c, step.org, pay.payment, pay.paymentId, step.until, variationId);
}

/** What a claim writes to renewal_start until its plan step records the real one (see the claim in finalizeCheckout). */
const claimMark = (period: Period) => addMonths(null, PERIOD_MONTHS[period]).toISOString();

/** A database function this server doesn't have yet (its migration isn't applied): PostgREST's or Postgres's answer. */
export const noSuchFunction = (e: { code?: string; message?: string } | null | undefined): boolean =>
  !!e && (e.code === 'PGRST202' || e.code === '42883' || /could not find the function/i.test(e.message ?? ''));

/**
 * The plan step of a claimed checkout: work out the practice's plan and paid-through date from this payment and write
 * them. With apply_checkout_plan (20261202000700) the write and the checkout's own record of it (plan_applied_at, and
 * where the renewal starts) are one statement, and only for the claim that asks: a call cut off before or after it
 * leaves either both or neither, so a retry can tell a checkout whose plan is on from one that only has its claim, and
 * a plan is never turned on twice for one payment. On a server without the function, the plan is written as before
 * (a compare-and-set update, nothing recorded): only for a checkout read without the column. With the column and no
 * function (the API hasn't loaded a migration applied a moment ago) it throws, so nothing is written unrecorded.
 * Returns where the period ends (`until`: the renewal's start), `already` when an earlier call had turned it on, or
 * 'lost' when the checkout is gone, unpaid again or claimed by another call. Throws when a read or write fails.
 */
async function applyPlan(db: SupabaseClient, c: Row, claimedAt: string): Promise<{ org: Row | null; until: Date; already?: boolean } | 'lost'> {
  const plan = c.plan as Plan, period = c.period as Period;
  // Whether the checkout, as this call read it, records its plan step (the column is there).
  const records = 'plan_applied_at' in c;
  // The plan change is a compare-and-set on the plan and paid-through date it was worked out from: if another payment
  // changed them meanwhile (e.g. a later checkout finished first), read again and work it out again.
  for (let attempt = 1; ; attempt++) {
    const { data: org, error: orgError } = await db.from('organizations').select('name, plan, plan_until, billing_period').eq('id', c.org_id).single();
    if (orgError) throw orgError;
    // Buying the same plan again adds a period to what's already paid. A different plan starts today, and whatever was
    // left of the old plan's paid time carries over as extra days at the new plan's rate (nothing prepaid is lost).
    let until = addMonths(org?.plan === plan ? org?.plan_until : null, PERIOD_MONTHS[period]);
    if (org?.plan !== plan) until.setTime(until.getTime() + carryOverMs(org, plan, period));
    // `until` is the period's end, where the renewal starts (start_date); plan_until runs past Square's charge on that day.
    let change: Row = { plan, plan_until: firstPeriodUntil(until).toISOString(), billing_period: period };
    // A later checkout was paid while this one was being claimed (e.g. this call was slow): the practice is (or will
    // be) on that one's plan, so keep the plan and add this payment's time at that plan's rate; saveRenewal then leaves
    // the later one's record alone.
    const { data: later, error: laterError } = await db.from('practice_checkouts').select('id').eq('org_id', c.org_id).eq('status', 'paid')
      .gt('completed_at', claimedAt).limit(1);
    if (laterError) throw laterError;
    if (later?.length && org && isPlan(org.plan)) {
      const paidMs = addMonths(null, PERIOD_MONTHS[period]).getTime() - Date.now();
      const asCurrent = carryOverMs({ plan, billing_period: period, plan_until: new Date(Date.now() + paidMs).toISOString() }, org.plan, isPeriod(org.billing_period) ? org.billing_period : 'monthly');
      until = new Date(Math.max(org.plan_until ? new Date(org.plan_until).getTime() : 0, Date.now()) + asCurrent);
      change = { plan_until: until.toISOString() };
    }
    const { data: applied, error: applyError } = await db.rpc('apply_checkout_plan', {
      p_checkout: c.id, p_claimed_at: claimedAt, p_expect_plan: org?.plan ?? null, p_expect_until: org?.plan_until ?? null,
      p_plan: change.plan ?? null, p_plan_until: change.plan_until, p_billing_period: change.billing_period ?? null, p_renewal_start: until.toISOString(),
    });
    if (applyError && !noSuchFunction(applyError)) throw applyError;
    // The checkout has the column but the function isn't found: the migration has just been applied and the API hasn't
    // loaded it yet (it does within moments). Writing the plan the earlier way here would leave it unrecorded on a
    // checkout that says "not applied", and every later call would add another period. Fail instead, before anything is
    // written: the caller gives its claim back and the next attempt (Square sends the payment again, the return page
    // asks again) finds the function.
    if (applyError && records) throw new Error('apply_checkout_plan is not available yet (the database was just updated); try again.');
    let outcome = applyError ? null : (applied as Row | null)?.outcome;
    // "Already", for a checkout this call read before the column existed: the migration was applied between this call's
    // claim and now, and it took every paid checkout as applied (that is what 'paid' meant). This one was only
    // claimed: its plan is still to write, the earlier way (the checkout already says it is on).
    if (outcome === 'already' && !records) outcome = null;
    if (outcome === 'lost') return 'lost';
    if (outcome === 'applied') return { org, until };
    if (outcome === 'already') {
      const start = (applied as Row).renewal_start;
      return { org, until: start ? new Date(start) : org?.plan_until ? renewalStartOf(org.plan_until) : until, already: true };
    }
    if (outcome !== 'changed') {
      // Never an unrecorded write on a checkout that records its plan step (an answer this code doesn't know).
      if (records) throw new Error('apply_checkout_plan gave no outcome; try again.');
      // A server from before apply_checkout_plan: the plan alone, as a compare-and-set.
      let upd = db.from('organizations').update(change).eq('id', c.org_id);
      upd = org?.plan_until == null ? upd.is('plan_until', null) : upd.eq('plan_until', org.plan_until);
      upd = org?.plan == null ? upd.is('plan', null) : upd.eq('plan', org.plan);
      const { data: changed, error: planError } = await upd.select('id');
      if (planError) throw planError;
      if (changed?.length) return { org, until };
    }
    if (attempt >= 5) throw new Error('The practice plan kept changing; try again.');
  }
}

/**
 * The checkout's completed Square payment. The Payment record is the source of truth (a Payment Link's Order can stay
 * OPEN after capture). The webhook already knows the payment; the return page finds it on the order.
 */
async function completedPayment(c: Row, knownId?: string): Promise<{ ok: true; payment: Row; paymentId: string } | { ok: false; pending?: boolean; error: string }> {
  let paymentId: string | undefined = knownId;
  if (!paymentId) {
    const { order } = await sq(`/v2/orders/${encodeURIComponent(c.square_order_id)}`);
    paymentId = (order?.tenders ?? []).find((t: Row) => t.payment_id)?.payment_id;
  }
  if (!paymentId) return { ok: false, pending: true, error: 'Payment not completed yet.' };
  const { payment } = await sq(`/v2/payments/${paymentId}`);
  if (payment?.order_id !== c.square_order_id) return { ok: false, error: 'Payment is for a different checkout.' };
  if (payment?.status !== 'COMPLETED') return { ok: false, pending: true, error: `Payment is ${String(payment?.status ?? 'pending').toLowerCase()}.` };
  if ((payment.amount_money?.amount ?? 0) < c.amount_cents) return { ok: false, error: 'Payment amount does not match the plan.' };
  return { ok: true, payment, paymentId };
}

/**
 * A subscription this checkout's first attempt already made for this customer, if any: created after the checkout was
 * claimed, or on this plan starting on `until`, and not ended. Throws if Square can't be searched.
 */
async function findCheckoutSubscription(db: SupabaseClient, c: Row, customerId: string, locationId: string, variationId: string, until: Date): Promise<Row | null> {
  const claimedAt = c.completed_at ? new Date(c.completed_at).getTime() : Date.now();
  const candidates = (await customerSubscriptions(customerId, locationId)).filter((s) =>
    !subscriptionEnded(s) &&
    ((s.created_at && new Date(s.created_at).getTime() >= claimedAt - CLOCK_SKEW_MS) ||
      (s.plan_variation_id === variationId && s.start_date === ymd(until))));
  // A Square customer can pay for more than one practice: a subscription on file for any practice isn't this one's.
  const taken = await subscriptionsOnFile(db, candidates.map((s) => s.id));
  return candidates.find((s) => !taken.has(s.id)) ?? null;
}

/** Which of these Square subscriptions are on any practice's billing record. Throws if that can't be read. */
async function subscriptionsOnFile(db: SupabaseClient, ids: string[]): Promise<Set<string>> {
  if (!ids.length) return new Set();
  const { data, error } = await db.from('practice_billing').select('square_subscription_id').in('square_subscription_id', ids);
  if (error) throw error;
  return new Set((data ?? []).map((r: Row) => r.square_subscription_id));
}

/** The note on a Square customer a checkout made, so a superseded checkout can tell its own customer from another's. */
const checkoutNote = (checkoutId: string) => `FamilyBridge checkout ${checkoutId}`;

const subscriptionEnded = (s: Row) => s.status === 'CANCELED' || s.status === 'DEACTIVATED';

/** The Square customers made for this practice by checkouts (reference_id = the practice). Throws if Square can't be searched. */
async function practiceCustomers(orgId: string): Promise<Row[]> {
  const all: Row[] = [];
  let cursor: string | undefined;
  do {
    const r = await sq('/v2/customers/search', { body: { cursor, query: { filter: { reference_id: { exact: orgId } } } } });
    all.push(...(r.customers ?? []));
    cursor = r.cursor;
  } while (cursor);
  return all;
}

/** Every Square subscription of a customer at a location. Throws if Square can't be searched. */
async function customerSubscriptions(customerId: string, locationId: string): Promise<Row[]> {
  const all: Row[] = [];
  let cursor: string | undefined;
  do {
    const r = await sq('/v2/subscriptions/search', {
      body: { cursor, query: { filter: { customer_ids: [customerId], location_ids: [locationId] } } },
    });
    all.push(...(r.subscriptions ?? []));
    cursor = r.cursor;
  } while (cursor);
  return all;
}

/**
 * A checkout superseded by a later, saved one before its own record was saved: cancel a live subscription it made.
 * Only one that can be this checkout's: this customer's, on this checkout's plan, created between its claim and the
 * later checkout's claim (each with leeway: the attempts can overlap by seconds), and on no practice's billing record
 * (a Square customer can pay for more than one practice). If a cancel fails, an admin is asked to check Square.
 * Throws if Square or the database can't be reached, so it is retried. False when it could only ask an admin.
 */
async function stopSuperseded(db: SupabaseClient, c: Row, later: Row, paymentId?: string): Promise<boolean> {
  const flag = async (note: string) => {
    // Next to any other (e.g. an admin's) note, never in its place: a stray subscription may be charging the card.
    await editNote(db, c.org_id, addNote(note), { updated_at: new Date().toISOString() });
  };
  const pay = await completedPayment(c, paymentId);
  if (!pay.ok) {
    console.error('superseded checkout: payment not found', c.id, pay.error);
    return true;
  }
  // Without a customer on the payment, the first attempt made one for this practice (reference_id = the practice),
  // noted with its checkout. One noted with another checkout (an earlier one's, or the later checkout's own) isn't it;
  // one made before the notes were added counts only if it was made between this claim and the later one.
  const from = new Date(c.completed_at).getTime() - CLOCK_SKEW_MS;
  const to = new Date(later.completed_at).getTime() + CLOCK_SKEW_MS;
  const noCustomer = !pay.payment.customer_id;
  // Its renewal set-up stopped at the customer, before any card or subscription: nothing of its own to stop (a customer
  // Square may have made anyway, e.g. on a 5xx, has no subscription to search for).
  if (noCustomer && c.renewal_setup === 'no_customer') return true;
  const customerIds: string[] = !noCustomer
    ? [pay.payment.customer_id]
    : (await practiceCustomers(c.org_id)).filter((x) => {
      const at = x.created_at ? new Date(x.created_at).getTime() : NaN;
      if (!(at >= from)) return false;
      return x.note ? x.note === checkoutNote(c.id) : at < new Date(later.completed_at).getTime();
    }).map((x) => x.id as string);
  const variationId = await ensureVariation(db, c.plan as Plan, c.period as Period);
  const subs: Row[] = [];
  for (const id of customerIds) subs.push(...(await customerSubscriptions(id, pay.payment.location_id)));
  // Found by the subscription, not the customer: this plan, made in the window, and on no practice's billing record
  // (the later checkout's own is, even when Square put the same customer on both payments).
  const inWindow = subs.filter((s) => {
    const at = s.created_at ? new Date(s.created_at).getTime() : NaN;
    return s.plan_variation_id === variationId && at >= from && at < to;
  });
  const taken = await subscriptionsOnFile(db, inWindow.map((s) => s.id));
  const candidates = inWindow.filter((s) => !taken.has(s.id));
  // Square can take a minute or more before a new customer (or its subscription) shows up in search: shortly after the
  // claim, come back later (the webhook retries; the return page reads "still processing").
  const lagging = Date.now() - new Date(c.completed_at).getTime() < FINISHING_MS;
  if (noCustomer && !customerIds.length) {
    if (lagging) throw new Error('Square customer not searchable yet');
    // After that, an admin checks Square.
    await flag(`A payment (checkout ${c.id}) was replaced by a later one before its renewal was saved — check Square for an extra subscription for this practice and cancel it.`);
    return false;
  }
  // This checkout's own customer with no subscription of its own: its renewal set-up stopped before one was made.
  if (noCustomer && !candidates.length && lagging) throw new Error('Square subscription not searchable yet');
  // Already ended or cancelling: nothing left to stop.
  const stray = candidates.filter((s) => !subscriptionEnded(s) && !s.canceled_date);
  const failed: string[] = [];
  for (const s of stray) {
    await sq(`/v2/subscriptions/${s.id}/cancel`, { method: 'POST' }).catch((e) => {
      console.error('cancel superseded checkout subscription', c.id, s.id, e);
      failed.push(s.id);
    });
  }
  if (!failed.length) return true;
  await flag(`Square subscription ${failed.join(', ')} (from a replaced checkout) couldn't be cancelled — cancel it in Square so the card isn't charged twice.`);
  return false;
}

/**
 * Renewal: card on file + a Square subscription whose first charge is `until`, saved on practice_billing. Throws if
 * not saved. On a retry (`resume`) it never relies on Square still honouring the first attempt's idempotency keys: it
 * reuses a subscription that attempt made, and without a known customer it saves the plan as 'manual' for an admin.
 */
async function saveRenewal(db: SupabaseClient, c: Row, org: Row | null, payment: Row, paymentId: string, until: Date, variationId: string, resume = false): Promise<FinalizeResult> {
  const plan = c.plan as Plan, period = c.period as Period;
  let customerId: string | null = payment.customer_id ?? null;
  let cardId: string | null = null;
  let subscriptionId: string | null = null;
  let note: string | null = null;
  let prevNote: string | null = null;
  let existing: Row | null = null;
  if (resume && !customerId && c.renewal_setup !== 'no_customer') {
    // Without a customer on the payment, the first attempt may have made this checkout's own customer (its note names
    // the checkout) before it stopped: found again, its card and subscription are found or made below with the same
    // idempotency keys, as for a payment that carries a customer. A failed search throws (retried later).
    const own = (await practiceCustomers(c.org_id)).filter((x) => x.note === checkoutNote(c.id));
    if (own.length === 1) customerId = own[0].id as string;
  }
  if (resume && !customerId && c.renewal_setup === 'no_customer') {
    // The first attempt stopped at the customer, before any card or subscription: nothing in Square to check. Worded
    // as this flow's "couldn't be set up", so a later paid checkout's renewal clears it.
    note = `${RENEWAL_FAILED_PREFIX} no Square customer could be made for checkout ${c.id} — set the renewal up in Square.`;
  } else if (resume && !customerId) {
    // The first attempt may have created a customer (not found by its note) and a subscription: no new
    // ones (a second subscription would charge the card twice). An admin finishes the renewal.
    note = `Paid, but renewal set-up was interrupted — check Square for a subscription for this practice (checkout ${c.id}) before setting one up.`;
  } else if (resume) {
    // Search failures throw: the retry comes back later rather than risk a second subscription.
    existing = await findCheckoutSubscription(db, c, customerId!, payment.location_id, variationId, until);
    if (existing) {
      subscriptionId = existing.id;
      cardId = existing.card_id ?? null;
    }
  }
  if (!existing && !note) {
    try {
      if (!customerId) {
        const { customer } = await sq('/v2/customers', {
          body: { idempotency_key: `cust-${c.id}`, company_name: org?.name, email_address: payment.buyer_email_address, reference_id: c.org_id, note: checkoutNote(c.id) },
        });
        customerId = customer.id;
      }
      const { card } = await sq('/v2/cards', { body: { idempotency_key: `card-${c.id}`, source_id: paymentId, card: { customer_id: customerId } } });
      cardId = card.id;
      const { subscription } = await sq('/v2/subscriptions', {
        body: {
          idempotency_key: `sub-${c.id}`,
          location_id: payment.location_id,
          plan_variation_id: variationId,
          customer_id: customerId,
          card_id: cardId,
          start_date: ymd(until),
        },
      });
      subscriptionId = subscription.id;
    } catch (e) {
      // Only Square's own refusal (a 4xx other than 429) means nothing was made. A 5xx or 429, a timeout, a network failure or an unreadable answer may have
      // made the customer, card or subscription: nothing is saved, the claim stays, and a retry after FINISHING_MS
      // finds what was made (findCheckoutSubscription) instead of saving the plan as manual with a subscription
      // charging untracked.
      // A failure at the customer itself (no customer id yet) is different: the card and subscription come after it, so
      // none was made, whatever the outcome (a 429 or 5xx included). At most a customer exists, which charges nothing:
      // the plan is saved as manual now, with the mark below, so no retry or later checkout writes a "check Square" note.
      if (customerId && !(e instanceof SquareError)) {
        console.error('square renewal setup: outcome unknown, left for a retry', c.id, e);
        throw e;
      }
      note = `Paid, but renewal couldn't be set up: ${e instanceof Error ? e.message : String(e)}`;
      console.error('square renewal setup', c.id, e);
      // It stopped before any customer was known for this checkout, so it can have no subscription either: noted on the
      // checkout, so a later finalize of it (once a later checkout's record replaced this one) knows there is nothing to stop.
      // Best effort: an older database without the column, or a failed write, leaves the checkout as before.
      if (!customerId) {
        const { error } = await db.from('practice_checkouts').update({ renewal_setup: 'no_customer' }).eq('id', c.id);
        if (error) console.error('note checkout without a Square customer', c.id, error);
      }
    }
  }

  // A later checkout of this practice was paid while this one was being set up (e.g. this call was slow): its record is
  // or will be the practice's, so cancel nothing on file and write nothing. The subscription made here is this
  // checkout's alone, so it is stopped now (and, should that fail, by stopSuperseded on a retry).
  const { data: later, error: laterError } = await db.from('practice_checkouts').select('id').eq('org_id', c.org_id).eq('status', 'paid')
    .gt('completed_at', c.completed_at).limit(1);
  if (laterError) throw laterError;
  if (later?.length) {
    if (subscriptionId && !existing) {
      await sq(`/v2/subscriptions/${subscriptionId}/cancel`, { method: 'POST' }).catch((e) => console.error('cancel subscription of a replaced checkout', c.id, subscriptionId, e));
    }
    return { ok: false, pending: true, error: 'Still finishing this checkout.' };
  }

  // A plan change replaces the previous Square subscription (it stops at the end of its paid period). Only a new one
  // replaces it: with none (the card couldn't be saved), the previous one is what still renews, so it stays on file
  // and the note says so, until an admin sets the new plan up.
  const { data: prev, error: prevError } = await db.from('practice_billing').select('square_subscription_id, source, status').eq('org_id', c.org_id).maybeSingle();
  if (prevError) throw prevError;
  const prevId: string | null = prev?.square_subscription_id ?? null;
  // Set once the previous subscription is known to be stopped: an earlier attempt's "couldn't be cancelled" for it is
  // stale (e.g. that attempt noted it, then failed to save the record, and this retry's cancel worked).
  let prevStopped = false;
  if (prevId && subscriptionId && prevId !== subscriptionId) {
    await sq(`/v2/subscriptions/${prevId}/cancel`, { method: 'POST' }).then(() => { prevStopped = true; }, async (e) => {
      // Already stopped or stopping (e.g. an earlier attempt at this checkout cancelled it): nothing to follow up on.
      const s = await sq(`/v2/subscriptions/${prevId}`).then((r) => r.subscription, () => null);
      if (s && (s.canceled_date || s.status === 'CANCELED' || s.status === 'DEACTIVATED')) { prevStopped = true; return; }
      // Don't lose track of a subscription that may keep charging the card.
      console.error('cancel previous', e);
      prevNote = prevCancelFailedNote(prevId);
    });
  }
  // "Still running and still charges the old plan" only of one that does: a previous subscription already stopped or
  // set to stop (the owner cancelled it, say) charges nothing more, and is no longer kept on file as what renews.
  let keptPrevId: string | null = null;
  if (prevId && !subscriptionId) {
    if (await stillCharges(prev as Row, prevId)) {
      keptPrevId = prevId;
      prevNote = prevKeptNote(prevId);
    } else {
      prevStopped = true;
    }
  }
  // The note keeps every message this flow doesn't own (an admin's, a stray-subscription or double-billing warning, an
  // earlier "previous subscription couldn't be cancelled" for another subscription). It clears what this payment
  // settles: a failed or refunded renewal, "confirm who pays" (an owner just paid), a takeover's "cancel it in Square"
  // (that subscription is now the previous one, cancelled above or noted), "couldn't be cancelled" for the previous
  // subscription once it is stopped, and an earlier "renewal couldn't be set up"; then adds its own. Saved
  // before the record, so a failure is retried with the whole call rather than losing a warning.
  const own = [note, prevNote].filter((x): x is string => !!x).map((x) => x.replace(/\s*\n\s*/g, ' '));
  const stoppedNotes = prevStopped && prevId ? [prevCancelFailedNote(prevId), prevKeptNote(prevId)] : [];
  const noteEdit = (lines: string[]) => [
    ...lines.filter((l) => !RENEWAL_SETTLES.includes(l) && !stoppedNotes.includes(l) && !l.startsWith(RENEWAL_FAILED_PREFIX) && !(l.startsWith('Paid, but renewal') && l.includes(`(checkout ${c.id})`))),
    ...own,
  ];
  if (prev) await editNote(db, c.org_id, noteEdit);
  const { error: saveError } = await db.from('practice_billing').upsert({
    org_id: c.org_id,
    source: 'square',
    apple_user_id: null,
    square_customer_id: customerId,
    square_card_id: cardId,
    square_subscription_id: subscriptionId ?? keptPrevId,
    // A reused subscription someone has since set to cancel stays 'canceling'.
    status: subscriptionId ? (existing?.canceled_date ? 'canceling' : 'active') : 'manual',
    plan,
    period,
    last_payment_at: new Date().toISOString(),
    // A first billing record starts with this flow's own note.
    ...(prev ? {} : { note: own.length ? own.join('\n') : null }),
    updated_at: new Date().toISOString(),
  });
  // The plan is on; a later call (Square's retry of the webhook, or the return page) saves this record.
  if (saveError) throw saveError;
  if (!subscriptionId) await alertManualRenewal(db, c, org, own);
  return { ok: true, plan, period, until: firstPeriodUntil(until).toISOString(), renews: !!(subscriptionId ?? keptPrevId) };
}

/**
 * Whether a subscription on file still charges: Square has it, it hasn't ended and no cancel is scheduled. If Square
 * can't be asked, the billing record decides (a Square row marked stopped or stopping doesn't); anything unknown counts
 * as charging, so a subscription that may bill the card is never lost track of.
 */
async function stillCharges(row: Row, subId: string): Promise<boolean> {
  try {
    const { subscription: s } = await sq(`/v2/subscriptions/${encodeURIComponent(subId)}`);
    if (s) return !(subscriptionEnded(s) || s.canceled_date);
  } catch (e) {
    if (notFound(e)) return false;
    console.error('square: could not read the previous subscription', subId, e instanceof Error ? e.message : e);
  }
  return !(row.source === 'square' && (row.status === 'canceled' || row.status === 'canceling'));
}

/**
 * A paid plan that isn't set to renew lapses after one period, and only the billing note says so: the app's admins are
 * emailed, once per checkout (a retry carries the same key). Best effort: the plan and its record are saved either way.
 */
async function alertManualRenewal(db: SupabaseClient, c: Row, org: Row | null, lines: string[]): Promise<void> {
  try {
    const { data, error } = await db.from('app_admins').select('email');
    if (error) throw error;
    const to = ((data ?? []) as Row[]).map((a) => a.email as string).filter(Boolean);
    if (!to.length) return console.error('square: no admin to tell about a manual renewal', c.id);
    const who = org?.name ?? c.org_id;
    const body = `${who} paid for ${c.plan} (${c.period}), but its renewal isn't set up, so the plan ends after this period. ${lines.join(' ')}`.trim();
    await sendEach(to, `Renewal needs setting up: ${who}`, `<p>${esc(body)}</p>`, body, { idempotencyKey: `renewal-manual-${c.id}` });
  } catch (e) {
    console.error('square: could not tell an admin about a manual renewal', c.id, e);
  }
}

/**
 * The note an App Store takeover leaves when it couldn't cancel the practice's Square subscription (revenuecat-webhook).
 * Cleared once that subscription is known to be cancelled (square-webhook, cancelSquareSubscription).
 */
export const SQUARE_CANCEL_FAILED_NOTE = 'Moved to the App Store, but the Square subscription could not be cancelled — cancel it in Square.';

/** saveRenewal's note when a plan change couldn't cancel the previous subscription; cleared once a retry stops it. */
export const prevCancelFailedNote = (subId: string) =>
  `The previous Square subscription (${subId}) couldn't be cancelled — cancel it in Square so the card isn't charged twice.`;

/** saveRenewal's note when a plan change couldn't set up its renewal and the previous subscription was left running. */
export const prevKeptNote = (subId: string) =>
  `The previous Square subscription (${subId}) is still running and still charges the old plan: set up the new plan in Square, then cancel it.`;

/** saveRenewal's own note when a renewal couldn't be set up; a later paid checkout's renewal replaces it. */
const RENEWAL_FAILED_PREFIX = "Paid, but renewal couldn't be set up:";

/** Left when a practice's last owner deletes their account while others stay on (deleteAccount). */
export const OWNER_LEFT_NOTE = 'The owner who set up billing deleted their account — confirm who pays.';
/** Left when an admin removes a practice's last owner from it while others stay on (the admin portal's staff.remove). */
export const OWNER_REMOVED_NOTE = 'The owner who set up billing was removed from the practice — confirm who pays.';
const RENEWAL_SETTLES = ['A renewal payment failed.', 'App Store renewal payment failed.', 'Refunded through the App Store.', OWNER_LEFT_NOTE, OWNER_REMOVED_NOTE, SQUARE_CANCEL_FAILED_NOTE];

/**
 * practice_billing.note holds one or more messages for an admin, one per line. Messages are added and cleared one at a
 * time (editNote), so adding one never loses another and clearing one never wipes the rest.
 */
export const noteLines = (note: string | null | undefined): string[] => (note ?? '').split('\n').map((l) => l.trim()).filter(Boolean);
/** Add `msg` whatever else the note holds, taking the place of any of `replaces` (a repeat is dropped by editNote). */
export const addNote = (msg: string, ...replaces: string[]) => (lines: string[]) => [...lines.filter((l) => !replaces.includes(l)), msg];
/** Clear these messages only. */
export const withoutNotes = (...msgs: string[]) => (lines: string[]) => lines.filter((l) => !msgs.includes(l));

/**
 * Change one practice's billing note as a list of messages. A compare-and-set on the note it read (tried again if
 * another write got there first), so a concurrent change is never lost. Nothing is written when the list doesn't
 * change, or when the practice has no billing row. Throws when a read or write fails. With `match` (e.g.
 * { source: 'square' }), only while the row still has those values: both the read and the compare-and-set check them,
 * so a row that changed meanwhile (e.g. an App Store takeover) is left alone.
 */
export async function editNote(db: SupabaseClient, orgId: string, edit: (lines: string[]) => string[], fields: Row = {}, match: Row = {}): Promise<void> {
  // deno-lint-ignore no-explicit-any
  const where = (q: any) => Object.entries(match).reduce((x, [c, v]) => x.eq(c, v), q.eq('org_id', orgId));
  for (let attempt = 0; attempt < 5; attempt++) {
    const { data: row, error: readError } = await where(db.from('practice_billing').select('note')).maybeSingle();
    if (readError) throw readError;
    if (!row) return;
    const old: string | null = row.note ?? null;
    const lines = noteLines(old);
    const next = [...new Set(edit(lines).map((l) => l.trim()).filter(Boolean))];
    if (next.length === lines.length && next.every((l, i) => l === lines[i])) return;
    const upd = where(db.from('practice_billing').update({ note: next.length ? next.join('\n') : null, ...fields }));
    const { data: changed, error } = await (old === null ? upd.is('note', null) : upd.eq('note', old)).select('org_id');
    if (error) throw error;
    if (changed?.length) return;
  }
  throw new Error('practice_billing.note kept changing; try again.');
}

/**
 * Square's charged_through_date is the last day of the paid period; the next charge happens the following day in the
 * seller's time zone. Keep the plan on through that charge day plus one more (Square's first retry), so a practice
 * (and the families it includes) never drops to the trial for an evening between periods.
 */
export const paidThrough = (ymd: string) => {
  const d = new Date(`${ymd}T23:59:59Z`);
  d.setUTCDate(d.getUTCDate() + 2);
  return d.toISOString();
};

/**
 * Before a practice is deleted: give each of its paid checkouts from the resume window one more finalize (idempotent),
 * so a superseded one stops its stray subscription and an unfinished one saves its record while the checkouts still
 * exist. Newest first, since an earlier checkout waits for the later one's record, and every one is tried even after
 * one fails. False if any can't be settled now (it threw, is still pending, or a stray subscription could only be
 * flagged for an admin). Older checkouts read as done, so this can't hold a deletion back for good.
 */
export async function settlePaidCheckouts(db: SupabaseClient, orgId: string): Promise<boolean> {
  const { data, error } = await db.from('practice_checkouts').select('id').eq('org_id', orgId).eq('status', 'paid')
    .gt('completed_at', new Date(Date.now() - RESUME_MS).toISOString()).order('completed_at', { ascending: false });
  if (error) throw error;
  let settled = true;
  for (const c of (data ?? []) as Row[]) {
    try {
      const r = await finalizeCheckout(db, { checkoutId: c.id, settle: true });
      if (!r.ok && r.pending) settled = false;
    } catch (e) {
      console.error('settle checkout before deleting practice', orgId, c.id, e);
      settled = false;
    }
  }
  return settled;
}

export const notFound = (e: unknown) => e instanceof SquareError && Array.isArray(e.detail) && e.detail.some((d: Row) => d?.code === 'NOT_FOUND');

/**
 * A checkout of this practice that is still pending here but whose Square payment link was already paid (its webhook
 * not processed yet, or its claim released after a failure). Deleting the practice now would keep that money for a
 * practice that's gone, so deletion waits. Throws if Square can't be asked.
 */
export async function paidOpenCheckout(db: SupabaseClient, orgId: string): Promise<boolean> {
  const { data, error } = await db.from('practice_checkouts').select('id, square_order_id').eq('org_id', orgId).eq('status', 'pending');
  if (error) throw error;
  for (const c of (data ?? []) as Row[]) {
    if (!c.square_order_id) continue;
    const r = await sq(`/v2/orders/${encodeURIComponent(c.square_order_id)}`).catch((e) => {
      if (notFound(e)) return null;
      throw e;
    });
    for (const t of (r?.order?.tenders ?? []) as Row[]) {
      if (!t.payment_id) continue;
      const { payment } = await sq(`/v2/payments/${encodeURIComponent(t.payment_id)}`);
      // Completed, or on its way to it.
      if (['COMPLETED', 'APPROVED', 'PENDING'].includes(payment?.status)) return true;
    }
  }
  return false;
}

/**
 * Close the Square payment links of this practice's checkouts that haven't been paid, so none can take a payment once
 * the practice (and its checkouts) are gone. Callers check paidOpenCheckout first: a link already paid isn't "open". A link Square no longer has counts as closed. Throws on any other failure.
 */
export async function closeOpenCheckouts(db: SupabaseClient, orgId: string): Promise<void> {
  const { data, error } = await db.from('practice_checkouts').select('id, square_payment_link_id').eq('org_id', orgId).eq('status', 'pending');
  if (error) throw error;
  for (const c of (data ?? []) as Row[]) {
    if (!c.square_payment_link_id) continue;
    await sq(`/v2/online-checkout/payment-links/${encodeURIComponent(c.square_payment_link_id)}`, { method: 'DELETE' }).catch((e) => {
      if (!notFound(e)) throw e;
    });
  }
}

/**
 * Stop renewing. The plan runs to the end of what's paid. Best-effort; returns false if there's nothing to cancel.
 * A Square subscription left on a practice that has moved to the App Store (its cancel failed at the takeover) is
 * cancelled too, so deleting the practice never leaves Square charging the card.
 * If the row moves to another Square subscription while this runs (e.g. a plan change just saved its new one), that
 * one is cancelled too, so all Square billing stops (deletion, an admin's delete, an App Store takeover). With
 * followNewer: false (the owner's own Cancel, which was about the plan they saw) the newer one is left alone and
 * BillingChangedError is thrown instead, so they can look at their billing again.
 */
export async function cancelSquareSubscription(db: SupabaseClient, orgId: string, opts: { followNewer?: boolean } = {}, again = true): Promise<boolean> {
  const { data: b, error } = await db.from('practice_billing').select('source, square_subscription_id, status').eq('org_id', orgId).maybeSingle();
  if (error) throw error;
  if (!b?.square_subscription_id) return false;
  const subId: string = b.square_subscription_id;
  const square = b.source === 'square';
  // Already stopped (or stopping at the end of the paid period): nothing to do. On an App Store row the status is the
  // App Store's, so it says nothing about the leftover Square subscription: Square itself is asked.
  if (square && (b.status === 'canceled' || b.status === 'canceling')) return false;
  const updatedAt = new Date().toISOString();
  // A Square row's status is only written while it still holds this subscription: an App Store takeover, or a checkout
  // that swapped in a newer subscription, may have saved it while Square was being asked. Then the stopped subscription
  // is no longer this practice's billing, so whatever the row holds now is looked at once more (it may be a newer
  // subscription that still renews), rather than reporting it stopped; a row that keeps changing is an error to retry.
  const thisSub = <Q extends { eq: (c: string, v: unknown) => Q }>(q: Q) => q.eq('org_id', orgId).eq('source', 'square').eq('square_subscription_id', subId);
  const moved = async (cancelled: boolean) => {
    if (!again) throw new Error('Billing changed while cancelling; try again.');
    if (opts.followNewer === false) {
      const { data: now, error: nowError } = await db.from('practice_billing').select('source, square_subscription_id').eq('org_id', orgId).maybeSingle();
      if (nowError) throw nowError;
      if (now?.source === 'square' && now.square_subscription_id && now.square_subscription_id !== subId) throw new BillingChangedError();
    }
    return (await cancelSquareSubscription(db, orgId, opts, false)) || cancelled;
  };
  if (!square) {
    // The leftover subscription keeps its id while it is only set to cancel: time it already paid for can still be
    // running, and an App Store expiration keeps that time (revenuecat-webhook). Once Square has ended it, it's forgotten.
    const { subscription } = await sq(`/v2/subscriptions/${subId}`);
    const ended = subscription?.status === 'CANCELED' || subscription?.status === 'DEACTIVATED';
    if (ended || subscription?.canceled_date) {
      // Already stopped or stopping (cancelled in Square, or by an earlier attempt): nothing to cancel, so a retry
      // (e.g. of a practice deletion) goes on instead of failing on Square refusing a second cancel.
      if (!(await forgetLeftover(db, orgId, subId, ended, updatedAt))) return moved(false);
      return false;
    }
  }
  try {
    await sq(`/v2/subscriptions/${subId}/cancel`, { method: 'POST' });
  } catch (e) {
    // Square refuses a second cancel. On a Square row whose status lost 'canceling' (e.g. a late charge event), ask
    // Square: one already stopped or stopping is recorded as such and counts as stopped, like the App Store branch.
    if (!square) throw e;
    const s = await sq(`/v2/subscriptions/${subId}`).then((r) => r.subscription, () => null);
    const ended = s?.status === 'CANCELED' || s?.status === 'DEACTIVATED';
    if (!s || !(ended || s.canceled_date)) throw e;
    const { data: rows, error: e2 } = await thisSub(db.from('practice_billing').update({ status: ended ? 'canceled' : 'canceling', updated_at: updatedAt })).select('org_id');
    if (e2) console.error('cancelSquareSubscription: record already stopped', orgId, e2);
    else if (!rows?.length) return moved(false);
    return false;
  }
  if (square) {
    const { data: rows, error: e } = await thisSub(db.from('practice_billing').update({ status: 'canceling', updated_at: updatedAt })).select('org_id');
    if (e) console.error('cancelSquareSubscription: record canceling', orgId, e);
    else if (!rows?.length) return moved(true);
    // A plan change whose renewal couldn't be set up left this one "still running and still charges the old plan":
    // it no longer does. Best effort (the subscription is stopped either way).
    await editNote(db, orgId, withoutNotes(prevKeptNote(subId)), {}, { source: 'square', square_subscription_id: subId })
      .catch((e2) => console.error('cancelSquareSubscription: clear the still-running note', orgId, e2));
  } else {
    // The App Store row keeps its own status; the Square subscription is no longer something to follow up on.
    if (!(await forgetLeftover(db, orgId, subId, false, updatedAt))) return moved(true);
  }
  return true;
}

/** A leftover Square subscription on an App Store row is stopped: clear "cancel it in Square"; forget the id once it has ended. */
async function forgetLeftover(db: SupabaseClient, orgId: string, subId: string, ended: boolean, updatedAt: string): Promise<boolean> {
  // Only while the row is still the App Store row holding this leftover: a new Square checkout may have saved its own
  // subscription meanwhile, and that id and its notes stay. False when the row no longer holds it (the caller then
  // looks at what it holds now); a failed write is only logged, as before.
  const leftover = { source: 'apple', square_subscription_id: subId };
  const e1 = await editNote(db, orgId, withoutNotes(SQUARE_CANCEL_FAILED_NOTE), {}, leftover).then(() => null, (e) => e);
  const { data: rows, error: e2 } = await db.from('practice_billing').update({ ...(ended ? { square_subscription_id: null } : {}), updated_at: updatedAt })
    .eq('org_id', orgId).eq('source', 'apple').eq('square_subscription_id', subId).select('org_id');
  if (e1 || e2) console.error('cancelSquareSubscription: leftover subscription', orgId, e1 ?? e2);
  return !!e2 || !!rows?.length;
}
