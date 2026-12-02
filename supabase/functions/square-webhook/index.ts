// Square → FamilyBridge practice plans.
// In Square Developer → Webhooks: URL = <project>/functions/v1/square-webhook, events:
//   payment.updated, invoice.payment_made, invoice.scheduled_charge_failed, subscription.updated
// Every read and write throws on failure, so the handler returns 500 and Square sends the event again; each step is
// safe to repeat (plan_until never shortens, notes are only set where empty or cleared when they're this function's).
// Secret: SQUARE_WEBHOOK_SIGNATURE_KEY (the subscription's signature key). SQUARE_WEBHOOK_URL overrides the URL
// used for signing if it differs from the default.
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2';
import { addNote, editNote, finalizeCheckout, isPeriod, isPlan, noSuchFunction, notFound, paidThrough, prevKeptNote, sq, SQUARE_CANCEL_FAILED_NOTE, withoutNotes } from '../_shared/square.ts';
import { BodyTooLarge, readText, tooLarge } from '../_shared/body.ts';
/** A Square event is a few KB: generous, but bounded (read before the signature can be checked). */
const MAX_BODY = 256 * 1024;

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

async function validSignature(raw: string, signature: string | null): Promise<boolean> {
  const key = Deno.env.get('SQUARE_WEBHOOK_SIGNATURE_KEY');
  if (!key || !signature) return false;
  const url = Deno.env.get('SQUARE_WEBHOOK_URL') ?? `${Deno.env.get('SUPABASE_URL')}/functions/v1/square-webhook`;
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(url + raw)));
  const expected = btoa(String.fromCharCode(...mac));
  if (expected.length !== signature.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ signature.charCodeAt(i);
  return diff === 0;
}

/** The note a failed renewal leaves; a later paid renewal clears this one note and keeps any other (e.g. an admin's). */
const PAST_DUE_NOTE = 'A renewal payment failed.';
const later = (a: string | null | undefined, b: string) => (a && new Date(a).getTime() > new Date(b).getTime() ? a : b);
/** A Square renewal charged a practice that has since moved to the App Store (its Square cancel failed at the takeover). */
const doubleBillingNote = (subId: string) =>
  `Square charged the old Square subscription (${subId}) after this practice moved to the App Store — check for double billing, and cancel it in Square if it's still active.`;

/** Invoice statuses that still mean money is owed: only then does a failed-charge event make a practice past due. */
const OWED = new Set(['UNPAID', 'SCHEDULED', 'PARTIALLY_PAID', 'FAILED']);
/**
 * Whether a failed-charge event still stands. Square redelivers events late (e.g. after a 500), possibly after the
 * retry charge was paid, so the invoice is read back from Square: paid, refunded, cancelled or any other status that
 * isn't owed counts as settled. If Square doesn't have it (or the event names none), the event only stands when no
 * payment was recorded after it was sent. Throws when Square can't be reached, so Square retries the event.
 */
async function chargeStillFailed(invoiceId: string | undefined, lastPaymentAt: string | null | undefined, eventAt: string | undefined): Promise<boolean> {
  if (invoiceId) {
    const invoice = await sq(`/v2/invoices/${encodeURIComponent(invoiceId)}`).then((r) => r.invoice ?? null, (e) => {
      if (notFound(e)) return null;
      throw e;
    });
    if (invoice?.status) return OWED.has(invoice.status);
  }
  return !(lastPaymentAt && eventAt && new Date(lastPaymentAt).getTime() > new Date(eventAt).getTime());
}

