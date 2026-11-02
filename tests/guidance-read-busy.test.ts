// The coach and Live Coaching steer by the family's professional's guidance: a failed read of the person's families
// or of the practice links isn't "no guidance". It answers 503 busy before the use is counted and asks no AI.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadModule } from './helpers/module';

type Row = Record<string, any>;

function harness(path: string, failing: string | null) {
  const asked: Row[] = [];
  const rpcs: string[] = [];
  const tables: Record<string, Row[]> = {
    family_members: [{ family_id: 'f1' }],
    family_links: [{ guidance: 'Keep it short and kind.', expires_at: null, organizations: { name: 'Practice' } }],
  };
  const from = (t: string) => {
    const q: any = {
      then: (r: any) => r(t === failing ? { data: null, error: { message: `${t} read failed` } } : { data: tables[t] ?? [], error: null }),
      maybeSingle: async () => ({ data: null, error: null }),
    };
    for (const m of ['select', 'eq', 'in', 'neq', 'or', 'is', 'gte', 'lte', 'gt', 'order', 'limit']) q[m] = () => q;
    return q;
  };
  const sb = {
    auth: { getUser: async () => ({ data: { user: { id: 'u1', user_metadata: { ai_consent_at: 'x' } } } }) },
    rpc: async (name: string) => (rpcs.push(name), { data: true, error: null }),
    from,
  };
  class Anthropic {
    static RateLimitError = class extends Error {}; static APIError = class extends Error {};
    messages = { create: async (p: Row) => (asked.push(p), { stop_reason: 'end_turn', content: [{ type: 'text', text: 'STATE: calm\nok' }] }) };
  }
  let handler: any;
  const plus = { freeLimitReached: () => new Response('x'), plusRequired: () => new Response('x', { status: 403 }), refundFreeAi: async () => {}, useFreeAi: async () => (rpcs.push('useFreeAi'), { status: 'plus' }) };
  loadModule(path, { 'npm:@anthropic-ai/sdk@0.137.0': { default: Anthropic, __esModule: true }, 'npm:@supabase/supabase-js@2': { createClient: () => sb }, '../_shared/plus.ts': plus },
    { Deno: { env: { get: () => 'x' }, serve: (h: any) => { handler = h; } }, console: { ...console, error: () => {} } });
  const body = path.includes('live-coach')
    ? { kind: 'cue', transcript: 'hello there' }
    : { language: 'en', messages: [{ role: 'user', content: 'what should I say?' }] };
  const call = async () => (await handler(new Request('https://x', { method: 'POST', headers: { Authorization: 'Bearer t' }, body: JSON.stringify(body) }))).status;
  return { call, asked, rpcs };
}

const counted = (rpcs: string[]) => rpcs.filter((r) => ['bump_coach_usage', 'bump_live_usage', 'useFreeAi'].includes(r));

for (const [path, name] of [['supabase/functions/coach/index.ts', 'coach'], ['supabase/functions/live-coach/index.ts', 'live-coach']] as const) {
  for (const t of ['family_members', 'family_links']) {
    test(`${name}: a failed ${t} read answers 503 busy, counts no use and asks no AI`, async () => {
      const h = harness(path, t);
      assert.equal(await h.call(), 503);
      assert.deepEqual(counted(h.rpcs), [], 'no use counted');
      assert.equal(h.asked.length, 0);
    });
  }
  test(`${name}: with the reads working, the guidance reaches the AI`, async () => {
    const h = harness(path, null);
    assert.equal(await h.call(), 200);
    assert.match(JSON.stringify(h.asked[0]), /Keep it short and kind/);
  });
}
