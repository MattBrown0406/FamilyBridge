// Restore Purchases on a new account sends a TRANSFER. The webhook only moved what it had on file for the old account:
// with that account deleted (its rows go with it), or a purchase never under an account of ours, the new account was
// given nothing until its next renewal, while RevenueCat (and the app) said the purchase was restored. It now reads what
// the new account holds from RevenueCat itself (REVENUECAT_SECRET_API_KEY), and stays as it was when it can't.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadModule } from './helpers/module';

type Row = Record<string, any>;
const NEW = '00000000-0000-0000-0000-0000000000bb';
const OLD = '00000000-0000-0000-0000-0000000000aa';
const F = 'fam-1';
const ORG = 'org-1';
const PLUS = 'com.familybridgeapp.app.plus_monthly';
const PRACTICE = 'com.familybridgeapp.app.practice_monthly';
const CRISIS = 'com.familybridgeapp.app.crisis_moderation_daily';
const DAY = 864e5;
const iso = (ms: number) => new Date(ms).toISOString();

function makeDb(tables: Record<string, Row[]>) {
  const key: Record<string, string> = { plus_subscribers: 'user_id', family_subscriptions: 'family_id', practice_billing: 'org_id' };
  const writes: string[] = [];
  const from = (t: string) => {
    const f: ((r: Row) => boolean)[] = [];
    let op = 'select', val: Row = {}, one = false, lim = 0;
    const run = () => {
      const rows = (tables[t] ??= []);
      if (op !== 'select') writes.push(`${op} ${t}`);
      const match = rows.filter((r) => f.every((fn) => fn(r)));
      if (op === 'update') { match.forEach((r) => Object.assign(r, val)); return { data: match, error: null }; }
      if (op === 'upsert') { const k = key[t] ?? 'id'; const ex = rows.find((r) => r[k] === val[k]); if (ex) Object.assign(ex, val); else rows.push({ ...val }); return { data: null, error: null }; }
      if (op === 'delete') { tables[t] = rows.filter((r) => !match.includes(r)); return { data: null, error: null }; }
      const out = lim ? match.slice(0, lim) : match;
      return { data: one ? out[0] ?? null : out, error: null };
    };
    const q: any = {
      select: () => q, order: () => q,
      eq: (c: string, v: unknown) => (f.push((r) => r[c] === v), q),
      not: (c: string, _o: string, v: unknown) => (f.push((r) => (r[c] ?? null) !== v), q),
      gt: (c: string, v: any) => (f.push((r) => r[c] > v), q), is: (c: string, v: unknown) => (f.push((r) => (r[c] ?? null) === v), q),
      in: (c: string, vs: unknown[]) => (f.push((r) => vs.includes(r[c])), q),
      limit: (n: number) => ((lim = n), q),
      update: (v: Row) => ((op = 'update'), (val = v), q),
      upsert: (v: Row) => ((op = 'upsert'), (val = v), q),
      delete: () => ((op = 'delete'), q),
      maybeSingle: () => ((one = true), q), single: () => ((one = true), q),
      then: (res: any, rej: any) => { try { res(run()); } catch (e) { rej(e); } },
    };
    return q;
  };
  return { db: { from, rpc: async () => ({ data: null, error: null }) }, writes };
}

/** RevenueCat's GET /v1/subscribers/{id} answer, with these subscriptions. */
const subscriber = (subscriptions: Record<string, Row>) => ({ request_date: iso(Date.now()), subscriber: { original_app_user_id: NEW, entitlements: {}, non_subscriptions: {}, subscriptions } });
const running = (o: Row = {}) => ({ expires_date: iso(Date.now() + 20 * DAY), purchase_date: iso(Date.now() - 10 * DAY), original_purchase_date: iso(Date.now() - 100 * DAY), is_sandbox: false, refunded_at: null, store: 'app_store', ...o });

