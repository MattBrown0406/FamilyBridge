// Round 3 (gaps): the SOS card could offer "Buy — $399" from a count read days earlier (the Help tab stays open behind
// the others), and the purchase went ahead without asking the server again: a family whose subscription had renewed
// since, or who had been given a free session, paid for one it didn't need. And a purchase was only marked once the
// store answered, so an app killed while it settled came back offering to buy again.
// Everything here is faked: no store, no server, no session.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadModule } from './helpers/module';
import { miniReact, nodes, texts } from './helpers/miniReact';
import * as careMap from '../src/store/careMap';

const flush = async () => { for (let i = 0; i < 8; i++) await new Promise((r) => setImmediate(r)); };
type Status = { configured: boolean; requires_plus?: boolean; premium?: boolean; included_remaining: number; credits: number };
const NONE: Status = { configured: true, premium: true, included_remaining: 0, credits: 0 };

/** The real store hook over a faked server, store and phone storage. `kept` is the phone's storage: it outlives the app. */
function store(o: { status: () => Status | null; buy: () => Promise<boolean>; kept?: Map<string, string>; now?: () => number }) {
  const kept = o.kept ?? new Map<string, string>();
  const buys: unknown[][] = [];
  let reads = 0;
  const RealDate = Date;
  const FakeDate = o.now ? Object.assign(function () { return new RealDate(o.now!()); }, { now: o.now }) : RealDate;
  const care = loadModule('src/store/useCare.ts', {
    react: { useCallback: (f: any) => f },
    '@/i18n': { __esModule: true, default: { t: (s: string) => s } },
    '@/lib/errors': { friendlyError: (m: string) => m }, '@/lib/id': { uid: () => 'id' }, '@/lib/scores': { canManageFamily: () => true },
    '@/lib/supabase': { supabase: { rpc: async (name: string) => { assert.equal(name, 'crisis_line_status'); reads++; try { return { data: o.status(), error: null }; } catch (e) { return { data: null, error: e }; } } } },
    '@/store/careMap': { DEFAULT_SCOPES: {}, isLinkLive: () => true, messageTo: () => null, serverNowMs: () => Date.now() },
    '@/lib/purchases': { getCrisisPackage: async () => ({ identifier: 'sos' }), buyCrisisSession: async (...a: unknown[]) => { buys.push(a); return o.buy(); }, isPaymentPending: (e: any) => String(e?.code) === '20' },
    '@/store/FamilyStore': { useFamily: () => ({ state: { familyId: 'fam', members: [] }, me: { id: 'm1' }, mode: 'synced', update: () => {}, refresh: async () => {}, poll: async () => {} }) },
    '@react-native-async-storage/async-storage': { __esModule: true, default: { getItem: async (k: string) => kept.get(k) ?? null, setItem: async (k: string, v: string) => void kept.set(k, v) } },
  }, { setTimeout: (f: () => void) => setImmediate(f), Date: FakeDate }).useCare();
  return { care, buys, kept, reads: () => reads };
}
const marked = (kept: Map<string, string>) => (JSON.parse(kept.get('fb.sosBought') ?? '[]') as [string, number][]).map(([f]) => f);

test('An unknown, closed or ineligible SOS allowance never authorizes a charge', async () => {
  for (const status of [null, { ...NONE, credits: -1 }, { ...NONE, included_remaining: NaN },
    { ...NONE, configured: false }, { ...NONE, requires_plus: true, premium: false }]) {
    const s = store({ status: () => status, buy: async () => true });
    assert.equal(await s.care.buyExtraSession(), status && (!status.configured || status.requires_plus) ? 'unavailable' : 'error');
    assert.deepEqual(s.buys, []);
    assert.deepEqual(marked(s.kept), []);
  }
});

test('SOS buy: a credit or an included session on the server means nothing is bought', async () => {
  for (const status of [{ ...NONE, credits: 1 }, { ...NONE, included_remaining: 1 }]) {
    const s = store({ status: () => status, buy: async () => true });
    assert.equal(await s.care.buyExtraSession(), 'covered');
    assert.deepEqual(s.buys, [], 'the store is never asked');
    assert.equal(s.care.creditPending(), false);
    assert.deepEqual(marked(s.kept), []);
  }
});

