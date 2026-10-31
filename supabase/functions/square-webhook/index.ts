// Square → FamilyBridge practice plans.
// In Square Developer → Webhooks: URL = <project>/functions/v1/square-webhook, events:
//   payment.updated, invoice.payment_made, invoice.scheduled_charge_failed, subscription.updated
// Secret: SQUARE_WEBHOOK_SIGNATURE_KEY (the subscription's signature key). SQUARE_WEBHOOK_URL overrides the URL
// used for signing if it differs from the default.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { finalizeCheckout, sq } from '../_shared/square.ts';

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

/**
 * Square's charged_through_date is the last day of the paid period; the next charge happens the following day in the
 * seller's time zone. Keep the plan on through that charge day plus one more (Square's first retry), so a practice
 * (and the families it includes) never drops to the trial for an evening between periods.
 */
const paidThrough = (ymd: string) => {
  const d = new Date(`${ymd}T23:59:59Z`);
  d.setUTCDate(d.getUTCDate() + 2);
  return d.toISOString();
};
/** The note a failed renewal leaves; a later paid renewal clears this one note and keeps any other (e.g. an admin's). */
const PAST_DUE_NOTE = 'A renewal payment failed.';
const later = (a: string | null | undefined, b: string) => (a && new Date(a).getTime() > new Date(b).getTime() ? a : b);

Deno.serve(async (req) => {
  const raw = await req.text();
  if (!(await validSignature(raw, req.headers.get('x-square-hmacsha256-signature')))) return new Response('unauthorized', { status: 401 });
  const ev = JSON.parse(raw) as Row;
  const obj = ev.data?.object ?? {};
  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const now = new Date().toISOString();
  const bySub = async (subId?: string) =>
    subId ? (await db.from('practice_billing').select('org_id, status').eq('square_subscription_id', subId).maybeSingle()).data : null;

  try {
    switch (ev.type) {
      // First payment: activates the plan even if the owner closed the page before returning.
      case 'payment.updated': {
        const p = obj.payment;
        if (p?.status === 'COMPLETED' && p.order_id) {
          const r = await finalizeCheckout(db, { orderId: p.order_id, paymentId: p.id });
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
        const { subscription } = await sq(`/v2/subscriptions/${subId}`);
        if (subscription?.charged_through_date) {
          // Never shorten: an admin extension or a longer paid period stays.
          const { data: org } = await db.from('organizations').select('plan_until').eq('id', b.org_id).single();
          await db.from('organizations').update({ plan_until: later(org?.plan_until, paidThrough(subscription.charged_through_date)) }).eq('id', b.org_id).throwOnError();
        }
        await db.from('practice_billing').update({ status: b.status === 'canceling' ? 'canceling' : 'active', last_payment_at: now, updated_at: now }).eq('org_id', b.org_id);
        await db.from('practice_billing').update({ note: null }).eq('org_id', b.org_id).eq('note', PAST_DUE_NOTE);
        break;
      }
      // A renewal charge failed: flag it. The plan keeps its current end date; Square retries per its settings.
      // The note is added only where there is none, so it never overwrites another (e.g. an admin's) note.
      case 'invoice.scheduled_charge_failed': {
        const b = await bySub(obj.invoice?.subscription_id);
        if (b) {
          await db.from('practice_billing').update({ status: 'past_due', updated_at: now }).eq('org_id', b.org_id);
          await db.from('practice_billing').update({ note: PAST_DUE_NOTE }).eq('org_id', b.org_id).is('note', null);
        }
        break;
      }
      case 'subscription.updated': {
        const s = obj.subscription;
        const b = await bySub(s?.id);
        if (!b) break;
        if (s.status === 'CANCELED' || s.status === 'DEACTIVATED') {
          await db.from('practice_billing').update({ status: 'canceled', updated_at: now }).eq('org_id', b.org_id);
        } else if (s.canceled_date && b.status !== 'canceled') {
          await db.from('practice_billing').update({ status: 'canceling', updated_at: now }).eq('org_id', b.org_id);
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
async function flagUnknown(db: Row, invoice: Row | undefined, now: string) {
  const subId = invoice?.subscription_id;
  const customer = invoice?.primary_recipient?.customer_id;
  console.error('square invoice for an untracked subscription', subId, customer);
  if (!subId || !customer) return;
  await db
    .from('practice_billing')
    .update({ note: `Square charged a subscription FamilyBridge isn't tracking (${subId}) — cancel it in Square if it's a duplicate.`, updated_at: now })
    .eq('square_customer_id', customer);
}