function load(o: { key?: string | null; store?: () => Promise<Response> | Response; tables?: Record<string, Row[]> } = {}) {
  const tables: Record<string, Row[]> = {
    family_members: [{ family_id: F, user_id: NEW, status: 'active', created_at: '2026-01-01' }],
    plus_subscribers: [], family_subscriptions: [], practice_billing: [], org_staff: [], organizations: [],
    ...(o.tables ?? {}),
  };
  const { db, writes } = makeDb(tables);
  const asked: { url: string; auth: string | null }[] = [];
  const logs: string[] = [];
  let handler: any;
  const env: Record<string, string> = { REVENUECAT_WEBHOOK_SECRET: 's', SUPABASE_URL: 'https://x', SUPABASE_SERVICE_ROLE_KEY: 'k', ...(o.key === null ? {} : { REVENUECAT_SECRET_API_KEY: o.key ?? 'sk_test' }) };
  const fetchFake = async (url: string, init: any) => {
    asked.push({ url: String(url), auth: init?.headers?.Authorization ?? null });
    return (o.store ?? (() => Response.json(subscriber({}))))();
  };
  loadModule('supabase/functions/revenuecat-webhook/index.ts', {
    'npm:@supabase/supabase-js@2': { createClient: () => db },
    '../_shared/square.ts': { cancelSquareSubscription: async () => true, paidThrough: (x: string) => x, sq: async () => ({}), SQUARE_CANCEL_FAILED_NOTE: 'n', addNote: (n: string) => n, withoutNotes: (...n: string[]) => n, editNote: async () => {} },
  }, { Deno: { env: { get: (k: string) => env[k] }, serve: (h: any) => { handler = h; } }, fetch: fetchFake, console: { ...console, error: (...a: unknown[]) => { logs.push(a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ')); }, log: () => {} } });
  const transfer = async (fromIds: string[] = [OLD], extra: Row = {}) => {
    const r = await handler(new Request('https://x', { method: 'POST', headers: { Authorization: 's' }, body: JSON.stringify({ event: { type: 'TRANSFER', transferred_from: fromIds, transferred_to: [NEW], ...extra } }) }));
    return { status: r.status, text: await r.text() };
  };
  return { transfer, tables, writes, asked, logs };
}

test('the old account was deleted (nothing on file): the new account gets the Plus RevenueCat says it holds, and so does its family', async () => {
  const until = Date.now() + 20 * DAY;
  const since = Date.now() - 10 * DAY;
  const h = load({ store: () => Response.json(subscriber({ [PLUS]: running({ expires_date: iso(until), purchase_date: iso(since) }) })) });
  const r = await h.transfer();
  assert.deepEqual([r.status, r.text], [200, 'transferred']);
  assert.deepEqual(h.asked, [{ url: `https://api.revenuecat.com/v1/subscribers/${NEW}`, auth: 'Bearer sk_test' }], 'asked once, for the new account, with the secret key');
  assert.equal(h.tables.plus_subscribers.length, 1);
  const mine = h.tables.plus_subscribers[0];
  assert.deepEqual([mine.user_id, mine.product_id, mine.active_until, mine.period_start], [NEW, PLUS, iso(until), iso(since)]);
  const fam = h.tables.family_subscriptions[0];
  assert.deepEqual([fam.family_id, fam.subscriber_user_id, fam.active_until], [F, NEW, iso(until)], 'the family has Plus now, not at the next renewal');
  // RevenueCat sending it again changes nothing.
  const again = await h.transfer();
  assert.equal(again.status, 200);
  assert.equal(h.tables.plus_subscribers.length, 1);
  assert.equal(h.tables.plus_subscribers[0].active_until, iso(until));
});

test('a purchase that was never under an account of ours (no account id in transferred_from) is read the same way', async () => {
  const h = load({ store: () => Response.json(subscriber({ [PLUS]: running() })) });
  const r = await h.transfer(['$RCAnonymousID:0123456789abcdef0123456789abcdef']);
  assert.deepEqual([r.status, r.text], [200, 'transferred']);
  assert.equal(h.tables.plus_subscribers[0]?.user_id, NEW);
  assert.equal(h.tables.family_subscriptions[0]?.family_id, F);
  // RevenueCat has nothing running for it: nothing to do, as before.
  const none = load({});
  assert.deepEqual(await none.transfer(['$RCAnonymousID:x']), { status: 200, text: 'ignored' });
  assert.deepEqual(none.writes, []);
});

test('only what is really held counts: not a sandbox, refunded or ended subscription, not an SOS session, never shorter than its own', async () => {
  const notHeld = load({ store: () => Response.json(subscriber({
    [PLUS]: running({ is_sandbox: true }),
    'com.familybridgeapp.app.plus_annual': running({ refunded_at: iso(Date.now() - DAY) }),
    'com.familybridgeapp.app.plus_old': running({ expires_date: iso(Date.now() - DAY) }),
    'com.familybridgeapp.app.lifetime': running({ expires_date: null }),
    [CRISIS]: running(),
  })) });
  assert.equal((await notHeld.transfer()).status, 200);
  assert.deepEqual(notHeld.tables.plus_subscribers, []);
  assert.deepEqual(notHeld.tables.family_subscriptions, []);
  // The longest-running of two is the one recorded.
  const longer = Date.now() + 200 * DAY;
  const two = load({ store: () => Response.json(subscriber({ [PLUS]: running(), 'com.familybridgeapp.app.plus_annual': running({ expires_date: iso(longer) }) })) });
  await two.transfer();
  assert.deepEqual([two.tables.plus_subscribers[0].product_id, two.tables.plus_subscribers[0].active_until], ['com.familybridgeapp.app.plus_annual', iso(longer)]);
  // The new account's own subscription on file runs longer: kept.
  const own = iso(Date.now() + 300 * DAY);
  const keeps = load({ store: () => Response.json(subscriber({ [PLUS]: running() })), tables: { plus_subscribers: [{ user_id: NEW, product_id: 'own', active_until: own, period_start: null }] } });
  await keeps.transfer();
  assert.deepEqual([keeps.tables.plus_subscribers[0].product_id, keeps.tables.plus_subscribers[0].active_until], ['own', own]);
});

test('something on file for the old account moves as before, with no question to RevenueCat', async () => {
  const until = iso(Date.now() + 15 * DAY);
  const h = load({ tables: { plus_subscribers: [{ user_id: OLD, product_id: PLUS, active_until: until, period_start: '2026-11-01T00:00:00.000Z' }] } });
  const r = await h.transfer();
  assert.deepEqual([r.status, r.text], [200, 'transferred']);
  assert.deepEqual(h.asked, []);
  assert.deepEqual(h.tables.plus_subscribers.map((p) => [p.user_id, p.active_until]), [[NEW, until]]);
  assert.equal(h.tables.family_subscriptions[0].active_until, until);
  // An App Store practice plan on file for the old account, and no Plus: also no question (carryPracticePlan's business).
  const plan = load({ tables: { practice_billing: [{ org_id: 'org-old', source: 'apple', apple_user_id: OLD, status: 'canceled' }] } });
  assert.equal((await plan.transfer()).status, 200);
  assert.deepEqual(plan.asked, []);
  assert.equal(plan.tables.practice_billing[0].apple_user_id, NEW, 'what is left on the old account follows the purchase');
});

test('no REVENUECAT_SECRET_API_KEY, or one RevenueCat refuses: as before (nothing granted, 200), with a log line that says what to set', async () => {
  const h = load({ key: null });
  const r = await h.transfer();
  assert.deepEqual([r.status, r.text], [200, 'transferred']);
  assert.deepEqual(h.asked, []);
  assert.deepEqual(h.tables.plus_subscribers, []);
  assert.equal(h.logs.length, 1);
  assert.match(h.logs[0], /REVENUECAT_SECRET_API_KEY is not set/);
  assert.match(h.logs[0], new RegExp(NEW));
  const refused = load({ store: () => new Response('{"code":7225,"message":"Invalid API Key."}', { status: 401 }) });
  assert.deepEqual(await refused.transfer(), { status: 200, text: 'transferred' });
  assert.deepEqual(refused.tables.plus_subscribers, []);
  assert.match(refused.logs[0], /RevenueCat refused REVENUECAT_SECRET_API_KEY/);
});

test('RevenueCat can\'t be reached, or answers something unreadable: 500, so RevenueCat sends the transfer again, and that one grants it', async () => {
  let n = 0;
  const h = load({ store: () => { n++; if (n === 1) throw new TypeError('fetch failed'); if (n === 2) return new Response('busy', { status: 503 }); if (n === 3) return new Response('<html>', { status: 200 }); return Response.json(subscriber({ [PLUS]: running() })); } });
  for (let i = 0; i < 3; i++) {
    const r = await h.transfer();
    assert.equal(r.status, 500, `try ${i + 1}`);
    assert.deepEqual(h.tables.plus_subscribers, []);
  }
  assert.equal((await h.transfer()).status, 200);
  assert.equal(h.tables.plus_subscribers[0]?.user_id, NEW);
});

test('a sandbox transfer still moves and reads nothing', async () => {
  const h = load({ store: () => Response.json(subscriber({ [PLUS]: running() })) });
  assert.deepEqual(await h.transfer([OLD], { environment: 'SANDBOX' }), { status: 200, text: 'sandbox: transfer ignored' });
  assert.deepEqual(h.asked, []);
  assert.deepEqual(h.writes, []);
});

test('a practice plan held at the store goes to the practice the new account owns, when that practice has none running', async () => {
  const until = Date.now() + 25 * DAY;
  const since = Date.now() - 5 * DAY;
  const store = () => Response.json(subscriber({ [PRACTICE]: running({ expires_date: iso(until), purchase_date: iso(since) }) }));
  const owner = { org_staff: [{ org_id: ORG, user_id: NEW, role: 'owner', status: 'active', created_at: '2026-01-01' }] };
  const h = load({ store, tables: { ...owner, organizations: [{ id: ORG, plan: 'none', plan_until: null }] } });
  assert.deepEqual(await h.transfer(), { status: 200, text: 'transferred' });
  const org = h.tables.organizations[0];
  assert.deepEqual([org.plan, org.plan_until, org.billing_period], ['practice', iso(until), 'monthly']);
  const bill = h.tables.practice_billing[0];
  assert.deepEqual([bill.org_id, bill.source, bill.apple_user_id, bill.plan, bill.period, bill.status, bill.purchased_at], [ORG, 'apple', NEW, 'practice', 'monthly', 'active', iso(since)]);
  assert.deepEqual(h.tables.plus_subscribers, [], 'a practice plan is not Family Plus');

  // A practice with a plan running (paid another way, or set by an admin) is left exactly as it is.
  const paid = iso(Date.now() + 60 * DAY);
  const has = load({ store, tables: { ...owner, organizations: [{ id: ORG, plan: 'organization', plan_until: paid }], practice_billing: [{ org_id: ORG, source: 'square', status: 'active' }] } });
  assert.equal((await has.transfer()).status, 200);
  assert.deepEqual([has.tables.organizations[0].plan, has.tables.organizations[0].plan_until], ['organization', paid]);
  assert.equal(has.tables.practice_billing[0].source, 'square');
  // The account owns no practice: nothing to give it to.
  const none = load({ store });
  assert.equal((await none.transfer()).status, 200);
  assert.deepEqual(none.tables.practice_billing, []);
  // Already on file as paying for a practice: its own events look after that one.
  const mine = load({ store, tables: { ...owner, organizations: [{ id: ORG, plan: 'none', plan_until: null }], practice_billing: [{ org_id: 'org-other', source: 'apple', apple_user_id: NEW, status: 'active' }] } });
  assert.equal((await mine.transfer()).status, 200);
  assert.equal(mine.tables.organizations[0].plan, 'none');
});
