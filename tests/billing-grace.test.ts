import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { loadModule } from './helpers/module';

// December 2 (round 2): after a failed renewal ran past the plan's paid-through date, the billing screen said the
// plan had ended (the database still counts it for 3 days) and offered no way to stop the Square renewal, which was
// still set to charge. The practice-billing function now reports the 3 days to renew, and the screen offers "Stop
// renewal" for any Square subscription that still charges.
type Row = Record<string, any>;
const DAY = 864e5;

function status(org: Row, bill: Row | null) {
  let handler: any;
  const tables: Record<string, Row | null> = { org_staff: { role: 'owner', status: 'active' }, organizations: { id: 'o1', name: 'P', billing_period: 'monthly', ...org }, practice_billing: bill };
  const from = (t: string) => {
    const q: any = { select: () => q, eq: () => q, maybeSingle: async () => ({ data: tables[t] ?? null, error: null }), single: async () => ({ data: tables[t] ?? null, error: null }) };
    return q;
  };
  loadModule('supabase/functions/practice-billing/index.ts', {
    'npm:@supabase/supabase-js@2': { createClient: () => ({ from, auth: { getUser: async () => ({ data: { user: { id: 'u1', email: 'o@example.com' } } }) } }) },
    '../_shared/square.ts': { BillingChangedError: class extends Error {}, SquareError: class extends Error {}, cancelSquareSubscription: async () => true, createCheckout: async () => ({}), finalizeCheckout: async () => ({}), isPeriod: () => true, isPlan: () => true, squareConfigured: () => true, unfinishedCheckout: async () => false },
  }, { Deno: { env: { get: () => 'x' }, serve: (h: any) => { handler = h; } } });
  return handler(new Request('https://x', { method: 'POST', headers: { Authorization: 'Bearer t' }, body: JSON.stringify({ action: 'status', orgId: 'o1' }) })).then((r: Response) => r.json());
}
const at = (days: number) => new Date(Date.now() + days * DAY).toISOString();
const square = (s: string) => ({ source: 'square', status: s, plan: 'solo', period: 'monthly', note: null });

test('practice-billing status: a plan that ended is in its 3 days to renew, as org_plan_active counts them', async () => {
  // Paid: as before, and no grace.
  const paid = await status({ plan: 'solo', plan_until: at(5) }, square('active'));
  assert.deepEqual([paid.plan, paid.gracePlan, paid.graceUntil], ['solo', null, null]);
  // Ended a day ago: still none/null for the builds that read only plan and planUntil, plus which plan and until when.
  const ended = at(-1);
  const grace = await status({ plan: 'solo', plan_until: ended }, square('past_due'));
  assert.deepEqual([grace.plan, grace.planUntil, grace.gracePlan, grace.status, grace.source], ['none', null, 'solo', 'past_due', 'square']);
  assert.equal(new Date(grace.graceUntil).getTime(), new Date(ended).getTime() + 3 * DAY);
  assert.equal(grace.appleActive, false);
  // More than 3 days ago: over.
  const over = await status({ plan: 'solo', plan_until: at(-4) }, square('past_due'));
  assert.deepEqual([over.plan, over.gracePlan, over.graceUntil, over.lastPlan, over.status], ['none', null, null, 'solo', 'past_due']);
  // A plan an admin granted (no billing record) has its 3 days too; no plan has none.
  const granted = await status({ plan: 'practice', plan_until: at(-2) }, null);
  assert.deepEqual([granted.gracePlan, granted.status], ['practice', null]);
  const none = await status({ plan: 'none', plan_until: null }, null);
  assert.deepEqual([none.gracePlan, none.graceUntil], [null, null]);
  // The 3 days are the database's: org_plan_active (20261125000000_practice_rules.sql).
  assert.match(readFileSync('supabase/migrations/20261125000000_practice_rules.sql', 'utf8'), /org_plan_active[\s\S]{0,200}plan_until \+ interval '3 days' > now\(\)/);
});

