import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadModule } from './helpers/module';
import { sharedPause } from './helpers/shared-pause';

// remove_member keeps the row for its history: user_id null, left_at set, status still 'active'
// (20261012000000_third_audit.sql). Edge functions must treat such rows as gone: the person in recovery is the row
// with no left_at (else the oldest removed one), and removed helpers are not offered as current members.
type Row = Record<string, any>;
const MEMBERS: Row[] = [
  { id: 'jake', family_id: 'f1', name: 'Jake Old', role: 'recovery', relation: 'brother', status: 'active', user_id: null, left_at: '2026-09-01T00:00:00Z', created_at: '2026-01-01' },
  { id: 'mom', family_id: 'f1', name: 'Mom', role: 'parent', relation: 'mother', status: 'active', user_id: null, left_at: '2026-09-02T00:00:00Z', created_at: '2026-01-02' },
  { id: 'dad', family_id: 'f1', name: 'Dad', role: 'parent', relation: 'father', status: 'active', user_id: 'u1', left_at: null, created_at: '2026-01-03' },
  { id: 'sam', family_id: 'f1', name: 'Sam New', role: 'recovery', relation: 'son', status: 'active', user_id: null, left_at: null, created_at: '2026-10-01' },
  // Another helper with the app: the heads-up goes to the others, not to the one who ran the read.
  { id: 'aunt', family_id: 'f1', name: 'Aunt', role: 'other', relation: 'aunt', status: 'active', user_id: 'u2', left_at: null, created_at: '2026-12-01' },
];

function db(tables: Record<string, Row[]>) {
  const from = (t: string) => {
    const f: [string, any][] = [];
    let ord: [string, boolean] | null = null;
    let lim = 0;
    const rows = () => {
      let r = (tables[t] ?? []).filter((x) => f.every(([c, v]) => x[c] === v));
      if (ord) { const [c, a] = ord; r = [...r].sort((x, y) => (x[c] < y[c] ? -1 : x[c] > y[c] ? 1 : 0) * (a ? 1 : -1)); }
      return lim ? r.slice(0, lim) : r;
    };
    const q: any = {
      select: () => q, eq: (c: string, v: any) => (f.push([c, v]), q), neq: () => q, gte: () => q, in: () => q, or: () => q,
      order: (c: string, o?: any) => ((ord ??= [c, o?.ascending !== false]), q), limit: (n: number) => ((lim = n), q),
      single: async () => ({ data: rows()[0] ?? null, error: null }), maybeSingle: async () => ({ data: rows()[0] ?? null, error: null }),
      insert: (row: any) => ({ select: () => ({ single: async () => ({ data: { id: 'new', ...row }, error: null }) }) }),
      update: () => q, delete: () => q, throwOnError: () => q,
      then: (res: any) => res({ data: rows(), error: null, count: rows().length }),
    };
    return q;
  };
  return {
    from,
    auth: { getUser: async () => ({ data: { user: { id: 'u1', user_metadata: { ai_consent_at: 'x' } } } }), admin: { getUserById: async () => ({ data: { user: null } }) } },
    rpc: async (n: string) => ({ data: n === 'ai_allowance' ? { family_plus: true } : true, error: null }),
  };
}

const quiet = async <T>(fn: () => Promise<T>) => {
  const e = console.error; console.error = () => {};
  try { return await fn(); } finally { console.error = e; }
};

test('insights: removed members are not listed or coded; nobody is ranked (7.0), and no one in recovery is coached as a helper', async () => {
  const sent: string[] = [];
  const pushes: Row[] = [];
  const tables: Record<string, Row[]> = {
    family_members: MEMBERS, families: [{ id: 'f1', name: 'F', insights_enabled: true }],
    check_ins: [{ family_id: 'f1', day: '2026-10-30', member_id: 'dad', mood: 3, stress: 2 }],
    chat_messages: [{ family_id: 'f1', at: '2026-10-29T00:00:00Z', member_id: 'mom', text: 'from before I left' }],
    push_tokens: [{ user_id: 'u2', token: 't1', locale: 'en' }],
  };
  // Codes as the model sees them: with only current members, M1 = Dad, M2 = Sam.
  class Anthropic {
    static RateLimitError = class {}; static APIError = class {};
    messages = { create: async (p: any) => (sent.push(p.messages[0].content), { stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify({ headline: 'h', window: { state: 'opening' }, messengers: [{ member: 'M2', why: 'w' }, { member: 'M1', why: 'w' }], coaching: [{ member: 'M2', working: '', shifts: [], nextLine: '' }, { member: 'M1', working: '', shifts: [], nextLine: '' }], drift: [], safety: null }) }] }) };
  }
  let handler: any;
  loadModule('supabase/functions/insights/index.ts', {
    'npm:@anthropic-ai/sdk@0.137.0': { default: Anthropic, __esModule: true },
    'npm:@supabase/supabase-js@2': { createClient: () => db(tables) },
    '../_shared/plus.ts': { freeLimitReached: () => null, plusRequired: () => null },
    '../_shared/pause.ts': sharedPause(),
    '../_shared/push.ts': { sendPush: async (_a: unknown, m: Row[]) => (pushes.push(...m), { sent: m.length, failed: 0, dead: [] }) },
  }, { Deno: { env: { get: () => 'x' }, serve: (h: any) => { handler = h; } }, EdgeRuntime: { waitUntil: () => {} } });
  const out = await quiet(async () => (await handler(new Request('https://x', { method: 'POST', headers: { Authorization: 'Bearer t' }, body: JSON.stringify({ familyId: 'f1' }) }))).json());
  const members = sent[0].split('\n\n').find((b) => b.startsWith('Members:'))!;
  assert.doesNotMatch(members, /Mom|Jake/);
  assert.match(members, /M1 "Dad"/);
  assert.match(members, /M2 "Sam New" — THE LOVED ONE/);
  assert.match(sent[0], /A former member: "from before I left"/);
  // The model's ranking is never kept, and its "window" sends no push (the coaching playbook, answer A).
  assert.deepEqual(out.insight.data.messengers, []);
  assert.deepEqual(out.insight.data.coaching.map((c: Row) => c.memberId), ['dad']);
  assert.equal(pushes.length, 0);
});

