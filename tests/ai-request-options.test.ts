import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadModule } from './helpers/module';

// The platform ends a request at 150 s. Each model call passes a timeout and a retry count that end before that, so a
// slow or failed call is answered (and a free use given back) instead of the worker being stopped mid-call. The SDK
// default (10 minutes, 2 retries) would outlast it.
type Row = Record<string, any>;

function load(path: string, tables: Row[] = []) {
  const options: (Row | undefined)[] = [];
  const from = () => {
    const q: any = { then: (r: any) => r({ data: tables, error: null }), maybeSingle: async () => ({ data: { stage: 'using' }, error: null }) };
    for (const m of ['select', 'eq', 'in', 'neq', 'or', 'is', 'gte', 'lte', 'gt', 'order', 'limit']) q[m] = () => q;
    return q;
  };
  const sb = { auth: { getUser: async () => ({ data: { user: { id: 'u1', user_metadata: { ai_consent_at: 'x' } } } }) }, rpc: async () => ({ data: true, error: null }), from };
  class Anthropic {
    static RateLimitError = class extends Error {}; static BadRequestError = class extends Error {}; static APIError = class extends Error {};
    messages = { create: async (_p: Row, o?: Row) => (options.push(o), { stop_reason: 'end_turn', content: [{ type: 'text', text: '{}' }] }) };
  }
  let handler: any;
  const plus = { freeLimitReached: () => null, plusRequired: () => new Response('plus', { status: 403 }), refundFreeAi: async () => {}, useFreeAi: async () => ({ status: 'plus' }) };
  loadModule(path, { 'npm:@anthropic-ai/sdk': { __esModule: true, default: Anthropic }, 'npm:@supabase/supabase-js@2': { createClient: () => sb }, '../_shared/plus.ts': plus },
    { Deno: { env: { get: () => 'x' }, serve: (h: any) => { handler = h; } } });
  return async (body: Row) => {
    await handler(new Request('https://x', { method: 'POST', headers: { Authorization: 'Bearer t' }, body: JSON.stringify(body) }));
    assert.equal(options.length, 1, 'the AI was asked');
    return options[0];
  };
}

const cases: [string, Row, Row[]?][] = [
  ['coach', { messages: [{ role: 'user', content: 'hi' }] }],
  ['live-coach', { kind: 'cue', transcript: 'we talked' }],
  ['outreach', { familyId: 'f1', draft: 'hello there' }, [{ id: 'm1', user_id: 'u1', name: 'Dad', role: 'parent', relation: 'father', status: 'active', left_at: null, created_at: '2026-01-01' }]],
  ['doc-ai', { mode: 'lab', text: 'a pasted lab report' }],
];
for (const [fn, body, tables] of cases) {
  test(`${fn}: the model call has a timeout and retries that end before the platform's 150 s limit`, async () => {
    const o = await load(`supabase/functions/${fn}/index.ts`, tables)(body);
    assert.ok(o && o.timeout > 0 && o.maxRetries >= 0, 'request options are passed');
    assert.ok(o!.timeout * (1 + o!.maxRetries) <= 130_000, `${o!.timeout} ms × ${1 + o!.maxRetries} tries`);
  });
}