test('billing phases: what the screen says follows the plan, its 3 days to renew, and whether Square still charges', () => {
  const b = loadModule('src/lib/billingPhase.ts', {});
  const now = Date.now();
  assert.equal(b.billingPhase({ plan: 'solo', planUntil: at(5) }, now), 'paid');
  assert.equal(b.billingPhase({ plan: 'none', planUntil: null, gracePlan: 'solo', graceUntil: at(2) }, now), 'grace');
  assert.equal(b.billingPhase({ plan: 'none', planUntil: null, gracePlan: 'solo', graceUntil: at(-1) }, now), 'ended', 'a status read before the 3 days ran out');
  assert.equal(b.billingPhase({ plan: 'none', planUntil: null, lastPlan: 'solo' }, now), 'ended');
  assert.equal(b.billingPhase({ plan: 'none', planUntil: null }, now), 'trial', 'an older function, or never a paid plan');
  for (const [source, s, renews] of [['square', 'active', true], ['square', 'past_due', true], ['square', 'canceling', false], ['square', 'canceled', false], ['square', 'manual', false], ['apple', 'active', false], [null, null, false]] as const) {
    assert.equal(b.renewsOnSquare({ source, status: s }), renews, `${source} ${s}`);
  }
  assert.equal(b.renewsOnSquare(null), false);
  assert.equal(b.graceLine({ source: 'square', status: 'past_due' }), 'pastDue');
  assert.equal(b.graceLine({ source: 'square', status: 'active' }), 'renewing');
  assert.equal(b.graceLine({ source: 'square', status: 'canceling' }), 'ended');
  assert.equal(b.graceLine({ source: 'apple', status: 'past_due' }), 'ended');
  assert.equal(b.graceLine({ source: null, status: null }), 'ended');
});

/** The real billing screen on the web, with the plan the function reported. */
function mount(read: Row, cancel: () => Promise<unknown> = async () => ({ ok: true })) {
  const types = loadModule('src/types.ts', {});
  const slots: any[] = []; let at_ = 0; let effects: any[] = []; const prev: Record<number, any[]> = {};
  const react = {
    useState: (init: any) => { const k = at_++; if (!(k in slots)) slots[k] = typeof init === 'function' ? init() : init; return [slots[k], (v: any) => { slots[k] = typeof v === 'function' ? v(slots[k]) : v; }]; },
    useRef: (init: any) => { const k = at_++; if (!(k in slots)) slots[k] = { current: init }; return slots[k]; },
    useCallback: (f: any, deps: any[]) => { const k = at_++; const c = slots[k]; if (!c || deps.some((d, j) => d !== c.deps[j])) slots[k] = { f, deps }; return slots[k].f; },
    useEffect: (fn: any, deps?: any[]) => { effects.push({ k: at_++, fn, deps }); },
  };
  const el = (type: any, props: any) => ({ type, props });
  let cancels = 0;
  const { default: Screen } = loadModule('app/pro/billing.tsx', {
    'expo-router': { Stack: { Screen: 'S' }, router: {}, useLocalSearchParams: () => ({}) },
    react, 'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' },
    'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) },
    'react-native': { ActivityIndicator: 'AI', Linking: {}, Platform: { OS: 'web' }, Text: 'T', View: 'V' },
    '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }),
    '@/lib/dates': { dayKey: () => '', fmtDay: () => '' }, '@/lib/legal': { PRIVACY_URL: 'p', TERMS_URL: 't' },
    '@/lib/practiceBilling': { billingStatus: async () => ({ squareReady: true, billingPeriod: null, ...read }), cancelRenewal: async () => (cancels++, cancel()), startCheckout: async () => ({ url: '' }) },
    '@/lib/purchases': { buyStoreProduct: async () => false, getPracticeProducts: async () => [], PRACTICE_PRODUCTS: [], purchasesAvailable: false },
    '@/store/FamilyStore': { useFamily: () => ({ mode: 'pro' }) },
    '@/components/pro/ProNotLoaded': { ProNotLoaded: 'ProNotLoaded' }, '@/store/ProStore': { usePro: () => ({ pro: { org: { id: 'o1' } }, me: { role: 'owner' }, refresh: async () => {} }) },
    '@/theme': { colors: {}, space: () => 0 },
    '@/types': types,
  });
  const find = (n: any, pred: (p: any) => boolean): any => { if (!n || typeof n !== 'object') return null; if (Array.isArray(n)) { for (const x of n) { const r = find(x, pred); if (r) return r; } return null; } if (n.props && pred(n.props)) return n.props; return find(n.props?.children, pred); };
  const render = () => { at_ = 0; effects = []; const tree = Screen(); for (const e of effects) { const p = prev[e.k]; if (!e.deps || !p || e.deps.some((d: any, j: number) => d !== p[j])) { prev[e.k] = e.deps; e.fn(); } } return tree; };
  return { render, shown: (s: string) => !!find(render(), (p) => p.children === s), button: (title: string) => find(render(), (p) => p.title === title), cancels: () => cancels };
}
const tick = () => new Promise<void>((r) => setImmediate(r));