function rehearse() {
  const tables: Record<string, Row[]> = { family_members: MEMBERS.map((m) => (m.id === 'dad' ? m : { ...m })), rehearsal_sessions: [], boundaries: [] };
  const sb = db(tables);
  let ctx: Row | undefined;
  const from = sb.from;
  (sb as any).from = (t: string) => {
    const q = from(t);
    if (t === 'rehearsal_sessions') q.insert = (row: Row) => ((ctx = row.context), { select: () => ({ single: async () => ({ data: { id: 's1' }, error: null }) }) });
    return q;
  };
  class Anthropic { static RateLimitError = class {}; static APIError = class {}; messages = {}; }
  let handler: any;
  loadModule('supabase/functions/rehearse/index.ts', {
    'npm:@anthropic-ai/sdk@0.137.0': { default: Anthropic, __esModule: true },
    'npm:@supabase/supabase-js@2': { createClient: () => sb },
    '../_shared/plus.ts': { plusRequired: () => null },
  }, { Deno: { env: { get: (k: string) => (k === 'ELEVENLABS_VOICES' ? undefined : 'x') }, serve: (h: any) => { handler = h; } } });
  const start = async () => {
    await quiet(() => handler(new Request('https://x', { method: 'POST', headers: { Authorization: 'Bearer t' }, body: JSON.stringify({ action: 'start', familyId: 'f1', temperament: 'guarded' }) })));
    return ctx;
  };
  return { tables, start };
}

test('rehearse: plays the current person in recovery after a rejoin, the removed one only if no one is current', async () => {
  const h = rehearse();
  assert.equal((await h.start())?.lovedName, 'Sam');
  h.tables.family_members = h.tables.family_members.filter((m) => m.id !== 'sam');
  assert.equal((await h.start())?.lovedName, 'Jake');
});

test('outreach: the loved one is the current person in recovery, whatever order the rows come in', async () => {
  for (const order of [MEMBERS, [...MEMBERS].reverse()]) {
    const sent: string[] = [];
    class Anthropic {
      static RateLimitError = class {}; static APIError = class {};
      messages = { create: async (p: any) => (sent.push(p.messages[0].content), { stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify({ versions: [{ text: 'hi', why: 'w' }], safety: false, safetyNote: '' }) }] }) };
    }
    let handler: any;
    loadModule('supabase/functions/outreach/index.ts', {
      'npm:@anthropic-ai/sdk@0.137.0': { default: Anthropic, __esModule: true },
      'npm:@supabase/supabase-js@2': { createClient: () => db({ family_members: order, families: [{ id: 'f1', stage: 'using' }] }) },
      '../_shared/plus.ts': { freeLimitReached: () => null, plusRequired: () => null, refundFreeAi: async () => {}, useFreeAi: async () => ({ status: 'plus' }) },
    }, { Deno: { env: { get: () => 'x' }, serve: (h: any) => { handler = h; } } });
    await quiet(() => handler(new Request('https://x', { method: 'POST', headers: { Authorization: 'Bearer t' }, body: JSON.stringify({ familyId: 'f1', draft: 'come home' }) })));
    assert.match(sent[0] ?? '', /Loved one: "Sam" \("son"\)/);
  }
});

