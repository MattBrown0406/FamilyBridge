import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { loadModule } from './helpers/module';
import { sharedPause } from './helpers/shared-pause';

// Year-end audit, server side: crisis pages that can be retried, who hears about money and missed appointments, Live
// Coaching's count, the admin lists' cap and the single crisis line. Everything runs against in-memory stubs; no test
// here can reach a real push, email or AI service (fetch is always injected).
type Row = Record<string, any>;

function notifyHarness(tables: Record<string, Row[]>, o: { failRead?: string; pushSent?: number; pushFailed?: number; emailSent?: number; user?: string } = {}) {
  const pushes: Row[][] = [];
  const updates: { table: string; val: Row; filters: Row }[] = [];
  const from = (t: string) => {
    const f: ((r: Row) => boolean)[] = [];
    const filters: Row = {};
    let one = false, op = 'select', val: Row = {};
    const q: any = {
      select: () => q, order: () => q, limit: () => q, not: () => q, neq: () => q, delete: () => q, gte: () => q,
      update: (v: Row) => ((op = 'update'), (val = v), q),
      is: (c: string, v: unknown) => ((filters[c] = v), f.push((r) => (r[c] ?? null) === v), q),
      eq: (c: string, v: unknown) => ((filters[c] = v), f.push((r) => r[c] === v), q),
      in: (c: string, vs: unknown[]) => (f.push((r) => vs.includes(r[c])), q),
      maybeSingle: () => ((one = true), q), single: () => ((one = true), q),
      then: (res: any) => {
        if (o.failRead === t && op === 'select') return res({ data: null, error: { message: `${t} read failed` } });
        const m = (tables[t] ?? []).filter((r) => f.every((fn) => fn(r)));
        if (op === 'update') { m.forEach((r) => Object.assign(r, val)); updates.push({ table: t, val, filters }); }
        return res({ data: one ? m[0] ?? null : m, error: null });
      },
    };
    return q;
  };
  const user = { id: o.user ?? 'u1' };
  // push_claims, as claim_push / release_push_claim keep it (20261128000100).
  const claims = new Set<string>();
  const rpc = async (name: string, a: Row) => {
    const k = `${a.p_event}|${a.p_key}`;
    if (name === 'claim_push') return claims.has(k) ? { data: false, error: null } : (claims.add(k), { data: true, error: null });
    if (name === 'release_push_claim') return (claims.delete(k), { data: null, error: null });
    return { data: null, error: { message: `unexpected rpc ${name}` } };
  };
  const db = { from, rpc, auth: { getUser: async () => ({ data: { user } }), admin: { getUserById: async (id: string) => ({ data: { user: { email: `${id}@example.com` } } }) } } };
  const env: Record<string, string> = { SUPABASE_URL: 'http://x', SUPABASE_SERVICE_ROLE_KEY: 'k', SUPABASE_ANON_KEY: 'a', INTERNAL_HOOK_SECRET: 'sec' };
  let handler: any;
  loadModule('supabase/functions/notify/index.ts', {
    'npm:@supabase/supabase-js@2': { createClient: () => db },
    '../_shared/email.ts': { esc: (s: string) => s, sendEmail: async () => ({ ok: true }), sendEach: async () => ({ sent: o.emailSent ?? 0, failed: 0 }) },
    '../_shared/pause.ts': sharedPause(),
    '../_shared/push.ts': { sendPush: async (_a: unknown, msgs: Row[]) => (pushes.push(msgs), { sent: o.pushSent ?? msgs.length, failed: o.pushFailed ?? 0, dead: [] }) },
  }, { Deno: { serve: (h: any) => (handler = h), env: { get: (k: string) => env[k] } }, fetch: async () => { throw new Error('no network in tests'); } });
  const call = async (headers: Row, body: Row) => {
    const e = console.error;
    console.error = () => {};
    try {
      const r: Response = await handler(new Request('http://x/notify', { method: 'POST', headers, body: JSON.stringify(body) }));
      return { status: r.status, body: await r.json() };
    } finally {
      console.error = e;
    }
  };
  return { call, pushes, updates, tables, claims };
}

