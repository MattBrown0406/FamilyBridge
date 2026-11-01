import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadModule } from './helpers/module';

// Coach screenshots: WebP and GIF (common on the web) reach the AI as their own type, like JPEG and PNG; other types
// don't.
type Row = Record<string, any>;
function load() {
  const asked: Row[] = [];
  const from = () => {
    const q: any = { then: (r: any) => r({ data: [], error: null }), maybeSingle: async () => ({ data: null, error: null }) };
    for (const m of ['select', 'eq', 'in', 'neq', 'or', 'is', 'gte', 'lte', 'gt', 'order', 'limit']) q[m] = () => q;
    return q;
  };
  const sb = { auth: { getUser: async () => ({ data: { user: { id: 'u1', user_metadata: { ai_consent_at: 'x' } } } }) }, rpc: async () => ({ data: true, error: null }), from };
  class Anthropic {
    static RateLimitError = class extends Error {}; static APIError = class extends Error {};
    messages = { create: async (p: Row) => (asked.push(p), { stop_reason: 'end_turn', content: [{ type: 'text', text: 'ok' }] }) };
  }
  let handler: any;
  const plus = { freeLimitReached: () => new Response('x'), plusRequired: () => new Response('x'), refundFreeAi: async () => {}, useFreeAi: async () => ({ status: 'plus' }) };
  loadModule('supabase/functions/coach/index.ts', { 'npm:@anthropic-ai/sdk': { default: Anthropic, __esModule: true }, 'npm:@supabase/supabase-js@2': { createClient: () => sb }, '../_shared/plus.ts': plus },
    { Deno: { env: { get: () => 'x' }, serve: (h: any) => { handler = h; } } });
  return async (images: Row[]) => {
    await handler(new Request('https://x', { method: 'POST', headers: { Authorization: 'Bearer t' }, body: JSON.stringify({ language: 'en', messages: [{ role: 'user', content: 'what does this mean?' }], images }) }));
    const last = asked[0].messages[asked[0].messages.length - 1];
    return (Array.isArray(last.content) ? last.content : []).filter((b: Row) => b.type === 'image').map((b: Row) => b.source.media_type);
  };
}

test('coach: WebP and GIF screenshots go to the AI as their own type, with JPEG and PNG', async () => {
  const types = await load()([{ media_type: 'image/webp', data: 'QUJD' }, { media_type: 'image/gif', data: 'QUJD' }, { media_type: 'image/png', data: 'QUJD' }]);
  assert.deepEqual(types, ['image/webp', 'image/gif', 'image/png']);
});

test('coach: a screenshot of a type the AI does not read is not sent', async () => {
  assert.deepEqual(await load()([{ media_type: 'image/heic', data: 'QUJD' }, { media_type: 'image/jpeg', data: 'QUJD' }]), ['image/jpeg']);
});