Deno.serve(async (req) => {
  let raw: string;
  try {
    raw = await readText(req, MAX_BODY);
  } catch (e) {
    if (e instanceof BodyTooLarge) return tooLarge();
    throw e;
  }
  if (!(await validSignature(raw, req.headers.get('x-square-hmacsha256-signature')))) return new Response('unauthorized', { status: 401 });
  const ev = JSON.parse(raw) as Row;
  const obj = ev.data?.object ?? {};
  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const now = new Date().toISOString();
  const bySub = async (subId?: string) =>
    subId ? (await db.from('practice_billing').select('org_id, status, source, last_payment_at, note, plan, period').eq('square_subscription_id', subId).maybeSingle().throwOnError()).data : null;

  try {
    switch (ev.type) {
      // First payment: activates the plan even if the owner closed the page before returning.
      case 'payment.updated': {
        const p = obj.payment;
        if (p?.status === 'COMPLETED' && p.order_id) {
          const r = await finalizeCheckout(db, { orderId: p.order_id, paymentId: p.id });
          // A FamilyBridge checkout link was paid but its checkout is gone (e.g. the practice was deleted): someone
          // should look at this payment in Square. Only payments whose note names a FamilyBridge checkout (set on the
          // link at createCheckout) count: renewals (subscription invoices) and anything else sold on this Square
          // account also arrive here and are not ours to flag.
          const ours = typeof p.note === 'string' && /^FamilyBridge .* checkout [0-9a-f-]{36}$/i.test(p.note);
          if (!r.ok && !r.pending && r.error === 'Checkout not found.' && ours) {
            console.error('square: a FamilyBridge checkout payment has no checkout on file — look it up in Square', { paymentId: p.id, orderId: p.order_id, note: p.note });
          }
          // Not visible on the order yet: fail so Square sends the event again, rather than dropping a paid checkout.
          if (!r.ok && r.pending) throw new Error('payment not settled yet');
        }
        break;
      }
      // A renewal was paid: extend the plan to the new charged-through date.
      case 'invoice.payment_made': {
        const subId = obj.invoice?.subscription_id;
        const b = await bySub(subId);
        if (!b) {
          await flagUnknown(db, obj.invoice, now);
          break;
        }
        if (b.source !== 'square') {
          // The plan is paid through the App Store now: this charge is double billing. Status and plan_until follow the
          // App Store. The note takes the place of "cancel it in Square" and goes next to any other note, never in its place.
          await editNote(db, b.org_id, addNote(doubleBillingNote(subId), SQUARE_CANCEL_FAILED_NOTE), { updated_at: now });
          break;
        }
        const readStatus: string = b.status; // as read, before Square is asked
        const { subscription } = await sq(`/v2/subscriptions/${subId}`);
        if (subscription?.charged_through_date) {
          // Never shorten: an admin extension or a longer paid period stays. One statement (extend_practice_plan,
          // 20261202000700: plan_until = greatest(plan_until, paid through)), so a period a checkout adds at the same
          // moment isn't written over with the date read before it. On a server without the function: read, then write.
          const paidUntil = paidThrough(subscription.charged_through_date);
          const extended = await db.rpc('extend_practice_plan', { p_org: b.org_id, p_until: paidUntil });
          if (extended.error && !noSuchFunction(extended.error)) throw extended.error;
          let org: Row | null = extended.error ? null : (extended.data as Row | null);
          if (!org) {
            org = (await db.from('organizations').select('plan, plan_until').eq('id', b.org_id).single().throwOnError()).data;
            await db.from('organizations').update({ plan_until: later(org?.plan_until, paidUntil) }).eq('id', b.org_id).throwOnError();
          }
          // A paid renewal never buys nothing: a practice whose plan was taken off while this subscription kept
          // charging (e.g. an admin's "remove plan" from before that stopped the renewal) gets back the plan this
          // subscription pays for, as its billing record has it. Only while it still has none (an admin's or a
          // checkout's plan saved meanwhile stays).
          // Not for a subscription that was stopped on purpose: an admin's "remove plan" now stops the renewal first
          // (the row says 'canceling'), as an owner's Cancel does, and Square sends this event late or again (after a
          // failed delivery), which would hand the removed plan back for the rest of the paid period. Stopped is what
          // the row said as it was read, or what Square says of the subscription now (the row's status isn't saved when
          // its write fails after Square took the cancel). A subscription that renews is given its plan back as before.
          const stopped = readStatus === 'canceling' || readStatus === 'canceled'
            || subscription.status === 'CANCELED' || subscription.status === 'DEACTIVATED' || !!subscription.canceled_date;
          if (org?.plan === 'none' && isPlan(b.plan) && !stopped) {
            await db.from('organizations').update({ plan: b.plan, billing_period: isPeriod(b.period) ? b.period : null }).eq('id', b.org_id).eq('plan', 'none').throwOnError();
          }
        }
        // The status follows the subscription Square just reported: one whose scheduled cancel was removed in Square
        // renews again, so it is 'active' even if this row still says 'canceling'.
        const subEnded = subscription?.status === 'CANCELED' || subscription?.status === 'DEACTIVATED';
        const status = subEnded ? 'canceled' : subscription?.canceled_date ? 'canceling' : 'active';
        // Only while the row is still this subscription's Square record: an App Store takeover may have saved it while
        // the subscription was being fetched, and its fields and its (then accurate) "cancel it in Square" stay.
        const stillSquare = { source: 'square', square_subscription_id: subId };
        await db.from('practice_billing').update({ last_payment_at: now, updated_at: now }).eq('org_id', b.org_id)
          .eq('source', 'square').eq('square_subscription_id', subId).throwOnError();
        // The status only if nothing changed it while Square was asked (e.g. an in-app Cancel just made it 'canceling':
        // the subscription read above may predate that cancel).
        // Not on a plan change whose renewal couldn't be set up, where this is the old subscription: the plan stays paid
        // (they are paying), but 'active' would hide it from a new checkout, and the note tells an admin to fix it.
        const oldPlanStillCharging = (b.note ?? '').includes(prevKeptNote(subId));
        if (!oldPlanStillCharging) {
          await db.from('practice_billing').update({ status }).eq('org_id', b.org_id)
            .eq('source', 'square').eq('square_subscription_id', subId).eq('status', readStatus).throwOnError();
        }
        // A paid Square renewal also settles a "moved to the App Store … cancel it in Square" left by a takeover attempt
        // whose record never saved: on a Square row it is never true.
        await editNote(db, b.org_id, withoutNotes(PAST_DUE_NOTE, SQUARE_CANCEL_FAILED_NOTE), {}, stillSquare);
        break;
      }
      // A renewal charge failed: flag it. The plan keeps its current end date; Square retries per its settings.
      // The note goes next to any other (e.g. an admin's) note, never in its place.
      case 'invoice.scheduled_charge_failed': {
        const subId = obj.invoice?.subscription_id;
        const b = await bySub(subId);
        const readStatus: string | undefined = b?.status; // as read, before Square is asked
        // On an App Store row a failed Square charge is no failed renewal: the App Store pays this plan. A late event
        // for an invoice the retry has since paid changes nothing.
        if (b && b.source === 'square' && (await chargeStillFailed(obj.invoice?.id, b.last_payment_at, ev.created_at))) {
          // A subscription set to cancel (or cancelled) keeps that status, as payment_made does: a late or retried
          // charge event never makes it look renewing again (cancelSquareSubscription would then cancel it twice).
          // Only from the status as read: an owner's Cancel landing in between stays 'canceling'.
          if (readStatus !== 'canceling' && readStatus !== 'canceled') {
            await db.from('practice_billing').update({ status: 'past_due', updated_at: now }).eq('org_id', b.org_id)
              .eq('source', 'square').eq('square_subscription_id', subId).eq('status', readStatus).throwOnError();
          }
          // Only while the row is still this subscription's Square record (an App Store takeover or a plan change may
          // have saved it since it was read). The note is kept whatever the status: this invoice really failed (a
          // canceling row gets it too), and the next paid renewal clears it.
          await editNote(db, b.org_id, addNote(PAST_DUE_NOTE), {}, { source: 'square', square_subscription_id: subId });
        }
        break;
      }
      case 'subscription.updated': {
        const subId = obj.subscription?.id;
        const b = await bySub(subId);
        if (!b) break;
        const readStatus: string = b.status; // as read, before Square is asked
        // Square delivers events out of order and retries them, so the event's snapshot may be stale (e.g. taken
        // before an in-app Cancel). Decide from the subscription as Square has it now; if it can't be read, this
        // throws and Square retries the event rather than anything being guessed.
        const { subscription: s } = await sq(`/v2/subscriptions/${subId}`);
        if (!s) throw new Error(`subscription ${subId} not returned`);
        if (b.source !== 'square') {
          // The subscription left behind by an App Store takeover is cancelled (or will be): drop the "cancel it in
          // Square" note. While it is only set to cancel, it may still have paid for time that hasn't run out, so the id
          // stays (an App Store expiration keeps that paid time); it is forgotten once Square has actually ended it.
          // Note first, then the id, so a retry after a failure still finds the row. The App Store row's status stays.
          const ended = s.status === 'CANCELED' || s.status === 'DEACTIVATED';
          // Only while the row is still the App Store row holding this leftover: a new Square checkout may have saved its
          // own subscription since it was read, and that id and its notes stay.
          const leftover = { source: 'apple', square_subscription_id: subId };
          if (ended || s.canceled_date) {
            await editNote(db, b.org_id, withoutNotes(SQUARE_CANCEL_FAILED_NOTE), {}, leftover);
          }
          if (ended) {
            await db.from('practice_billing').update({ square_subscription_id: null, updated_at: now }).eq('org_id', b.org_id)
              .eq('source', 'apple').eq('square_subscription_id', subId).throwOnError();
          }
          break;
        }
        // Only while the row is still this subscription's Square record (never an App Store row, or one a newer
        // checkout has moved to another subscription in the meantime).
        const setStatus = (status: string) => db.from('practice_billing').update({ status, updated_at: now })
          .eq('org_id', b.org_id).eq('source', 'square').eq('square_subscription_id', subId).eq('status', readStatus).throwOnError();
        if (s.status === 'CANCELED' || s.status === 'DEACTIVATED') {
          await setStatus('canceled');
        } else if (s.canceled_date && readStatus !== 'canceled') {
          await setStatus('canceling');
        } else if (!s.canceled_date && readStatus === 'canceling') {
          // The scheduled cancel was removed in Square: it renews again. Left 'canceling', a deletion or the in-app
          // Cancel would treat it as already stopping and send no cancel while it keeps charging.
          await setStatus('active');
        }
        break;
      }
    }
  } catch (e) {
    console.error('square-webhook', ev.type, e);
    return new Response('error', { status: 500 }); // Square retries
  }
  return new Response('ok');
});

/** A payment for a subscription we don't track (e.g. one that couldn't be cancelled on a plan change): flag it for an admin. */
async function flagUnknown(db: SupabaseClient, invoice: Row | undefined, now: string) {
  const subId = invoice?.subscription_id;
  const customer = invoice?.primary_recipient?.customer_id;
  console.error('square invoice for an untracked subscription', subId, customer);
  if (!subId || !customer) return;
  // Next to any other (e.g. an admin's) note, never in its place: a stray subscription may charge every month.
  const { data: rows } = await db.from('practice_billing').select('org_id').eq('square_customer_id', customer).throwOnError();
  for (const r of (rows ?? []) as Row[]) {
    await editNote(db, r.org_id, addNote(`Square charged a subscription FamilyBridge isn't tracking (${subId}) — cancel it in Square if it's a duplicate.`), { updated_at: now });
  }
}
