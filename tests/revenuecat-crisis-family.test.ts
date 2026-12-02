// Credits are per family, and the app waits for an extra SOS session's credit in the family on screen: the webhook
// credits the family the app tagged on the purchase (when the buyer is an active member of it), else the family where
// the buyer last started an SOS session, else their oldest family.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadModule } from './helpers/module';

type Row = Record<string, any>;
const U = '00000000-0000-0000-0000-0000000000bb';
const CRISIS = 'com.familybridgeapp.app.crisis_moderation_daily';

const logged: unknown[][] = [];
/** Accounts deleted since (crisis_credits.purchased_by references auth.users). */
const deletedUsers: string[] = [];
function load(tables: Record<string, Row[]>, failing: string[] = []) {
  const from = (t: string) => {
    const f: ((r: Row) => boolean)[] = [];
    let op = 'select', val: Row = {}, lim = 0, ord: [string, boolean] | null = null, one = false;
    const run = () => {
      if (failing.includes(t)) return { data: null, error: { message: `${t} failed` } };
      const rows = (tables[t] ??= []);
      if (op === 'upsert') {
        if (t === 'crisis_credits' && val.purchased_by && deletedUsers.includes(val.purchased_by)) return { data: null, error: { message: 'violates foreign key constraint', code: '23503' } };
        rows.push({ ...val });
        return { data: null, error: null };
      }
      let out = rows.filter((r) => f.every((fn) => fn(r)));
      if (ord) { const [c, asc] = ord; out = [...out].sort((a, b) => (a[c] < b[c] ? -1 : a[c] > b[c] ? 1 : 0) * (asc ? 1 : -1)); }
      if (one) return { data: out[0] ?? null, error: null };
      return { data: lim ? out.slice(0, lim) : out, error: null };
    };
    const q: any = {
      select: () => q,
      order: (c: string, o?: { ascending?: boolean }) => ((ord = [c, o?.ascending !== false]), q),
      eq: (c: string, v: unknown) => (f.push((r) => r[c] === v), q),
      in: (c: string, vs: unknown[]) => (f.push((r) => vs.includes(r[c])), q),
      limit: (n: number) => ((lim = n), q),
      maybeSingle: () => ((one = true), q),
      upsert: (v: Row) => ((op = 'upsert'), (val = v), q),
      then: (res: any, rej: any) => { try { res(run()); } catch (e) { rej(e); } },
    };
    return q;
  };
  let handler: any;
  const env: Record<string, string> = { REVENUECAT_WEBHOOK_SECRET: 's', SUPABASE_URL: 'https://x', SUPABASE_SERVICE_ROLE_KEY: 'k' };
  loadModule('supabase/functions/revenuecat-webhook/index.ts', {
    'npm:@supabase/supabase-js@2': { createClient: () => ({ from, rpc: async () => ({ data: null, error: null }) }) },
    '../_shared/square.ts': { cancelSquareSubscription: async () => true, paidThrough: (x: string) => x, sq: async () => ({}), SQUARE_CANCEL_FAILED_NOTE: 'n' },
  }, { Deno: { env: { get: (k: string) => env[k] }, serve: (h: any) => { handler = h; } }, console: { ...console, error: (...a: unknown[]) => { logged.push(a); } } });
  const buy = async (attrs?: Row) => {
    const event = { type: 'NON_RENEWING_PURCHASE', app_user_id: U, product_id: CRISIS, transaction_id: 'T1', ...(attrs ? { subscriber_attributes: attrs } : {}) };
    const r = await handler(new Request('https://x', { method: 'POST', headers: { Authorization: 's' }, body: JSON.stringify({ event }) }));
    return { status: r.status, text: await r.text(), credited: (tables.crisis_credits ?? []).map((c) => c.family_id) };
  };
  return buy;
}

const twoFamilies = () => ({
  family_members: [
    { id: 'mA', family_id: 'famA', user_id: U, status: 'active', created_at: '2026-01-01' },
    { id: 'mB', family_id: 'famB', user_id: U, status: 'active', created_at: '2026-06-01' },
    { id: 'mX', family_id: 'famX', user_id: U, status: 'left', created_at: '2026-07-01' },
  ],
  crisis_sessions: [] as Row[],
  crisis_credits: [] as Row[],
});

test('SOS credit: lands in the family the app tagged on the purchase, not the buyer\'s oldest', async () => {
  const r = await load(twoFamilies())({ crisis_family: { value: 'famB', updated_at_ms: 1 } });
  assert.deepEqual([r.status, r.text, r.credited], [200, 'credit granted', ['famB']]);
});

test('SOS credit: a tag naming a family the buyer isn\'t active in is ignored (attributes are client-written)', async () => {
  assert.deepEqual((await load(twoFamilies())({ crisis_family: { value: 'famX' } })).credited, ['famA'], 'left that family');
  assert.deepEqual((await load(twoFamilies())({ crisis_family: { value: 'someone-elses' } })).credited, ['famA']);
});

test('SOS credit without a tag: the family where the buyer last started an SOS session, else the oldest', async () => {
  const t = twoFamilies();
  t.crisis_sessions.push(
    { family_id: 'famA', started_by: 'mA', started_at: '2026-10-01T00:00:00Z' },
    { family_id: 'famB', started_by: 'mB', started_at: '2026-10-30T00:00:00Z' },
    { family_id: 'famA', started_by: 'other', started_at: '2026-10-31T00:00:00Z' },
  );
  assert.deepEqual((await load(t)()).credited, ['famB']);
  assert.deepEqual((await load(twoFamilies())()).credited, ['famA'], 'no session started anywhere: oldest family, as before');
});