test("SOS buy: when the server can't say what the family has, $399 isn't charged on a guess", async () => {
  const s = store({ status: () => { throw new Error('offline'); }, buy: async () => true });
  assert.equal(await s.care.buyExtraSession(), 'error');
  assert.deepEqual(s.buys, []);
});

test('SOS buy: with nothing to use the purchase goes ahead, marked on the phone before the store is asked', async () => {
  let during: { pending: boolean; kept: string[] } | null = null;
  const s: ReturnType<typeof store> = store({ status: () => NONE, buy: async () => { await flush(); during = { pending: s.care.creditPending(), kept: marked(s.kept) }; return false; } });
  assert.equal(await s.care.buyExtraSession(), 'cancelled');
  assert.deepEqual(s.buys, [[{ identifier: 'sos' }, 'fam']]);
  assert.deepEqual(during, { pending: true, kept: ['fam'] }, 'in progress while the store has it');
  // Cancelled: nothing was bought, so buying is on offer again at once.
  assert.equal(s.care.creditPending(), false);
  await flush();
  assert.deepEqual(marked(s.kept), []);
});

test('SOS buy: a purchase the store refuses clears the mark; one it holds for approval keeps it', async () => {
  const failed = store({ status: () => NONE, buy: async () => { throw Object.assign(new Error('store problem'), { code: '2' }); } });
  assert.equal(await failed.care.buyExtraSession(), 'error');
  assert.equal(failed.care.creditPending(), false);
  const held = store({ status: () => NONE, buy: async () => { throw Object.assign(new Error('ask to buy'), { code: '20' }); } });
  assert.equal(await held.care.buyExtraSession(), 'held');
  assert.equal(held.care.creditPending(), true);
  assert.equal(await held.care.buyExtraSession(), 'pending', 'no second purchase while the first waits for approval');
  assert.equal(held.buys.length, 1);
});

test('SOS buy: paid, and the credit shows on the server: ok, with the purchase still marked until a session opens', async () => {
  let credits = 0;
  const s = store({ status: () => ({ ...NONE, credits }), buy: async () => { credits = 1; return true; } });
  assert.equal(await s.care.buyExtraSession(), 'ok');
  assert.equal(s.buys.length, 1);
  assert.equal(s.care.creditPending(), true);
});

test('SOS buy: the app killed while the purchase settles comes back with it still marked, and never buys again', async () => {
  const kept = new Map<string, string>();
  let t = Date.parse('2026-12-02T18:00:00Z');
  const first = store({ status: () => NONE, buy: () => new Promise<boolean>(() => {}), kept, now: () => t });
  void first.care.buyExtraSession(); // the store's sheet is up; the app is killed here
  await flush();
  assert.deepEqual(marked(kept), ['fam'], 'on the phone before the store answered');

  // Started again a minute later: the credit hasn't reached the server yet.
  t += 60e3;
  const again = store({ status: () => NONE, buy: async () => true, kept, now: () => t });
  await again.care.whenCreditKnown();
  assert.equal(again.care.creditPending(), true);
  assert.equal(await again.care.buyExtraSession(), 'pending');
  assert.deepEqual(again.buys, [], 'no second charge');

  // If nothing was paid after all, buying is on offer again ten minutes after the first try, not thirty.
  t += 10 * 60e3;
  assert.equal(again.care.creditPending(), false);
});

// ---- The card ----