const crisisTables = (): Record<string, Row[]> => ({
  family_links: [{ id: 'l1', family_id: 'f1', org_id: 'o1', kind: 'crisis', connected_by: 'm1' }],
  families: [{ id: 'f1', name: 'Fam' }],
  family_members: [{ id: 'm1', family_id: 'f1', user_id: 'u1', name: 'Ann', role: 'parent', status: 'active' }],
  org_staff: [{ id: 's1', org_id: 'o1', user_id: 'su', name: 'Pat', status: 'active' }],
  push_tokens: [{ user_id: 'su', token: 'T', locale: 'en' }],
  crisis_sessions: [{ id: 'cs1', link_id: 'l1', paged_at: null }, { id: 'cs0', link_id: 'l1', paged_at: 'earlier' }],
});
const internal = { 'x-internal-secret': 'sec' };

test('notify crisis: a failed link or staff read answers 5xx (never 404 or "nobody to tell"), and marks nothing paged', async () => {
  for (const failRead of ['family_links', 'org_staff']) {
    const h = notifyHarness(crisisTables(), { failRead });
    const r = await h.call(internal, { event: 'crisis_started', id: 'l1' });
    assert.ok(r.status >= 500, `${failRead}: ${r.status}`);
    assert.equal(h.tables.crisis_sessions[0].paged_at, null);
    assert.equal(h.pushes.length, 0);
  }
});

test('notify crisis: paged_at is set when a push is accepted, and only on sessions not yet paged', async () => {
  const h = notifyHarness(crisisTables());
  assert.equal((await h.call(internal, { event: 'crisis_started', id: 'l1' })).status, 200);
  assert.ok(h.tables.crisis_sessions[0].paged_at);
  assert.equal(h.tables.crisis_sessions[1].paged_at, 'earlier');
});

test('notify crisis: an email accepted counts as paged though Expo refused; nothing accepted leaves it for crisis-close', async () => {
  const mailed = notifyHarness(crisisTables(), { pushSent: 0, pushFailed: 1, emailSent: 1 });
  await mailed.call(internal, { event: 'crisis_started', id: 'l1' });
  assert.ok(mailed.tables.crisis_sessions[0].paged_at);
  const none = notifyHarness(crisisTables(), { pushSent: 0, pushFailed: 1, emailSent: 0 });
  const r = await none.call(internal, { event: 'crisis_started', id: 'l1' });
  assert.equal(r.status, 502);
  assert.equal(none.tables.crisis_sessions[0].paged_at, null);
  // No staff with a device or an address: nothing was refused, but nobody was reached either.
  const nobody = crisisTables();
  nobody.push_tokens = [];
  const quiet = notifyHarness(nobody);
  assert.equal((await quiet.call(internal, { event: 'crisis_started', id: 'l1' })).status, 200);
  assert.equal(quiet.tables.crisis_sessions[0].paged_at, null);
});

const money = (members: Row[], requester: string): Record<string, Row[]> => ({
  family_members: members.map((m) => ({ family_id: 'f1', status: 'active', ...m })),
  finance_requests: [{ id: 'r1', family_id: 'f1', requester_id: requester, amount: 5, purpose: 'gas', status: 'pending' }],
  push_tokens: members.filter((m) => m.user_id).map((m) => ({ user_id: m.user_id, token: `T-${m.id}`, locale: 'en' })),
});
const toldIn = (h: { pushes: Row[][] }) => (h.pushes[0] ?? []).map((m) => m.to).sort();

test('notify money: everyone who can vote is told: parents when there are any, else the other account holders, else the first in recovery', async () => {
  const withParent = notifyHarness(money([
    { id: 'p', user_id: 'u1', name: 'Mom', role: 'parent' }, { id: 'p2', user_id: 'u2', name: 'Dad', role: 'spouse' },
    { id: 's', user_id: 'u3', name: 'Sis', role: 'sibling' }, { id: 'r', user_id: 'u4', name: 'Sam', role: 'recovery' }], 'r'), { user: 'u4' });
  await withParent.call({ Authorization: 'Bearer x' }, { event: 'finance_request', id: 'r1' });
  assert.deepEqual(toldIn(withParent), ['T-p', 'T-p2']);

  const siblings = notifyHarness(money([
    { id: 'a', user_id: 'u1', name: 'Ann', role: 'sibling' }, { id: 'b', user_id: 'u2', name: 'Bea', role: 'sibling' }, { id: 'r', user_id: 'u3', name: 'Cal', role: 'recovery' }], 'r'), { user: 'u3' });
  await siblings.call({ Authorization: 'Bearer x' }, { event: 'finance_request', id: 'r1' });
  assert.deepEqual(toldIn(siblings), ['T-a', 'T-b']);

  const couple = notifyHarness(money([
    { id: 'late', user_id: 'u2', name: 'Roy', role: 'recovery', created_at: '2026-02-01' }, { id: 'early', user_id: 'u1', name: 'Rae', role: 'recovery', created_at: '2026-01-01' },
    { id: 'kid', user_id: null, name: 'Kid', role: 'child' }], 'late'), { user: 'u2' });
  await couple.call({ Authorization: 'Bearer x' }, { event: 'finance_request', id: 'r1' });
  assert.deepEqual(toldIn(couple), ['T-early']);
});

