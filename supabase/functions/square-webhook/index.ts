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

/** The plan is paid through the day before the subscription's next charge (Square's charged_through_date). */
const endOf = (ymd: string) => new Date(`${ymd}T23:59:59Z`).toISOString();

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
        if (p?.status === 'COMPLETED' && p.order_id) await finalizeCheckout(db, { orderId: p.order_id });
        break;
      }
      // A renewal was paid: extend the plan to the new charged-through date.
      case 'invoice.payment_made': {
        const subId = obj.invoice?.subscription_id;
        const b = await bySub(subId);
        if (!b) break;
        const { subscription } = await sq(`/v2/subscriptions/${subId}`);
        if (subscription?.charged_through_date) await db.from('organizations').update({ plan_until: endOf(subscription.charged_through_date) }).eq('id', b.org_id);
        await db.from('practice_billing').update({ status: b.status === 'canceling' ? 'canceling' : 'active', last_payment_at: now, note: null, updated_at: now }).eq('org_id', b.org_id);
        break;
      }
      // A renewal charge failed: flag it. The plan keeps its current end date; Square retries per its settings.
      case 'invoice.scheduled_charge_failed': {
        const b = await bySub(obj.invoice?.subscription_id);
        if (b) await db.from('practice_billing').update({ status: 'past_due', note: 'A renewal payment failed.', updated_at: now }).eq('org_id', b.org_id);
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
