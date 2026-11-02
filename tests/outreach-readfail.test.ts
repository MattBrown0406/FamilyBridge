import assert from 'node:assert/strict';
import { test } from 'node:test';
import { failDb } from './helpers/faildb';
import { loadModule } from './helpers/module';

// outreach: a failed families.stage (or member) read must not become "still using" (or no loved one): answer busy
// before any free use is counted.
type Row = Record<string, any>;

function setup(fail: (t: string, op: string) => boolean) {
  const tables: Record<string, Row[]> = {
    family_members: [
      { id: 'me', family_id: 'f1', user_id: 'u1', name: 'Pat', role: 'parent', relation: 'mom', status: 'active', left_at: null, created_at: '1' },
      { id: 'lo', family_id: 'f1', user_id: null, name: 'Sam', role: 'recovery', relation: 'son', status: 'active', left_at: null, created_at: '2' },
    ],
    families: [{ id: 'f1', stage: 'treatment' }],
  };
  const d = failDb(tables, fail);
  const sb = {
    from: d.from,
    rpc: async () => ({ data: false, error: null }), // not Plus: the free path
    auth: { getUser: async () => ({ data: { user: { id: 'u1', user_metadata: { ai_consent_at: 'x' } } } }) },
  };
  const sent: string[] = [];
  let freeUses = 0;
  class Anthropic {
    static RateLimitError = class extends Error {}; static APIError = class extends Error {};
    messages = { create: async (p: Row) => (sent.push(p.messages[0].content), { stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify({ options: [{ text: 'hi', why: 'w' }] }) }] }) };
  }
  let handler: any;
  loadModule('supabase/functions/outreach/index.ts', {
    'npm:@anthropic-ai/sdk@0.137.0': { default: Anthropic, __esModule: true },
    'npm:@supabase/supabase-js@2': { createClient: () => sb },
    '../_shared/plus.ts': { freeLimitReached: () => new Response('x', { status: 403 }), plusRequired: () => new Response('x', { status: 403 }), refundFreeAi: async () => {}, useFreeAi: async () => (freeUses++, { status: 'free', period: '2026-11-01' }) },
  }, { Deno: { env: { get: () => 'x' }, serve: (h: any) => { handler = h; } }, console: { ...console, error: () => {} } });
  const call = async () => {
    const r = await handler(new Request('https://x', { method: 'POST', headers: { Authorization: 'Bearer t' }, body: JSON.stringify({ familyId: 'f1', draft: 'come home' }) }));
    return r.status;
  };
  return { call, sent, freeUses: () => freeUses };
}

for (const t of ['families', 'family_members']) {
  test(`outreach: a failed ${t} read answers 503 busy before a free use is counted`, async () => {
    const h = setup((tb, op) => tb === t && op === 'select');
    assert.equal(await h.call(), 503);
    assert.equal(h.freeUses(), 0);
    assert.equal(h.sent.length, 0);
  });
}

test('outreach: with reads working, the stage reaches the AI', async () => {
  const h = setup(() => false);
  await h.call();
  assert.match(h.sent[0] ?? '', /Loved one: "Sam" \("son"\), in treatment\./);
});