test('notify: a missed appointment is told to helpers, not to the person in recovery, whoever missed it', async () => {
  const tables = (missedBy: string) => ({
    family_members: [
      { id: 'p', family_id: 'f1', user_id: 'u1', name: 'Mom', role: 'parent', status: 'active' },
      { id: 'd', family_id: 'f1', user_id: 'u2', name: 'Dad', role: 'spouse', status: 'active' },
      { id: 'r', family_id: 'f1', user_id: 'u3', name: 'Sam', role: 'recovery', status: 'active' },
    ],
    appointments: [{ id: 'a1', family_id: 'f1', member_id: missedBy, status: 'missed', title: 'Therapy', kind: 'therapy' }],
    push_tokens: [{ user_id: 'u1', token: 'TP', locale: 'en' }, { user_id: 'u2', token: 'TD', locale: 'en' }, { user_id: 'u3', token: 'TR', locale: 'en' }],
  });
  const others = notifyHarness(tables('d'), { user: 'u1' });
  await others.call({ Authorization: 'Bearer x' }, { event: 'appointment_missed', id: 'a1' });
  assert.deepEqual(toldIn(others), [], 'the parent logged it, Dad missed it, and Sam isn\'t told');
  const sam = notifyHarness(tables('r'), { user: 'u1' });
  await sam.call({ Authorization: 'Bearer x' }, { event: 'appointment_missed', id: 'a1' });
  assert.deepEqual(toldIn(sam), ['TD']);
});

function crisisClose(unpaged: Row[], o: { respond?: (url: string) => Response | Promise<Response> } = {}) {
  const calls: { url: string; body: Row; secret: string | null }[] = [];
  const fetch = async (url: string, init: any) => {
    calls.push({ url: String(url), body: JSON.parse(init.body), secret: new Headers(init.headers).get('x-internal-secret') });
    return o.respond ? o.respond(String(url)) : new Response('{}');
  };
  const reads: Row[] = [];
  const from = (t: string) => {
    const r: Row = { t };
    reads.push(r);
    const q: any = {
      select: () => q, eq: () => q, in: () => q, gte: () => q, lte: () => q, order: () => q, limit: () => q, update: () => q, insert: () => q, or: () => q,
      maybeSingle: () => q, single: () => q,
      is: (c: string, v: unknown) => ((r[`is:${c}`] = v), q), not: (c: string, op: string) => ((r[`not:${c}`] = op), q),
      gt: (c: string, v: unknown) => ((r[`gt:${c}`] = v), q), lt: (c: string, v: unknown) => ((r[`lt:${c}`] = v), q),
      then: (res: any) => res({ data: t === 'crisis_sessions' && 'is:paged_at' in r ? unpaged : [], error: null }),
    };
    return q;
  };
  let handler: any;
  loadModule('supabase/functions/crisis-close/index.ts', {
    'npm:@anthropic-ai/sdk@0.137.0': { __esModule: true, default: class { messages = { create: async () => { throw new Error('no AI in tests'); } }; } },
    'npm:@supabase/supabase-js@2': { createClient: () => ({ from, auth: { admin: { getUserById: async () => ({ data: null, error: null }) } } }) },
    '../_shared/email.ts': { esc: (s: string) => s, sendEmail: async () => ({ ok: true }) },
  }, { Deno: { env: { get: (k: string) => ({ INTERNAL_HOOK_SECRET: 'sec', SUPABASE_URL: 'https://local.test', SUPABASE_SERVICE_ROLE_KEY: 'k' } as Row)[k] }, serve: (h: any) => { handler = h; } }, fetch });
  const run = async () => {
    const e = console.error;
    console.error = () => {};
    try {
      return await (await handler(new Request('https://x', { method: 'POST', headers: { 'x-internal-secret': 'sec' } }))).json();
    } finally {
      console.error = e;
    }
  };
  return { run, calls, reads };
}

