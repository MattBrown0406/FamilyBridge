import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadModule } from './helpers/module';

// A failed read is not an empty one. The daily run must not switch Insights off because a consent lookup failed, and
// no read built on a failed data read may be stored or charged.
type Row = Record<string, any>;
const FID = 'fam-1';

type Opts = {
  memberReadFails?: boolean;
  userLookup?: 'ok' | 'error' | 'gone';
  consenterRow?: boolean;
  chatReadFails?: boolean;
  manual?: boolean;
  free?: boolean;
  chat?: Row[];
};

function setup(opts: Opts) {
  const writes: { t: string; op: string; val: Row }[] = [];
  const rpcs: string[] = [];
  let aiCalls = 0;
  const prompts: string[] = [];
  const now = new Date().toISOString();
  const tables: Record<string, Row[]> = {
    families: [{ id: FID, name: 'Rivera', insights_enabled: true, insights_enabled_by: 'm1' }],
    family_members: [
      ...(opts.consenterRow === false ? [] : [{ id: 'm1', family_id: FID, user_id: 'u1', status: 'active', role: 'parent', name: 'Ana', created_at: '1' }]),
      { id: 'm2', family_id: FID, user_id: 'u2', status: 'active', role: 'recovery', name: 'Leo', created_at: '2' },
      { id: 'm3', family_id: FID, user_id: 'u3', status: 'active', role: 'parent', name: 'Bo', created_at: '3' },
    ],
    chat_messages: [
      { id: 'c1', family_id: FID, at: now, member_id: 'm1', text: 'love you' },
      { id: 'c2', family_id: FID, at: now, member_id: 'm2', text: 'hard week' },
      ...(opts.chat ?? []).map((c) => ({ family_id: FID, at: now, ...c })),
    ],
    check_ins: [{ family_id: FID, day: now.slice(0, 10), member_id: 'm2', mood: 2, stress: 8 }],
  };
  const from = (t: string) => {
    let op = 'select';
    let val: Row = {};
    const f: ((r: Row) => boolean)[] = [];
    let one = false;
    let head = false;
    const run = () => {
      if (op === 'select' && t === 'family_members' && opts.memberReadFails) return { data: null, error: { message: 'timeout' } };
      if (op === 'select' && t === 'chat_messages' && opts.chatReadFails && !head) return { data: null, error: { message: 'timeout' } };
      if (op !== 'select') writes.push({ t, op, val });
      const rows = (tables[t] ?? []).filter((r) => f.every((fn) => fn(r)));
      if (op === 'insert') return { data: { id: 'ins-1', ...val }, error: null };
      return { data: one ? rows[0] ?? null : rows, error: null, count: rows.length };
    };
    const q: any = {
      select: (_c?: string, o?: Row) => ((head = !!o?.head), q),
      order: () => q, limit: () => q, gte: () => q, neq: () => q, in: () => q,
      eq: (c: string, v: unknown) => (f.push((r) => r[c] === undefined || r[c] === v), q),
      update: (v: Row) => ((op = 'update'), (val = v), q),
      insert: (v: Row) => ((op = 'insert'), (val = v), q),
      maybeSingle: () => ((one = true), q),
      single: () => ((one = true), q),
      then: (res: any, rej: any) => { try { res(run()); } catch (e) { rej(e); } },
    };
    return q;
  };
  const db = {
    from,
    rpc: async (name: string) => {
      rpcs.push(name);
      if (name === 'family_is_premium') return { data: !opts.free, error: null };
      if (name === 'ai_allowance') return { data: { family_plus: false, insights: { limit: 1, remaining: 1, period: '2026-11-01' } }, error: null };
      if (name === 'bump_coach_usage') return { data: true, error: null };
      return { data: null, error: null };
    },
    auth: {
      getUser: async () => ({ data: { user: { id: 'u1', user_metadata: { ai_consent_at: 'x' } } } }),
      admin: {
        getUserById: async (id: string) =>
          opts.userLookup === 'error'
            ? { data: { user: null }, error: { message: 'auth unavailable', status: 503 } }
            : opts.userLookup === 'gone'
              ? { data: { user: null }, error: { message: 'User not found', status: 404, code: 'user_not_found' } }
              : { data: { user: { id, user_metadata: { ai_consent_at: 'x' } } }, error: null },
      },
    },
  };
  let handler: any;
  const bg: Promise<unknown>[] = [];
  const env: Record<string, string> = { SUPABASE_URL: 'https://x', SUPABASE_SERVICE_ROLE_KEY: 'k', SUPABASE_ANON_KEY: 'a', ANTHROPIC_API_KEY: 'k', INTERNAL_HOOK_SECRET: 'sec' };
  class Anthropic {
    static RateLimitError = class extends Error {};
    static APIError = class extends Error {};
    messages = {
      create: async (p: { messages: { content: string }[] }) => {
        aiCalls++;
        prompts.push(p.messages.map((m) => m.content).join('\n'));
        return { stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify({ headline: 'h', safety: null, stage: 'unknown', window: { state: 'closed', confidence: 'low', why: '', signals: [], move: '', timing: '' }, messengers: [], coaching: [], drift: [], patterns: [], nextSteps: [] }) }] };
      },
    };
  }
  loadModule('supabase/functions/insights/index.ts', {
    'npm:@anthropic-ai/sdk': { __esModule: true, default: Anthropic },
    'npm:@supabase/supabase-js@2': { createClient: () => db },
    '../_shared/plus.ts': { freeLimitReached: () => new Response('free', { status: 403 }), plusRequired: () => new Response('plus', { status: 403 }) },
    '../_shared/push.ts': { sendPush: async () => ({ sent: 0, failed: 0 }) },
  }, { Deno: { env: { get: (k: string) => env[k] }, serve: (h: any) => { handler = h; } }, EdgeRuntime: { waitUntil: (p: Promise<unknown>) => bg.push(p) }, console: { ...console, error: () => {} } });
  const call = async () => {
    const headers: Record<string, string> = opts.manual ? { Authorization: 'Bearer t' } : { 'x-internal-secret': 'sec' };
    const r = await handler(new Request('https://x', { method: 'POST', headers, body: JSON.stringify({ familyId: FID }) }));
    await Promise.all(bg);
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  const switchedOff = () => writes.some((w) => w.t === 'families' && w.op === 'update' && w.val.insights_enabled === false);
  const stored = () => writes.some((w) => w.t === 'family_insights' && w.op === 'insert');
  return { call, writes, rpcs, switchedOff, stored, aiCalls: () => aiCalls, prompts };
}