test('insights: a rated window sends no push (7.0); the safety push goes out in each reader\'s language', async () => {
  const pushes: Row[] = [];
  const tables: Record<string, Row[]> = {
    family_members: MEMBERS.filter((m) => m.id !== 'sam'), families: [{ id: 'f1', name: 'F', insights_enabled: true }],
    check_ins: [{ family_id: 'f1', day: '2026-10-30', member_id: 'dad', mood: 3, stress: 2 }],
    push_tokens: [{ user_id: 'u2', token: 't1', locale: 'en' }, { user_id: 'u2', token: 't2', locale: 'es' }],
  };
  for (const [state, safety] of [['open', null], ['opening', null], ['closed', 'Call 911 now.']] as const) {
    pushes.length = 0;
    class Anthropic {
      static RateLimitError = class {}; static APIError = class {};
      messages = { create: async () => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify({ headline: 'h', window: { state }, messengers: [], coaching: [], drift: [], safety }) }] }) };
    }
    let handler: any;
    loadModule('supabase/functions/insights/index.ts', {
      'npm:@anthropic-ai/sdk@0.137.0': { default: Anthropic, __esModule: true },
      'npm:@supabase/supabase-js@2': { createClient: () => db(tables) },
      '../_shared/plus.ts': { freeLimitReached: () => null, plusRequired: () => null },
      '../_shared/pause.ts': sharedPause(),
      '../_shared/push.ts': { sendPush: async (_a: unknown, m: Row[]) => (pushes.push(...m), { sent: m.length, failed: 0, dead: [] }) },
    }, { Deno: { env: { get: () => 'x' }, serve: (h: any) => { handler = h; } }, EdgeRuntime: { waitUntil: () => {} } });
    await quiet(() => handler(new Request('https://x', { method: 'POST', headers: { Authorization: 'Bearer t' }, body: JSON.stringify({ familyId: 'f1' }) })));
    const titles = Object.fromEntries(pushes.map((p) => [p.to, p.title]));
    if (!safety) assert.equal(pushes.length, 0, state);
    else {
      assert.equal(titles.t1, 'Family Insights: safety check');
      assert.equal(titles.t2, 'Family Insights: revisa esto');
    }
  }
});

test('rehearse: a pending join request in recovery is never the one played', async () => {
  const pending = { id: 'req', family_id: 'f1', name: 'Pat Pending', role: 'recovery', relation: 'son', status: 'pending', user_id: 'u9', left_at: null, created_at: '2025-12-01' };
  const h = rehearse();
  // Older than the current one.
  h.tables.family_members = [pending, ...h.tables.family_members];
  assert.equal((await h.start())?.lovedName, 'Sam');
  // Nobody current: the removed one, never the request.
  h.tables.family_members = h.tables.family_members.filter((m) => m.id !== 'sam');
  assert.equal((await h.start())?.lovedName, 'Jake');
  // Only the request: no name at all.
  h.tables.family_members = h.tables.family_members.filter((m) => m.id === 'req' || m.id === 'dad');
  assert.equal((await h.start())?.lovedName, 'your loved one');
});

test('insights: a read is stamped with when it started gathering data, not when the AI finished', async () => {
  let calledAt = 0;
  const tables: Record<string, Row[]> = {
    family_members: MEMBERS, families: [{ id: 'f1', name: 'F', insights_enabled: true }],
    check_ins: [{ family_id: 'f1', day: '2026-10-30', member_id: 'dad', mood: 3, stress: 2 }],
  };
  class Anthropic {
    static RateLimitError = class {}; static APIError = class {};
    messages = { create: async () => {
      calledAt = Date.now();
      await new Promise((r) => setTimeout(r, 30)); // the AI takes a while
      return { stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify({ headline: 'h', window: { state: 'closed' }, messengers: [], coaching: [], drift: [], safety: null }) }] };
    } };
  }
  let handler: any;
  loadModule('supabase/functions/insights/index.ts', {
    'npm:@anthropic-ai/sdk@0.137.0': { default: Anthropic, __esModule: true },
    'npm:@supabase/supabase-js@2': { createClient: () => db(tables) },
    '../_shared/plus.ts': { freeLimitReached: () => null, plusRequired: () => null },
    '../_shared/pause.ts': sharedPause(),
    '../_shared/push.ts': { sendPush: async () => ({ sent: 0, failed: 0, dead: [] }) },
  }, { Deno: { env: { get: () => 'x' }, serve: (h: any) => { handler = h; } }, EdgeRuntime: { waitUntil: () => {} } });
  const out = await quiet(async () => (await handler(new Request('https://x', { method: 'POST', headers: { Authorization: 'Bearer t' }, body: JSON.stringify({ familyId: 'f1' }) }))).json());
  const stamp = new Date(out.insight?.created_at ?? NaN).getTime();
  assert.ok(Number.isFinite(stamp), 'created_at is set by the function');
  assert.ok(stamp <= calledAt, 'stamped before the AI call, not after it');
});