test('crisis-close: a live session nobody was reached about is paged again, through notify, with the internal secret', async () => {
  const h = crisisClose([{ id: 'cs1', link_id: 'l1' }, { id: 'cs2', link_id: 'l2' }]);
  await h.run();
  assert.deepEqual(h.calls.map((c) => [c.url, c.body.event, c.body.id, c.secret]), [
    ['https://local.test/functions/v1/notify', 'crisis_started', 'l1', 'sec'],
    ['https://local.test/functions/v1/notify', 'crisis_started', 'l2', 'sec'],
  ]);
  const read = h.reads.find((r) => 'is:paged_at' in r)!;
  assert.equal(read['not:link_id'], 'is', 'a session whose link is gone has nobody to page');
  assert.ok(new Date(read['gt:ends_at']).getTime() <= Date.now(), 'only a session still running');
  assert.ok(new Date(read['lt:started_at']).getTime() < Date.now() - 60e3, 'not one whose first page may still be going out');
});

test('crisis-close: a page that fails never stops the reports', async () => {
  const h = crisisClose([{ id: 'cs1', link_id: 'l1' }], { respond: () => { throw new Error('down'); } });
  const out = await h.run();
  assert.equal(out.ok, true);
  assert.deepEqual(out.results.filter((r: string) => r.startsWith('page')), ['page cs1: failed']);
  const refused = crisisClose([{ id: 'cs1', link_id: 'l1' }], { respond: () => new Response('{}', { status: 502 }) });
  assert.deepEqual((await refused.run()).results.filter((r: string) => r.startsWith('page')), ['page cs1: 502']);
});

test('crisis-close: each transcript line records who wrote it, so it can be redacted if they delete their account', () => {
  assert.match(readFileSync('supabase/functions/crisis-close/index.ts', 'utf8'), /transcript = .*sender_member_id: m\.sender_member_id \?\? null/);
});

// The SDK's error classes, as @anthropic-ai/sdk shapes them: an API error carries the HTTP status; a connection error
// (and its timeout subclass) has none.
class APIError extends Error { constructor(readonly status?: number) { super(`api ${status}`); } }
class RateLimitError extends APIError { constructor() { super(429); } }
class APIConnectionError extends APIError { constructor() { super(undefined); } }
class APIConnectionTimeoutError extends APIConnectionError {}

function liveCoach(create: () => Promise<Row>) {
  const rpcs: [string, Row | undefined][] = [];
  const q: any = { select: () => q, eq: () => q, in: () => q, neq: () => q, then: (r: any) => r({ data: [], error: null }) };
  const sb = {
    auth: { getUser: async () => ({ data: { user: { id: 'u1', user_metadata: { ai_consent_at: 'x' } } } }) },
    from: () => q,
    rpc: async (name: string, args?: Row) => (rpcs.push([name, args]), { data: true, error: null }),
  };
  class Anthropic {
    static APIError = APIError; static RateLimitError = RateLimitError; static APIConnectionError = APIConnectionError; static APIConnectionTimeoutError = APIConnectionTimeoutError;
    messages = { create };
  }
  let handler: any;
  loadModule('supabase/functions/live-coach/index.ts', {
    'npm:@anthropic-ai/sdk@0.137.0': { default: Anthropic, __esModule: true },
    'npm:@supabase/supabase-js@2': { createClient: () => sb },
    '../_shared/plus.ts': { plusRequired: () => new Response('x', { status: 403 }) },
  }, { Deno: { env: { get: () => 'x' }, serve: (h: any) => { handler = h; } }, console: { ...console, error: () => {} } });
  const call = async (kind: string) => (await handler(new Request('https://x', { method: 'POST', headers: { Authorization: 'Bearer t' }, body: JSON.stringify({ kind, transcript: 'hello' }) }))).status;
  return { call, rpcs };
}
const good = async () => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'STATE: calm\nGood.' }] });
const usage = (h: { rpcs: [string, Row | undefined][] }, name: string) => h.rpcs.filter(([n]) => n === name).map(([, a]) => a);

test('live-coach: each kind is counted as itself, and a good answer is not given back', async () => {
  for (const kind of ['cue', 'help', 'debrief']) {
    const h = liveCoach(good);
    assert.equal(await h.call(kind), 200, kind);
    assert.deepEqual(usage(h, 'bump_live_usage'), [{ p_kind: kind }]);
    assert.deepEqual(usage(h, 'refund_live_usage'), []);
  }
});

test('live-coach: a use is given back only when the model was never reached', async () => {
  const unreached: [string, () => Promise<Row>][] = [
    ['connection failed', async () => { throw new APIConnectionError(); }],
    ['rate limited', async () => { throw new RateLimitError(); }],
    ['overloaded', async () => { throw new APIError(529); }],
  ];
  for (const [name, create] of unreached) {
    const h = liveCoach(create);
    await h.call('cue');
    assert.deepEqual(usage(h, 'refund_live_usage'), [{ p_user: 'u1', p_kind: 'cue' }], name);
  }
});