function card(o: { status: () => Promise<any>; buyExtraSession: () => Promise<string>; startCrisis?: () => Promise<any>; pending?: () => boolean }) {
  const m = miniReact();
  const care = { links: [], orgs: [], staff: [], tasks: [], messages: [], sessions: [], access: [], handoffs: [] };
  const opened: unknown[] = [];
  let back: () => void = () => {};
  const { CrisisReach } = loadModule('src/components/care/CrisisReach.tsx', {
    '@expo/vector-icons': { Ionicons: 'I' }, 'expo-router': { router: { push: (x: unknown) => opened.push(x) } }, react: m.react, 'react/jsx-runtime': { jsx: m.jsx, jsxs: m.jsx, Fragment: 'F' },
    'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) }, 'react-native': { ActivityIndicator: 'AI', Platform: { OS: 'ios' }, StyleSheet: { create: (s: any) => s }, Text: 'Text', View: 'View' },
    '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }), '@/lib/dates': { dayKey: () => '', fmtDay: () => '' }, '@/lib/errors': { urgentSendFailure: () => '' }, '@/lib/id': { uid: () => 'id' },
    '@/lib/limits': { LIMITS: { message: 4000 }, limitTyped: (_a: string, b: string) => b, overLimit: () => false },
    '@/lib/purchases': { getCrisisPackage: async () => ({ product: { priceString: '$399' } }) }, '@/lib/useNow': { useNow: () => Date.now() },
    '@/lib/useOnReturn': { useOnReturn: (fn: () => void) => { back = fn; } },
    '@/components/care/HandoffReview': { HandoffReview: 'HR' }, '@/store/careMap': careMap, '@/store/FamilyStore': { useFamily: () => ({ mode: 'synced' }) },
    '@/store/useCare': { useCare: () => ({ care, crisisStatus: o.status, sendUrgent: async () => true, startCrisis: o.startCrisis ?? (async () => ({ orgId: 'o' })), buyExtraSession: o.buyExtraSession, creditPending: o.pending ?? (() => false), creditArrived: () => {}, whenCreditKnown: async () => {} }) },
    '@/theme': { colors: {}, space: () => 0 },
    // The card's own five-second check for the credit isn't what these tests watch (and would keep the run open).
  }, { setInterval: () => 0, clearInterval: () => {} });
  const view = () => m.render(() => CrisisReach());
  const button = (title: string) => nodes(view()).find((x: any) => x.props?.title === title);
  return { view, button, opened, comeBack: () => back() };
}
const USED = { configured: true, requiresPlus: false, premium: true, includedRemaining: 0, credits: 0 };

test('SOS card: coming back to the screen reads the count again, so Buy goes once the subscription has renewed', async () => {
  let status = { ...USED };
  const c = card({ status: async () => status, buyExtraSession: async () => 'cancelled' });
  c.view(); await flush();
  assert.ok(c.button('sos.buyButton'), 'used up: Buy is on offer');
  // Overnight the subscription renews: a new included session. The tab was open the whole time.
  status = { ...USED, includedRemaining: 1 };
  c.view();
  assert.ok(c.button('sos.buyButton'), 'still the old count until the screen comes back');
  c.comeBack(); await flush();
  assert.equal(c.button('sos.buyButton'), undefined);
  assert.ok(c.button('sos.founderButton'), 'Start is offered, with nothing to pay');
});

test('SOS card: Buy pressed on an old count starts the session the family already has, and nothing is bought', async () => {
  let starts = 0;
  let status = { ...USED };
  const asked: string[] = [];
  const c = card({
    status: async () => status,
    // The store hook's own answer once it has asked the server (tested above).
    buyExtraSession: async () => { asked.push('buy'); return 'covered'; },
    startCrisis: async () => { starts++; return { orgId: 'crisis-org' }; },
  });
  c.view(); await flush();
  status = { ...USED, credits: 1 }; // a free session given while the tab sat open
  await c.button('sos.buyButton').props.onPress(); await flush();
  assert.deepEqual(asked, ['buy']);
  assert.equal(starts, 1, 'the session starts');
  assert.equal(c.opened.length, 1, 'and its conversation opens');
  assert.ok(!texts(c.view()).includes('sos.error'));
});

test('SOS card: coming back while a purchase settles shows it as on its way, never Buy', async () => {
  let pending = false;
  const c = card({ status: async () => USED, buyExtraSession: async () => 'cancelled', pending: () => pending });
  c.view(); await flush();
  assert.ok(c.button('sos.buyButton'));
  pending = true;
  c.comeBack(); await flush();
  assert.equal(c.button('sos.buyButton'), undefined);
  assert.ok(texts(c.view()).includes('sos.purchasePending'));
});
