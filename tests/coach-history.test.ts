import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadModule } from './helpers/module';

// The app sends the coach the whole conversation (question, answer, question, ...). The coach function keeps a
// window of the latest turns; it must still start and end on a question and alternate, however long it gets.
type Msg = { role: string; content: any };

function load() {
  let handler: (r: Request) => Promise<Response> = async () => new Response('none');
  const env: Record<string, string> = { SUPABASE_URL: 'https://x', SUPABASE_ANON_KEY: 'a', ANTHROPIC_API_KEY: 'k' };
  const deno = { env: { get: (k: string) => env[k] }, serve: (h: any) => { handler = h; } };
  const q: any = { select: () => q, eq: () => q, in: () => q, neq: () => q, or: () => q, then: (r: any) => r({ data: [], error: null }) };
  const sb = {
    auth: { getUser: async () => ({ data: { user: { id: 'u1', user_metadata: { ai_consent_at: 'x' } } } }) },
    rpc: async () => ({ data: true, error: null }),
    from: () => q,
  };
  const sent: Msg[][] = [];
  class Anthropic {
    static RateLimitError = class {};
    static APIError = class {};
    messages = { create: async (p: { messages: Msg[] }) => { sent.push(p.messages); return { stop_reason: 'end_turn', content: [{ type: 'text', text: `answer ${sent.length}` }] }; } };
  }
  const plus = { freeLimitReached: () => new Response('x'), plusRequired: () => new Response('x'), refundFreeAi: async () => {}, useFreeAi: async () => ({ status: 'plus' }) };
  loadModule('supabase/functions/coach/index.ts', {
    'npm:@anthropic-ai/sdk@0.137.0': { default: Anthropic, __esModule: true },
    'npm:@supabase/supabase-js@2': { createClient: () => sb },
    '../_shared/plus.ts': plus,
  }, { Deno: deno });
  const call = (messages: Msg[]) => handler(new Request('https://x', { method: 'POST', headers: { Authorization: 'Bearer t' }, body: JSON.stringify({ messages }) }));
  return { call, sent };
}

const valid = (m: Msg[]) => m.length > 0 && m[0].role === 'user' && m[m.length - 1].role === 'user' && m.every((x, i) => i === 0 || x.role !== m[i - 1].role);

test('coach: a long conversation keeps getting answers, with a window that starts and ends on a question', async () => {
  const { call, sent } = load();
  const conv: Msg[] = [];
  for (let i = 1; i <= 15; i++) {
    conv.push({ role: 'user', content: `q${i}` });
    const r = await call(conv);
    const body = await r.json();
    assert.equal(r.status, 200, `question ${i} (${conv.length} messages): ${JSON.stringify(body)}`);
    const m = sent[sent.length - 1];
    assert.ok(valid(m), `question ${i}: ${JSON.stringify(m.map((x) => x.role))}`);
    assert.ok(m.length <= 20);
    assert.equal(m[m.length - 1].content, `q${i}`);
    conv.push({ role: 'assistant', content: body.reply });
  }
});

test('coach: two questions in a row (after a failed answer) are joined; a trailing answer is dropped', async () => {
  const { call, sent } = load();
  const r = await call([
    { role: 'assistant', content: 'welcome' },
    { role: 'user', content: 'q1' },
    { role: 'user', content: 'q2' },
    { role: 'assistant', content: 'a' },
    { role: 'user', content: 'q3' },
    { role: 'assistant', content: 'stray' },
  ]);
  assert.equal(r.status, 200);
  const m = sent[0];
  assert.ok(valid(m), JSON.stringify(m));
  assert.equal(m.length, 3);
  assert.match(m[0].content, /q1\n\nq2$/);
  assert.equal(m[2].content, 'q3');
  // No question at all is still refused.
  assert.equal((await call([{ role: 'assistant', content: 'hi' }])).status, 400);
});