test('billing screen: a failed renewal past its paid-through date says "renew by", and the Square renewal can be stopped', async () => {
  const s = mount({ plan: 'none', planUntil: null, lastPlan: 'solo', lastPeriod: 'monthly', source: 'square', status: 'past_due', gracePlan: 'solo', graceUntil: at(2) });
  s.render(); await tick();
  assert.ok(s.shown('plan.names.solo'), 'the plan is still named');
  assert.ok(s.shown('billing.grace.pastDue'));
  assert.ok(!s.shown('billing.lapsed'), 'not "ended": the plan counts for 3 more days');
  assert.ok(s.shown('billing.pastDueCard'), 'how to pay with another card');
  s.button('billing.cancel').onPress();
  assert.ok(s.shown('billing.cancelConfirmGrace'), 'not "stays active through" a date that has passed');
  await s.button('billing.cancelYes').onPress(); await tick();
  assert.equal(s.cancels(), 1);
  assert.ok(s.shown('billing.cancelledLapsed'));
  assert.ok(!s.shown('billing.cancelled'));
});

test('billing screen: once the 3 days are over it says ended, and a Square renewal still set up can still be stopped', async () => {
  const s = mount({ plan: 'none', planUntil: null, lastPlan: 'practice', lastPeriod: 'monthly', source: 'square', status: 'past_due', gracePlan: null, graceUntil: null });
  s.render(); await tick();
  assert.ok(s.shown('billing.lapsed'));
  assert.ok(s.shown('billing.stillRenewing'), 'a payment that goes through would turn the plan back on');
  s.button('billing.cancel').onPress();
  assert.ok(s.shown('billing.cancelConfirmEnded'));
  await s.button('billing.cancelYes').onPress(); await tick();
  assert.equal(s.cancels(), 1);
});

test('billing screen: nothing to stop once the renewal is stopped, on the App Store, or on a paid-up plan it is as before', async () => {
  for (const read of [
    { plan: 'none', planUntil: null, lastPlan: 'solo', source: 'square', status: 'canceling', gracePlan: 'solo', graceUntil: at(1) },
    { plan: 'none', planUntil: null, lastPlan: 'solo', source: 'square', status: 'canceled' },
    { plan: 'none', planUntil: null, lastPlan: 'solo', source: 'apple', status: 'past_due', appleActive: false },
    { plan: 'none', planUntil: null, source: null, status: null },
  ]) {
    const s = mount(read);
    s.render(); await tick();
    assert.equal(s.button('billing.cancel'), null, JSON.stringify(read));
    assert.ok(!s.shown('billing.stillRenewing'), JSON.stringify(read));
  }
  const ended = mount({ plan: 'none', planUntil: null, lastPlan: 'solo', source: 'square', status: 'canceling', gracePlan: 'solo', graceUntil: at(1) });
  ended.render(); await tick();
  assert.ok(ended.shown('billing.grace.ended'));
  const paid = mount({ plan: 'solo', planUntil: at(9), billingPeriod: 'monthly', source: 'square', status: 'active' });
  paid.render(); await tick();
  assert.ok(paid.shown('plan.names.solo'));
  paid.button('billing.cancel').onPress();
  assert.ok(paid.shown('billing.cancelConfirm'));
  await paid.button('billing.cancelYes').onPress(); await tick();
  assert.ok(paid.shown('billing.cancelled'));
});

