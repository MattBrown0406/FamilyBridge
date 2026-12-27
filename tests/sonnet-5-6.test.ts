import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { failDb } from './helpers/faildb';
import { loadModule } from './helpers/module';

// December 21: FamilyBridge's AI moved from Claude Sonnet 5 to Claude Sonnet 5.6, named once in _shared/model.ts.
// Sonnet 5.6 can end a JSON answer with stop_reason "schema_enforcement_failed"; that answer is never used.
type Row = Record<string, any>;

test('one model for the AI: Sonnet 5.6, named only in _shared/model.ts', () => {
  const m = loadModule('supabase/functions/_shared/model.ts', {});
  assert.equal(m.MODEL, 'claude-sonnet-5-6');
  assert.equal(m.schemaFailed('schema_enforcement_failed'), true);
  assert.equal(m.schemaFailed('end_turn'), false);
  const dirs = readdirSync('supabase/functions', { withFileTypes: true }).filter((d) => d.isDirectory() && d.name !== '_shared');
  const callers: string[] = [];
  for (const d of dirs) {
    let src: string;
    try { src = readFileSync(`supabase/functions/${d.name}/index.ts`, 'utf8'); } catch { continue; }
    assert.doesNotMatch(src, /claude-(sonnet|opus|haiku|fable)-/, `${d.name} names a model of its own`);
    if (/messages\.create\(/.test(src)) {
      callers.push(d.name);
      assert.match(src, /from '\.\.\/_shared\/model\.ts'/, `${d.name} takes the model from _shared/model.ts`);
      assert.match(src, /model: MODEL\b/, `${d.name} sends MODEL`);
    }
  }
  assert.deepEqual(callers.sort(), ['aftercare-extract', 'coach', 'crisis-close', 'doc-ai', 'insights', 'live-coach', 'money-proof', 'outreach', 'pro-assistant', 'program-guide', 'rehearse']);
  // Every function that asks for JSON by schema handles the schema failure.
  for (const f of ['aftercare-extract', 'doc-ai', 'insights', 'money-proof', 'outreach', 'program-guide', 'rehearse']) {
    assert.match(readFileSync(`supabase/functions/${f}/index.ts`, 'utf8'), /schemaFailed\(/, `${f} checks for a schema failure`);
  }
  // The crisis safety check keeps its own fast model.
  assert.match(readFileSync('supabase/functions/_shared/crisisClassifier.ts', 'utf8'), /MODEL = 'claude-haiku-5-5'/);
});

function outreach(reply: Row) {
  const tables: Record<string, Row[]> = {
    family_members: [
      { id: 'me', family_id: 'f1', user_id: 'u1', name: 'Pat', role: 'parent', relation: 'mom', status: 'active', left_at: null, created_at: '1' },
      { id: 'lo', family_id: 'f1', user_id: null, name: 'Sam', role: 'recovery', relation: 'son', status: 'active', left_at: null, created_at: '2' },
    ],
    families: [{ id: 'f1', stage: 'treatment' }],
  };
  const d = failDb(tables, () => false);
  const sb = { from: d.from, rpc: async () => ({ data: false, error: null }), auth: { getUser: async () => ({ data: { user: { id: 'u1', user_metadata: { ai_consent_at: 'x' } } } }) } };
  const asked: Row[] = [];
  let refunds = 0;
  class Anthropic {
    static RateLimitError = class extends Error {}; static APIError = class extends Error {};
    messages = { create: async (p: Row) => (asked.push(p), reply) };
  }
  let handler: any;
  loadModule('supabase/functions/outreach/index.ts', {
    'npm:@anthropic-ai/sdk@0.137.0': { default: Anthropic, __esModule: true },
    'npm:@supabase/supabase-js@2': { createClient: () => sb },
    '../_shared/plus.ts': { freeLimitReached: () => new Response('x', { status: 403 }), plusRequired: () => new Response('x', { status: 403 }), refundFreeAi: async () => { refunds++; }, useFreeAi: async () => ({ status: 'free', period: '2026-11-01' }) },
  }, { Deno: { env: { get: () => 'x' }, serve: (h: any) => { handler = h; } }, console: { ...console, error: () => {} } });
  const call = async () => {
    const r = await handler(new Request('https://x', { method: 'POST', headers: { Authorization: 'Bearer t' }, body: JSON.stringify({ familyId: 'f1', draft: 'come home' }) }));
    return { status: r.status, body: await r.json() };
  };
  return { call, asked, refunds: () => refunds };
}

test('outreach asks Sonnet 5.6 and uses a good answer', async () => {
  const h = outreach({ stop_reason: 'end_turn', content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: JSON.stringify({ versions: [{ text: 'We love you.', why: 'warm' }] }) }] });
  const r = await h.call();
  assert.equal(h.asked[0].model, 'claude-sonnet-5-6');
  assert.equal(r.status, 200);
  assert.equal(h.refunds(), 0);
});

test('outreach: a schema failure is never parsed or shown; the free use is given back', async () => {
  // What Sonnet 5.6 wrote before giving up is cut-off JSON.
  const h = outreach({ stop_reason: 'schema_enforcement_failed', content: [{ type: 'text', text: '{"versions":[{"text":"We lo' }] });
  const r = await h.call();
  assert.equal(r.status, 422);
  assert.deepEqual(r.body, { error: 'unavailable' });
  assert.equal(h.refunds(), 1);
});
