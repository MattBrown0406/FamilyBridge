// The app asks the notify function to push a family event, and used to ask once and never look at the answer: a dropped
// connection or an Expo outage (which the function answers with a 5xx "so the app can try again") lost "needs the family
// right now" or "asked for help" for good. It now asks again, three tries over about half a minute, and only when
// asking again can't push twice.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { loadModule } from './helpers/module';

const responseLike = loadModule('src/lib/responseLike.ts', {});
const load = (supabase: unknown = null) => loadModule('src/lib/notify.ts', { '@/lib/responseLike': responseLike, '@/lib/supabase': { supabase } });
const { deliverNotify, NOTIFY_RETRY_MS } = load();

/** invoke's error for an HTTP answer (the Response rides on `context`), and for a connection that never answered. */
const http = (status: number, body: unknown = {}) => ({ error: { name: 'FunctionsHttpError', context: new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }) } });
const noAnswer = () => ({ error: { name: 'FunctionsFetchError', context: new TypeError('Network request failed') } });

function run(event: string, answers: (() => unknown)[], o: { account?: () => string | null } = {}) {
  const waits: number[] = [];
  let asks = 0;
  const done = deliverNotify(event, 'row-1', {
    invoke: async () => { const a = answers[Math.min(asks, answers.length - 1)]; asks++; return a() as any; },
    account: async () => (o.account ?? (() => 'user-a'))(),
    wait: async (ms: number) => { waits.push(ms); },
  });
  return { done, waits, asks: () => asks };
}

test('answered the first time: one ask, no waiting', async () => {
  const r = run('moment', [() => ({ data: { sent: 2, failed: 0 }, error: null })]);
  assert.equal(await r.done, 'done');
  assert.equal(r.asks(), 1);
  assert.deepEqual(r.waits, []);
});

test('the function says nothing was sent (Expo down, a read failed): asked again, and the push goes out', async () => {
  const r = run('moment', [() => http(502, { error: 'push failed' }), () => http(503, { error: 'temporarily unavailable' }), () => ({ data: { sent: 1 }, error: null })]);
  assert.equal(await r.done, 'done');
  assert.equal(r.asks(), 3);
  assert.deepEqual(r.waits, [...NOTIFY_RETRY_MS]);
  assert.ok(NOTIFY_RETRY_MS.reduce((a: number, b: number) => a + b, 0) <= 30_000, 'three tries within about half a minute');
});

test('no answer at all (the connection dropped): asked again; it stops after three tries', async () => {
  const back = run('ask', [noAnswer, () => ({ data: { sent: 1 }, error: null })]);
  assert.equal(await back.done, 'done');
  assert.equal(back.asks(), 2);
  const down = run('ask', [noAnswer]);
  assert.equal(await down.done, 'unanswered');
  assert.equal(down.asks(), 3);
  // invoke itself throwing counts the same.
  const thrown = run('came_home', [() => { throw new TypeError('Network request failed'); }, () => ({ error: null })]);
  assert.equal(await thrown.done, 'done');
  assert.equal(thrown.asks(), 2);
});

test('a refusal is final: not signed in, not theirs, no such row, a bad request', async () => {
  for (const status of [400, 401, 403, 404]) {
    const r = run('win', [() => http(status, { error: 'x' })]);
    assert.equal(await r.done, 'done');
    assert.equal(r.asks(), 1, String(status));
  }
  // Turned away before it ran: nothing was sent, so it is asked again.
  const busy = run('win', [() => http(429), () => ({ error: null })]);
  assert.equal(await busy.done, 'done');
  assert.equal(busy.asks(), 2);
});

test('signed out (or another account signed in) while waiting: no more asks', async () => {
  let who: string | null = 'user-a';
  const waits: number[] = [];
  let asks = 0;
  const out = await deliverNotify('moment', 'row-1', {
    invoke: async () => { asks++; return http(502, { error: 'push failed' }); },
    account: async () => who,
    wait: async (ms: number) => { waits.push(ms); who = 'user-b'; },
  });
  assert.equal(out, 'failed');
  assert.equal(asks, 1);
  assert.equal(waits.length, 1);
});

