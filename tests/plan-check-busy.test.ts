// A failed Plus check is not "no Plus": Live Coaching says busy (503) instead of sending a Plus member to the upgrade
// screen, and still sends nothing to the AI.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadModule } from './helpers/module';

function liveCoach(rpcFails: boolean) {
  const asked: unknown[] = [];
  const from = () => {
    const q: any = { then: (r: any) => r({ data: [], error: null }) };
    for (const m of ['select', 'eq', 'in', 'neq', 'or', 'is', 'gte', 'lte', 'gt', 'order', 'limit']) q[m] = () => q;
    q.maybeSingle = async () => ({ data: null, error: null });
    return q;
  };
  const sb = {
    auth: { getUser: async () => ({ data: { user: { id: 'u1', user_metadata: { ai_consent_at: 'x' } } } }) },
    rpc: async (n: string) => (n === 'user_has_plus' && rpcFails ? { data: null, error: { message: 'timeout' } } : { data: true, error: null }),
    from,
  };
  class Anthropic {
    static RateLimitError = class extends Error {}; static APIError = class extends Error {};
    messages = { create: async (p: unknown) => (asked.push(p), { stop_reason: 'end_turn', content: [{ type: 'text', text: 'STATE: calm\nok' }] }) };
  }
  let handler: any;
  loadModule('supabase/functions/live-coach/index.ts', {
    'npm:@anthropic-ai/sdk@0.137.0': { default: Anthropic, __esModule: true },
    'npm:@supabase/supabase-js@2': { createClient: () => sb },
    '../_shared/plus.ts': { plusRequired: () => new Response(JSON.stringify({ code: 'plus_required' }), { status: 403 }) },
  }, { Deno: { env: { get: () => 'x' }, serve: (h: any) => { handler = h; } }, console: { ...console, error: () => {} } });
  return async () => {
    const r: Response = await handler(new Request('https://x', { method: 'POST', headers: { Authorization: 'Bearer t' }, body: JSON.stringify({ kind: 'cue', transcript: 'hello there' }) }));
    return { status: r.status, body: await r.json(), asked };
  };
}

test('live-coach: a failed Plus check says busy (503), not plus_required, and sends nothing to the AI', async () => {
  assert.equal((await liveCoach(false)()).status, 200);
  const r = await liveCoach(true)();
  assert.equal(r.status, 503, JSON.stringify(r.body));
  assert.notEqual(r.body.code, 'plus_required');
  assert.equal(r.asked.length, 0);
});