test('SOS credit without a tag: a failed session read answers 500 so RevenueCat retries (never a guessed family)', async () => {
  const r = await load(twoFamilies(), ['crisis_sessions'])();
  assert.equal(r.status, 500);
  assert.deepEqual(r.credited, []);
});

test('the app tags an extra SOS purchase with the family on screen before buying', async () => {
  process.env.EXPO_PUBLIC_REVENUECAT_IOS_KEY = 'test-key';
  const calls: unknown[][] = [];
  const purchases = (setFails: boolean) => loadModule('src/lib/purchases.ts', {
    'react-native': { Platform: { select: (o: any) => o.ios } },
    'react-native-purchases': {
      PRODUCT_CATEGORY: {},
      setAttributes: async (a: Row) => { calls.push(['setAttributes', a]); if (setFails) throw new Error('not configured'); },
      purchasePackage: async (p: Row) => (calls.push(['purchasePackage', p.identifier]), {}),
    },
  });
  assert.equal(await purchases(false).buyCrisisSession({ identifier: 'sos' }, 'famB'), true);
  assert.deepEqual(calls, [['setAttributes', { crisis_family: 'famB' }], ['purchasePackage', 'sos']]);
  calls.length = 0;
  assert.equal(await purchases(true).buyCrisisSession({ identifier: 'sos' }, 'famB'), true, 'a failed tag never blocks the purchase');
  assert.deepEqual(calls.map((c) => c[0]), ['setAttributes', 'purchasePackage']);

  const passed: unknown[][] = [];
  const care = loadModule('src/store/useCare.ts', {
    react: { useCallback: (f: any) => f },
    '@/i18n': { __esModule: true, default: { t: (s: string) => s } },
    '@/lib/errors': { friendlyError: (m: string) => m },
    '@/lib/id': { uid: () => 'id' },
    '@/lib/scores': { canManageFamily: () => true },
    '@/lib/supabase': { supabase: { rpc: async () => ({ data: { configured: true, credits: 0, included_remaining: 0 }, error: null }) } },
    '@/store/careMap': { DEFAULT_SCOPES: {}, isLinkLive: () => true, messageTo: () => null, serverNowMs: () => Date.now() },
    '@/lib/purchases': { buyCrisisSession: async (...a: unknown[]) => (passed.push(a), false), getCrisisPackage: async () => ({ identifier: 'sos' }) },
    '@/store/FamilyStore': { useFamily: () => ({ state: { familyId: 'famB', members: [] }, me: { id: 'm1' }, mode: 'synced', update: () => {}, refresh: async () => {}, poll: async () => {} }) },
  }).useCare();
  assert.equal(await care.buyExtraSession(), 'cancelled');
  assert.deepEqual(passed, [[{ identifier: 'sos' }, 'famB']]);
});

const FAM = '22222222-2222-2222-2222-222222222222';
test('SOS credit after the buyer left every family: the tagged family still gets it; with none, the transaction is logged for a refund', async () => {
  const left = () => ({ family_members: [{ id: 'mA', family_id: FAM, user_id: U, status: 'left', created_at: '2026-01-01' }], families: [{ id: FAM }], crisis_credits: [] as Row[] });
  const r = await load(left())({ crisis_family: { value: FAM } });
  assert.deepEqual([r.status, r.text, r.credited], [200, 'credit granted', [FAM]]);
  logged.length = 0;
  const gone = left();
  gone.families = [];
  const none = await load(gone)({ crisis_family: { value: FAM } });
  assert.deepEqual([none.status, none.text, none.credited], [200, 'no family', []]);
  assert.ok(logged.some((a) => JSON.stringify(a).includes('T1')), 'the transaction id is logged');
  logged.length = 0;
  assert.equal((await load(left())()).text, 'no family');
  assert.ok(logged.some((a) => JSON.stringify(a).includes('T1')));
});

test('SOS credit after the buyer left every family: a failed family read answers 500 (retried), not dropped', async () => {
  const r = await load({ family_members: [], families: [{ id: FAM }], crisis_credits: [] }, ['families'])({ crisis_family: { value: FAM } });
  assert.equal(r.status, 500);
});

test('SOS credit for a buyer whose account was deleted: the tagged family still gets it, with no buyer on record (not a 500 forever)', async () => {
  deletedUsers.push(U);
  try {
    const t = { family_members: [] as Row[], families: [{ id: FAM }], crisis_credits: [] as Row[] };
    const r = await load(t)({ crisis_family: { value: FAM } });
    assert.deepEqual([r.status, r.text, r.credited], [200, 'credit granted', [FAM]]);
    assert.equal(t.crisis_credits[0].purchased_by, null);
    // With the family gone too, the refund line is still logged.
    logged.length = 0;
    const none = await load({ family_members: [], families: [], crisis_credits: [] })({ crisis_family: { value: FAM } });
    assert.deepEqual([none.status, none.text], [200, 'no family']);
    assert.ok(logged.some((a) => JSON.stringify(a).includes('T1')));
  } finally {
    deletedUsers.length = 0;
  }
});