test('asking again can never push twice: every event the app asks for is claimed by the function before it sends', () => {
  const fn = readFileSync('supabase/functions/notify/index.ts', 'utf8');
  const sync = readFileSync('src/store/sync.ts', 'utf8');
  // The events the app itself asks for (the others are announced by the database, and answered "sent by server").
  const type = sync.match(/export type NotifyEvent =([^;]+);/);
  assert.ok(type);
  const asked = [...type[1].matchAll(/'([a-z_]+)'/g)].map((m) => m[1]);
  const byServer = fn.match(/const workspace = ([^;]+);/);
  assert.ok(byServer);
  const fromApp = asked.filter((e) => !byServer[1].includes(`'${e}'`));
  // How each is claimed: push_claims (onceKey), the receipt's own claim, or a compare-and-set that is put back only
  // when no push was accepted.
  const onceKeyed = ['member_pending', 'finance_request', 'finance_vote', 'finance_receipt_decision', 'pause', 'appointment_missed', 'win', 'boundary_proposed', 'ask', 'pact_updated', 'trust_earned', 'moment', 'came_home'];
  const ownClaim = ['finance_receipt', 'warning_sign', 'location_request', 'location_answer'];
  assert.deepEqual([...fromApp].sort(), [...onceKeyed, ...ownClaim].sort(), 'every event the app asks for is listed here with its claim');
  // The join request is claimed per family, account and day (not per member row: cancelling and asking again makes a
  // new row at will).
  assert.match(fn, /event === 'member_pending'[\s\S]{0,700}onceKey = pendingOnceKey\(me\.family_id, me\.user_id \?\? me\.id, new Date\(\)\);/);
  assert.match(fn, /if \(event !== 'finance_receipt'\) onceKey = event === 'finance_vote' \? `\$\{row\.id\}:\$\{row\.status\}` : row\.id;/);
  assert.match(fn, /onceKey = event === 'ask' \?/);
  // A parent's decision on a receipt: once per decision (which one, and when it was made).
  assert.match(fn, /onceKey = `\$\{row\.id\}:\$\{decision\.kind\}:\$\{decision\.at\}`;/);
  assert.match(fn, /if \(!row\.told_family\) return json\(\{ sent: 0 \}\);\s*onceKey = row\.id;/);
  assert.match(fn, /onceKey = `\$\{familyId\}:\$\{home\.day\}:\$\{home\.from \?\? ''\}`;/);
  assert.match(fn, /admin\.rpc\('claim_receipt_push'/);
  assert.match(fn, /claim\.eq\('radar_alert_at', prev\)/);
  assert.match(fn, /await claim\('notified_at'\)/);
  assert.match(fn, /await claim\('answer_notified_at'\)/);
  // The claim comes before the send, and is given back only when no push was accepted.
  assert.ok(fn.indexOf("admin.rpc('claim_push'") < fn.indexOf('const sendPush = async'), 'claimed before sending');
  assert.match(fn, /if \(unclaim && \(push\.status === 'rejected' \|\| !push\.value\.sent\)\) await unclaim\(\);/);
  // The function's own 5xx answers, which the app takes as "nothing was sent".
  assert.match(fn, /return json\(\{ error: 'temporarily unavailable' \}, 503\);/);
  assert.match(fn, /return json\(\{ error: 'push failed' \}, 502\);/);
  assert.match(fn, /if \(failed && !sent\) return json\(\{ error: 'push failed', sent, failed \}, 502\);/);
});

test('a server from before the join request was claimed: an unanswered ask for it is not repeated, the function\'s own failure is', async () => {
  const lost = run('member_pending', [noAnswer, () => ({ error: null })]);
  assert.equal(await lost.done, 'unanswered');
  assert.equal(lost.asks(), 1, 'it may have gone out: the approvers aren\'t told twice');
  // A gateway error doesn't say whether the function ran: the same.
  const gateway = run('member_pending', [() => http(504, 'upstream timed out'), () => ({ error: null })]);
  assert.equal(await gateway.done, 'unanswered');
  assert.equal(gateway.asks(), 1);
  const failed = run('member_pending', [() => http(502, { error: 'push failed' }), () => ({ error: null })]);
  assert.equal(await failed.done, 'done');
  assert.equal(failed.asks(), 2);
  // For a claimed event a gateway error is asked again (a second ask can't push twice).
  const claimed = run('moment', [() => http(504, 'upstream timed out'), () => ({ error: null })]);
  assert.equal(await claimed.done, 'done');
  assert.equal(claimed.asks(), 2);
});

test('notifyFamily doesn\'t hold up its caller, and asks with the event and row id', async () => {
  const asked: unknown[] = [];
  const supabase = {
    functions: { invoke: async (name: string, o: unknown) => { asked.push([name, o]); return { data: { sent: 1 }, error: null }; } },
    auth: { getSession: async () => ({ data: { session: { user: { id: 'user-a' } } } }) },
  };
  const { notifyFamily } = load(supabase);
  assert.equal(notifyFamily('win', 'w1'), undefined);
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(asked, [['notify', { body: { event: 'win', id: 'w1' } }]]);
  // No backend (a demo-only build): nothing happens.
  assert.equal(load(null).notifyFamily('win', 'w1'), undefined);
});