test('billing wording for the 3 days to renew and a renewal still set up is there in English and Spanish', () => {
  for (const l of ['en', 'es']) {
    const b = JSON.parse(readFileSync(`src/locales/${l}/pro.json`, 'utf8')).billing;
    for (const k of ['pastDue', 'renewing', 'ended']) assert.match(b.grace[k], /\{\{date\}\}/, `${l} grace.${k}`);
    for (const k of ['stillRenewing', 'stillRenewingApp', 'cancelConfirmEnded', 'cancelledLapsed']) assert.ok(b[k], `${l} ${k}`);
    assert.match(b.cancelConfirmGrace, /\{\{date\}\}/, l);
  }
});

// December 2 (round 3): a plan change whose card couldn't be saved leaves the new plan 'manual' with the previous
// plan's subscription still charging. The status read as "doesn't renew", so the owner had no way to stop it.
test('practice-billing status: says whether a Square subscription on file still charges (squareRenews)', async () => {
  const on = (s: string, sub: string | null, source = 'square') => status({ plan: 'practice', plan_until: at(20) }, { source, status: s, plan: 'practice', period: 'monthly', note: null, square_subscription_id: sub });
  assert.equal((await on('manual', 'SUB_OLD')).squareRenews, true, 'the previous subscription kept under a manual plan');
  assert.equal((await on('manual', null)).squareRenews, false, 'a manual plan with nothing on file');
  assert.equal((await on('active', 'SUB')).squareRenews, true);
  assert.equal((await on('past_due', 'SUB')).squareRenews, true);
  assert.equal((await on('canceling', 'SUB')).squareRenews, false);
  assert.equal((await on('canceled', 'SUB')).squareRenews, false);
  assert.equal((await on('active', 'SUB_LEFTOVER', 'apple')).squareRenews, false, 'an App Store plan is managed with Apple');
  assert.equal((await status({ plan: 'practice', plan_until: at(20) }, null)).squareRenews, false, 'a plan an admin granted');
});

test('billing phases: the server\'s squareRenews decides what Stop renewal covers; an older function is read as before', () => {
  const b = loadModule('src/lib/billingPhase.ts', {});
  assert.equal(b.renewsOnSquare({ source: 'square', status: 'manual', squareRenews: true }), true);
  assert.equal(b.renewsOnSquare({ source: 'square', status: 'manual', squareRenews: false }), false);
  assert.equal(b.renewsOnSquare({ source: 'square', status: 'manual' }), false, 'older function: manual never renews');
  assert.equal(b.renewsOnSquare({ source: 'square', status: 'active' }), true, 'older function: as before');
  assert.equal(b.renewsOnSquare({ source: 'square', status: 'active', squareRenews: false }), false);
  assert.equal(b.oldPlanRenews({ source: 'square', status: 'manual', squareRenews: true }), true);
  assert.equal(b.oldPlanRenews({ source: 'square', status: 'manual', squareRenews: false }), false);
  assert.equal(b.oldPlanRenews({ source: 'square', status: 'active', squareRenews: true }), false);
});

test('billing screen: under a plan that doesn\'t renew, the earlier plan\'s renewal that still charges can be stopped, and is named', async () => {
  const s = mount({ plan: 'practice', planUntil: at(20), billingPeriod: 'monthly', source: 'square', status: 'manual', squareRenews: true });
  s.render(); await tick();
  assert.ok(s.shown('plan.names.practice'));
  assert.ok(s.shown('billing.oldRenewal'), 'says the earlier plan still charges');
  s.button('billing.cancel').onPress();
  assert.ok(s.shown('billing.cancelConfirmOld'), 'the confirmation is about the earlier plan\'s renewal');
  await s.button('billing.cancelYes').onPress(); await tick();
  assert.equal(s.cancels(), 1);
  // A manual plan with nothing left charging: no button, no note.
  const quietPlan = mount({ plan: 'practice', planUntil: at(20), billingPeriod: 'monthly', source: 'square', status: 'manual', squareRenews: false });
  quietPlan.render(); await tick();
  assert.equal(quietPlan.button('billing.cancel'), null);
  assert.ok(!quietPlan.shown('billing.oldRenewal'));
  for (const l of ['en', 'es']) {
    const billing = JSON.parse(readFileSync(`src/locales/${l}/pro.json`, 'utf8')).billing;
    assert.ok(billing.oldRenewal, `${l} oldRenewal`);
    assert.match(billing.cancelConfirmOld, /\{\{date\}\}/, l);
  }
});
