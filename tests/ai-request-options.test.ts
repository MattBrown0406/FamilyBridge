import assert from 'node:assert/strict';
import { test } from 'node:test';
import { failDb } from './helpers/faildb';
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
  loadModule(path, { 'npm:@anthropic-ai/sdk@0.137.0': { __esModule: true, default: Anthropic }, 'npm:@supabase/supabase-js@2': { createClient: () => sb }, '../_shared/plus.ts': plus },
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

test('rehearse: start, each reply and the debrief end before the platform\'s 150 s limit', async () => {
  const d = failDb({
    family_members: [
      { id: 'me', family_id: 'f1', user_id: 'u1', name: 'Pat', role: 'parent', relation: 'Mom', status: 'active', left_at: null },
      { id: 'lo', family_id: 'f1', user_id: null, name: 'Jo', role: 'recovery', relation: 'son', status: 'active', left_at: null },
    ],
    boundaries: [],
    rehearsal_sessions: [],
  });
  const client = { from: d.from, rpc: async () => ({ data: true, error: null }), auth: { getUser: async () => ({ data: { user: { id: 'u1', user_metadata: { ai_consent_at: 'x' } } } }) } };
  const options: (Row | undefined)[] = [];
  class Anthropic {
    static RateLimitError = class extends Error {};
    messages = { create: async (p: Row, o?: Row) => (options.push(o), { stop_reason: 'end_turn', content: [{ type: 'text', text: p.output_config?.format ? JSON.stringify({ scores: { warmth: 3, clarity: 3, boundaries: 3, calm: 3 }, wentWell: [], workOn: [], tryThis: 'x' }) : 'Whatever.' }] }) };
  }
  let handler: any;
  loadModule('supabase/functions/rehearse/index.ts', {
    'npm:@anthropic-ai/sdk@0.137.0': { default: Anthropic, __esModule: true },
    'npm:@supabase/supabase-js@2': { createClient: () => client },
    '../_shared/plus.ts': { plusRequired: () => new Response('plus', { status: 403 }) },
  }, { Deno: { env: { get: (k: string) => (k === 'ELEVENLABS_VOICES' ? undefined : 'x') }, serve: (h: any) => { handler = h; } }, console: { ...console, error: () => {} } });
  const call = async (body: Row) => {
    const r: Response = await handler(new Request('https://x', { method: 'POST', headers: { Authorization: 'Bearer t' }, body: JSON.stringify({ familyId: 'f1', ...body }) }));
    assert.equal(r.status, 200, `${body.action}: ${r.status}`);
    return r.json();
  };
  const s = await call({ action: 'start', temperament: 'defensive', topic: '' });
  for (const text of ['Hi', 'Can we talk?']) await call({ action: 'reply', sessionId: s.sessionId, text });
  await call({ action: 'debrief', sessionId: s.sessionId });
  assert.ok(options.length >= 3, 'two replies and the debrief asked the AI');
  for (const o of options) {
    assert.ok(o && o.timeout > 0 && o.maxRetries >= 0, 'request options are passed');
    assert.ok(o!.timeout * (1 + o!.maxRetries) <= 130_000, `${o!.timeout} ms × ${1 + o!.maxRetries} tries`);
  }
});
