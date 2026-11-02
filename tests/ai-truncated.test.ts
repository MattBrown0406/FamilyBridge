import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadModule } from './helpers/module';

// A reply cut off at the length limit (stop_reason 'max_tokens') is not a complete answer: coach and pro-assistant
// answer 502 unavailable, as the other AI functions do, and coach gives a free question back.
class RateLimitError extends Error {}
function load(path: string, tables: Record<string, unknown[]>, create: () => Promise<unknown>, free = false) {
  let handler: (r: Request) => Promise<Response> = async () => new Response('none');
  const env: Record<string, string> = { SUPABASE_URL: 'https://x', SUPABASE_ANON_KEY: 'a', ANTHROPIC_API_KEY: 'k' };
  const deno = { env: { get: (k: string) => env[k] }, serve: (h: any) => { handler = h; } };
  const from = (t: string) => {
    const q: any = { then: (r: any) => r({ data: tables[t] ?? [], error: null }) };
    for (const m of ['select', 'eq', 'in', 'neq', 'or', 'is', 'gte', 'lte', 'gt', 'order', 'limit']) q[m] = () => q;
    return q;
  };
  const sb = { auth: { getUser: async () => ({ data: { user: { id: 'u1', user_metadata: { ai_consent_at: 'x' } } } }) }, rpc: async (name: string) => ({ data: name === 'user_has_plus' ? !free : true, error: null }), from };
  class Anthropic {
    static RateLimitError = RateLimitError; static APIError = class {};
    messages = { create };
  }
  const refunds: unknown[][] = [];
  const plus = {
    freeLimitReached: () => new Response('x'), plusRequired: () => new Response('x'), paidPlanRequired: () => new Response('x', { status: 402 }),
    refundFreeAi: async (...a: unknown[]) => { refunds.push(a); }, useFreeAi: async () => (free ? { status: 'free', period: '2026-11' } : { status: 'plus' }),
  };
  loadModule(path, { 'npm:@anthropic-ai/sdk@0.137.0': { default: Anthropic, __esModule: true }, 'npm:@supabase/supabase-js@2': { createClient: () => sb }, '../_shared/plus.ts': plus },
    { Deno: deno, console: { ...console, error: () => {} } });
  const call = async (body: unknown) => {
    const r = await handler(new Request('https://x', { method: 'POST', headers: { Authorization: 'Bearer t' }, body: JSON.stringify(body) }));
    return { status: r.status, body: await r.json() };
  };
  return { call, refunds };
}

const cutoff = async () => ({ stop_reason: 'max_tokens', content: [{ type: 'text', text: 'Here is what to say. First, tell them that you' }] });
const whole = async () => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'A whole answer.' }] });
const PRO = {
  org_staff: [{ org_id: 'o1' }],
  family_links: [{ org_id: 'o1', ai_allowed: true, scopes: {}, guidance: '', organizations: { name: 'P' } }],
  organizations: [{ id: 'o1', plan: 'practice', plan_until: new Date(Date.now() + 864e5).toISOString() }],
};

test('coach: a reply cut off at max_tokens answers 502 unavailable and gives the free question back', async () => {
  const h = load('supabase/functions/coach/index.ts', {}, cutoff, true);
  const r = await h.call({ language: 'en', messages: [{ role: 'user', content: 'hi' }] });
  assert.deepEqual([r.status, r.body], [502, { error: 'The coach is unavailable right now.' }]);
  assert.deepEqual(h.refunds, [['coach', 'u1', '2026-11']]);
  const ok = load('supabase/functions/coach/index.ts', {}, whole, true);
  assert.deepEqual(await ok.call({ language: 'en', messages: [{ role: 'user', content: 'hi' }] }), { status: 200, body: { reply: 'A whole answer.' } });
  assert.deepEqual(ok.refunds, []);
});

test('pro-assistant: a reply cut off at max_tokens answers 502 unavailable', async () => {
  const r = await load('supabase/functions/pro-assistant/index.ts', PRO, cutoff).call({ family_id: 'f1', task: 'handoff' });
  assert.deepEqual([r.status, r.body], [502, { error: 'The assistant is unavailable right now.' }]);
  const ok = await load('supabase/functions/pro-assistant/index.ts', PRO, whole).call({ family_id: 'f1', task: 'handoff' });
  assert.deepEqual([ok.status, ok.body], [200, { reply: 'A whole answer.' }]);
});