test('daily run: a failed read of the consenting member leaves Insights on and answers 5xx', async () => {
  const h = setup({ memberReadFails: true });
  const r = await h.call();
  assert.ok(r.status >= 500, `status ${r.status}`);
  assert.equal(h.switchedOff(), false);
  assert.equal(h.aiCalls(), 0);
});

test('daily run: a failed auth lookup of the consenter leaves Insights on and answers 5xx', async () => {
  const h = setup({ userLookup: 'error' });
  const r = await h.call();
  assert.ok(r.status >= 500, `status ${r.status}`);
  assert.equal(h.switchedOff(), false);
  assert.equal(h.aiCalls(), 0);
});

test('daily run: a consenter whose account is gone still switches Insights off', async () => {
  const h = setup({ userLookup: 'gone' });
  const r = await h.call();
  assert.equal(r.body?.skipped, 'no_consent');
  assert.equal(h.switchedOff(), true);
});

test('daily run: a consenter whose member row is gone still switches Insights off', async () => {
  const h = setup({ consenterRow: false });
  const r = await h.call();
  assert.equal(r.body?.skipped, 'no_consent');
  assert.equal(h.switchedOff(), true);
});

test('daily run: a working lookup still runs and stores a read', async () => {
  const h = setup({});
  const r = await h.call();
  assert.equal(r.status, 202);
  assert.equal(h.stored(), true);
});

test('daily run: a failed chat read stores nothing and never calls the AI', async () => {
  const h = setup({ chatReadFails: true });
  const r = await h.call();
  assert.equal(r.status, 202);
  assert.equal(h.aiCalls(), 0);
  assert.equal(h.stored(), false);
});

test('manual free read: a failed chat read answers 502, stores nothing and charges nothing', async () => {
  const h = setup({ chatReadFails: true, manual: true, free: true });
  const r = await h.call();
  assert.equal(r.status, 502);
  assert.equal(h.aiCalls(), 0);
  assert.equal(h.stored(), false);
  assert.ok(!h.rpcs.includes('charge_free_insights'), h.rpcs.join(','));
});

test('manual free read: a working read is stored and charged', async () => {
  const h = setup({ manual: true, free: true });
  const r = await h.call();
  assert.equal(r.status, 200);
  assert.equal(h.stored(), true);
  assert.ok(h.rpcs.includes('charge_free_insights'));
});

test('a family chat message with no sender left is the practice\'s (a former team member), not the family\'s', async () => {
  const h = setup({ chat: [{ id: 'c3', member_id: null, sender_staff_id: null, kind: 'text', text: 'see you Tuesday' }] });
  const r = await h.call();
  assert.ok(r.status < 300, `status ${r.status}`);
  assert.equal(h.prompts.length, 1);
  const p = h.prompts.join('\n');
  const line = p.split('\n').find((l) => l.includes('see you Tuesday')) ?? '';
  assert.match(line, /Their professional \(a former team member\): see you Tuesday/);
  assert.doesNotMatch(line, /System/);
});