test('live-coach: once the model ran (refused, empty, cut off, timed out), the use counts', async () => {
  const ran: [string, string, () => Promise<Row>][] = [
    ['refused', 'cue', async () => ({ stop_reason: 'refusal', content: [] })],
    ['empty', 'cue', async () => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: '' }] })],
    ['only a state', 'help', async () => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'STATE: calm' }] })],
    ['debrief cut off', 'debrief', async () => ({ stop_reason: 'max_tokens', content: [{ type: 'text', text: 'STATE: calm\nHow it went' }] })],
    ['timed out', 'cue', async () => { throw new APIConnectionTimeoutError(); }],
    ['our own bug after the answer', 'cue', async () => ({ stop_reason: 'end_turn', content: null as unknown as Row[] })],
  ];
  for (const [name, kind, create] of ran) {
    const h = liveCoach(create);
    // A loop of such calls: every one is counted and none given back.
    for (let i = 0; i < 3; i++) await h.call(kind);
    assert.equal(usage(h, 'bump_live_usage').length, 3, name);
    assert.deepEqual(usage(h, 'refund_live_usage'), [], name);
  }
});

const ann = { id: 'm1', family_id: 'f1', user_id: 'u1', name: 'Ann', role: 'parent', status: 'active' };
const bo = { id: 'm2', family_id: 'f1', user_id: 'u2', name: 'Bo', role: 'sibling', status: 'active' };
const sam = { id: 'm3', family_id: 'f1', user_id: 'u3', name: 'Sam', role: 'recovery', status: 'active' };
const onceTables = (): Record<string, Row[]> => ({
  families: [{ id: 'f1', name: 'Fam', came_home: { from: 'treatment', day: new Date().toISOString().slice(0, 10) } }],
  family_members: [ann, bo, sam],
  push_tokens: [{ user_id: 'u1', token: 'TA', locale: 'en' }, { user_id: 'u2', token: 'TB', locale: 'en' }, { user_id: 'u3', token: 'TS', locale: 'en' }],
  wins: [{ id: 'w1', family_id: 'f1', member_id: 'm1', text: 'A good week' }],
  boundaries: [{ id: 'b1', family_id: 'f1' }],
  finance_requests: [{ id: 'r1', family_id: 'f1', requester_id: 'm3', amount: 5, purpose: 'gas', status: 'approved' }],
  family_pacts: [{ id: 'p1', family_id: 'f1', member_id: 'm1', version: 2 }],
  trust_steps: [{ id: 't1', family_id: 'f1', member_id: 'm1', status: 'earned', title: 'Car keys' }],
  appointments: [{ id: 'a1', family_id: 'f1', member_id: 'm3', status: 'missed' }],
  asks: [{ id: 'k1', family_id: 'f1', member_id: 'm1', kind: 'ask', response: 'holding' }],
  chat_messages: [{ id: 'c1', family_id: 'f1', kind: 'pause', posted_by: null, text: 'Pause: money, 24 hours' }],
  family_moments: [{ id: 'mo1', family_id: 'f1', member_id: 'm1', told_family: true }],
});

test('notify: an event announced once per row is not sent again with the same id', async () => {
  const cases: [string, string][] = [
    ['win', 'w1'], ['boundary_proposed', 'b1'], ['finance_request', 'r1'], ['finance_vote', 'r1'], ['pact_updated', 'p1'],
    ['trust_earned', 't1'], ['came_home', 'f1'], ['appointment_missed', 'a1'], ['ask', 'k1'], ['pause', 'c1'], ['moment', 'mo1'],
  ];
  for (const [event, id] of cases) {
    // Sam asks for the money (the parents are told); Ann does the rest.
    const h = notifyHarness(onceTables(), { user: event === 'finance_request' ? 'u3' : 'u1' });
    const first = await h.call({ Authorization: 'Bearer x' }, { event, id });
    assert.equal(first.status, 200, event);
    assert.equal(h.pushes.length, 1, `${event}: the first call pushes`);
    for (let i = 0; i < 3; i++) assert.deepEqual((await h.call({ Authorization: 'Bearer x' }, { event, id })).body, { sent: 0 }, event);
    assert.equal(h.pushes.length, 1, `${event}: and only the first`);
  }
});

