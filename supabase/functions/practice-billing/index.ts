// Practice plan billing for the practice owner.
//   status   { orgId }                         → plan, dates, how it's paid, and whether it renews; while a plan that
//                                                ended is in its 3 days to renew: gracePlan, graceUntil
//   checkout { orgId, plan, period, returnUrl? } → a hosted Square checkout URL for the first period
//                                                (409 checkout_finishing while an earlier paid checkout is being finished)
//   finalize { checkoutId }                    → activate a paid checkout (the return page calls this; no sign-in needed)
//   cancel   { orgId }                         → stop renewing on Square; the plan runs to the end of what's paid
//                                                (409 billing_changed if a plan change saved a newer subscription meanwhile)
// Deployed with --no-verify-jwt; owner actions check the caller's session here.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { BillingChangedError, cancelSquareSubscription, createCheckout, finalizeCheckout, isPeriod, isPlan, SquareError, squareConfigured, unfinishedCheckout } from '../_shared/square.ts';
import { readJson, SMALL_BODY, tooLarge } from '../_shared/body.ts';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });
// Where Square sends the owner after paying. Only FamilyBridge's own pages are accepted from the client.
// Practice owners pay on familybridgeapp.com/practice-billing (the Lovable site) or in the web app
// (familybridge-app.vercel.app); Lovable previews and localhost are for testing.
const DEFAULT_RETURN = Deno.env.get('PRACTICE_BILLING_RETURN_URL') ?? 'https://familybridgeapp.com/practice-billing/complete';
// SquareError messages written by _shared/square.ts itself (safe to show); any other is Square's own text.
const OWN_MESSAGES = ['Square is not set up yet.', 'Could not reach billing. Please try again.'];
/** A plan that ended still counts as paid for 3 days (org_plan_active, 20261125000000_practice_rules.sql). */
const PLAN_GRACE_MS = 3 * 864e5;
const RETURN_OK = /^(https:\/\/((www|app)\.)?familybridgeapp\.com|https:\/\/familybridge-app\.vercel\.app|https:\/\/[a-z0-9-]+\.(lovable\.app|lovableproject\.com)|http:\/\/localhost:\d+)\//;

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  const url = Deno.env.get('SUPABASE_URL')!;
  const db = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const got = await readJson(req, SMALL_BODY);
  if (!got.ok && got.tooLarge) return tooLarge(CORS);
  const body = (got.ok ? got.value : null) ?? {};

  try {
    if (body.action === 'finalize') {
      if (typeof body.checkoutId !== 'string' || !/^[0-9a-f-]{36}$/i.test(body.checkoutId)) return json({ error: 'bad checkout' }, 400);
      try {
        return json(await finalizeCheckout(db, { checkoutId: body.checkoutId }));
      } catch (e) {
        // The owner was sent here after paying, and a failure is retried (Square resends the payment webhook, which
        // finishes the checkout): "still processing", never "didn't go through", so they don't pay a second time.
        console.error('practice-billing finalize', body.checkoutId, e);
        return json({ ok: false, pending: true, error: 'Still finishing this checkout.' });
      }
    }

    // Everything else is for the practice owner.
    const auth = req.headers.get('Authorization') ?? '';
    const { data: u } = await createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!).auth.getUser(auth.replace(/^Bearer\s+/i, ''));
    if (!u?.user) return json({ error: 'Please sign in first.' }, 401);
    if (typeof body.orgId !== 'string') return json({ error: 'bad practice' }, 400);
    const { data: me, error: meErr } = await db.from('org_staff').select('role, status').eq('org_id', body.orgId).eq('user_id', u.user.id).maybeSingle();
    // A failed read isn't "not the owner" or "no such practice": the same "try again" as the billing read below.
    if (meErr) {
      console.error('practice-billing staff read', meErr.message);
      return json({ error: 'Something went wrong. Please try again.' }, 502);
    }
    if (me?.role !== 'owner' || me.status !== 'active') return json({ error: 'Only the practice owner can manage the plan.' }, 403);
    const { data: org, error: orgErr } = await db.from('organizations').select('id, name, plan, plan_until, billing_period').eq('id', body.orgId).maybeSingle();
    if (orgErr) {
      console.error('practice-billing practice read', orgErr.message);
      return json({ error: 'Something went wrong. Please try again.' }, 502);
    }
    if (!org) return json({ error: 'Practice not found.' }, 404);
    const { data: bill, error: billErr } = await db.from('practice_billing').select('source, status, plan, period, note, square_subscription_id').eq('org_id', body.orgId).maybeSingle();
    // Without it the apple_active / already_on_plan guards below can't be checked: never start a checkout blind.
    if (billErr) {
      console.error('practice-billing read', billErr.message);
      return json({ error: 'Something went wrong. Please try again.' }, 502);
    }
    const active = org?.plan && org.plan !== 'none' && org.plan_until && new Date(org.plan_until).getTime() > Date.now();
    // An App Store plan that is still live (not 'canceled') renews there, so a Square checkout would charge twice. A
    // canceled one is not held, even with a leftover Square subscription on file (a takeover whose cancel failed): the
    // new checkout's renewal cancels that previous subscription (or notes it for an admin). The app reads this as
    // `appleActive` (status) to match the checkout's apple_active.
    const appleActive = !!active && bill?.source === 'apple' && bill.status !== 'canceled';
    // The plan ended, but its 3 days to renew haven't: the database still counts it as paid (families keep their Plus,
    // the family limit stays), so the app says "renew by", not "ended". `plan`/`planUntil` keep their meaning (what is
    // paid for now), for the builds that read only those.
    const endedAt = org.plan && org.plan !== 'none' && org.plan_until ? new Date(org.plan_until).getTime() : NaN;
    const inGrace = !active && endedAt <= Date.now() && Date.now() < endedAt + PLAN_GRACE_MS;

    switch (body.action) {
      case 'status':
        return json({
          plan: active ? org.plan : 'none',
          planUntil: active ? org.plan_until : null,
          billingPeriod: active ? org.billing_period : null,
          lastPlan: bill?.plan ?? null,
          lastPeriod: bill?.period ?? null,
          source: bill?.source ?? null,
          status: bill?.status ?? null,
          appleActive,
          // A Square subscription on file that still charges: one that renews or is retrying a failed renewal, and the
          // previous plan's subscription kept on a 'manual' record (a plan change whose card couldn't be saved leaves
          // it running, _shared/square.ts saveRenewal). The app offers "Stop renewal" for it.
          squareRenews: bill?.source === 'square' && !!bill.square_subscription_id && ['active', 'past_due', 'manual'].includes(bill.status),
          gracePlan: inGrace ? org.plan : null,
          graceUntil: inGrace ? new Date(endedAt + PLAN_GRACE_MS).toISOString() : null,
          squareReady: squareConfigured(),
        });

      case 'checkout': {
        if (!isPlan(body.plan) || !isPeriod(body.period)) return json({ error: 'bad plan' }, 400);
        if (appleActive) return json({ error: 'apple_active' }, 409);
        if (active && bill?.source === 'square' && bill.status === 'active' && bill.plan === body.plan && bill.period === body.period) return json({ error: 'already_on_plan' }, 409);
        // An earlier payment is still being finished: paying again would charge twice.
        if (await unfinishedCheckout(db, org.id)) return json({ error: 'checkout_finishing' }, 409);
        const returnUrl = typeof body.returnUrl === 'string' && RETURN_OK.test(body.returnUrl) ? body.returnUrl : DEFAULT_RETURN;
        const out = await createCheckout(db, { orgId: org.id, orgName: org.name, plan: body.plan, period: body.period, email: u.user.email ?? null, userId: u.user.id, returnUrl });
        return json(out);
      }

      case 'cancel':
        // The owner's Cancel is about the plan they saw: a plan change saved meanwhile is not cancelled with it.
        return json({ ok: await cancelSquareSubscription(db, body.orgId, { followNewer: false }) });

      default:
        return json({ error: 'unknown action' }, 400);
    }
  } catch (e) {
    if (e instanceof BillingChangedError) return json({ error: 'billing_changed' }, 409);
    // Square's own wording (and its error detail) is for the logs, never the browser: only this code's own messages go back.
    console.error('practice-billing', body.action, e instanceof Error ? e.message : e, e instanceof SquareError ? JSON.stringify(e.detail ?? null) : e);
    return json({ error: e instanceof SquareError && OWN_MESSAGES.includes(e.message) ? e.message : 'Something went wrong. Please try again.' }, 502);
  }
});