test('notify: a new pact version, a new answer or a vote outcome is a new push; one nobody got can be sent again', async () => {
  const h = notifyHarness(onceTables(), { user: 'u1' });
  const call = (event: string, id: string) => h.call({ Authorization: 'Bearer x' }, { event, id });
  await call('pact_updated', 'p1');
  h.tables.family_pacts[0].version = 3;
  await call('pact_updated', 'p1');
  await call('ask', 'k1');
  h.tables.asks[0].response = 'struggling';
  await call('ask', 'k1');
  await call('finance_vote', 'r1');
  h.tables.finance_requests[0].status = 'declined';
  await call('finance_vote', 'r1');
  assert.equal(h.pushes.length, 6);
  // Nobody accepted it (Expo refused every message): the claim is put back.
  const refused = notifyHarness(onceTables(), { user: 'u1', pushSent: 0, pushFailed: 2 });
  assert.equal((await refused.call({ Authorization: 'Bearer x' }, { event: 'win', id: 'w1' })).status, 502);
  assert.equal(refused.claims.size, 0);
});

function adminList(rows: Row[], o: { updateError?: Row } = {}) {
  const db: any = {
    auth: { getUser: async () => ({ data: { user: { id: 'admin1' } } }), admin: {} },
    from: (t: string) => {
      let lim = 0, one = false;
      const q: any = {
        select: () => q, eq: () => q, in: () => q, order: () => q, ilike: () => q, insert: () => q, update: () => q,
        limit: (n: number) => ((lim = n), q), maybeSingle: () => ((one = true), q), single: () => ((one = true), q),
        then: (res: any) => {
          if (t === 'app_admins') return res({ data: { user_id: 'admin1', email: 'a@x.test' }, error: null });
          if (t === 'admin_audit') return res({ data: null, error: null });
          if (o.updateError) return res({ data: null, error: o.updateError });
          return res({ data: one ? rows[0] ?? null : rows.slice(0, lim || rows.length), error: null });
        },
      };
      return q;
    },
  };
  let handler: any;
  loadModule('supabase/functions/admin/index.ts', {
    'npm:@supabase/supabase-js@2': { createClient: () => db },
    '../_shared/deleteAccount.ts': { deleteAccount: async () => ({ status: 200, body: {} }), removeFolder: async () => {} },
    '../_shared/square.ts': {},
  }, { Deno: { env: { get: () => 'x' }, serve: (h: any) => { handler = h; } } });
  return async (body: Row) => {
    const r: Response = await handler(new Request('https://x', { method: 'POST', headers: { Authorization: 'Bearer t' }, body: JSON.stringify(body) }));
    return { status: r.status, body: await r.json() };
  };
}
const familyRow = (i: number) => ({ id: `f${i}`, name: `F${i}`, created_at: 'x', family_members: [], family_links: [], family_subscriptions: [] });
const practiceRow = (i: number) => ({ id: `o${i}`, name: `O${i}`, kind: 'therapist', org_staff: [], family_links: [] });

test('admin lists: with withMeta, capped says more rows exist than the 200 shown; without it, the plain list as before', async () => {
  for (const [action, row, key] of [['families', familyRow, 'families'], ['practices', practiceRow, 'practices']] as const) {
    const many = adminList(Array.from({ length: 250 }, (_, i) => row(i)));
    const meta = await many({ action, withMeta: true });
    assert.equal(meta.body[key].length, 200, action);
    assert.equal(meta.body.capped, true, action);
    const plain = await many({ action });
    assert.ok(Array.isArray(plain.body), `${action}: an older client still gets a list`);
    assert.equal(plain.body.length, 200);
    const exact = await adminList(Array.from({ length: 200 }, (_, i) => row(i)))({ action, withMeta: true });
    assert.equal(exact.body.capped, false, `${action}: exactly 200 is all of them`);
  }
});

test('admin: setting a second crisis line answers a clear 409', async () => {
  const call = adminList([], { updateError: { code: '23505', message: 'duplicate key value violates unique constraint "organizations_one_crisis_line"' } });
  const r = await call({ action: 'practice.crisisLine', id: 'o1', value: true });
  assert.equal(r.status, 409);
  assert.match(r.body.error, /already the crisis line/);
});

test('rehearse client: the server\'s code wins over its message, so plus_required maps correctly', async () => {
  const code = readFileSync('src/lib/rehearse.ts', 'utf8');
  assert.match(code, /throw new Error\(b\?\.code \?\? b\?\.error \?\? 'offline'\)/);
});
