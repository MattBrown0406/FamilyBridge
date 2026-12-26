import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadModule } from './helpers/module';

// Coach screenshots: WebP and GIF (common on the web) reach the AI as their own type, like JPEG and PNG; other types
// don't.
type Row = Record<string, any>;
function load(rules?: Record<string, any>) {
  const asked: Row[] = [];
  const rpcs: string[] = [];
  let free = 0;
  const from = (table: string) => {
    const q: any = { then: (r: any) => r({ data: rules && table === 'family_members' ? Object.keys(rules).map(family_id => ({family_id})) : [], error: null }), maybeSingle: async () => ({ data: null, error: null }) };
    for (const m of ['select', 'eq', 'in', 'neq', 'or', 'is', 'gte', 'lte', 'gt', 'order', 'limit']) q[m] = () => q;
    return q;
  };
  const sb = { auth: { getUser: async () => ({ data: { user: { id: 'u1', user_metadata: { ai_consent_at: 'x' } } } }) }, rpc: async (name: string, args: Row) => (rpcs.push(name), { data: name === 'live_agreements' ? rules?.[args.p_family] : true, error: null }), from };
  class Anthropic {
    static RateLimitError = class extends Error {}; static APIError = class extends Error {};
    messages = { create: async (p: Row) => (asked.push(p), { stop_reason: 'end_turn', content: [{ type: 'text', text: 'ok' }] }) };
  }
  let handler: any;
  const plus = { freeLimitReached: () => new Response('x'), plusRequired: () => new Response('x'), refundFreeAi: async () => {}, useFreeAi: async () => (free++, { status: 'plus' }) };
  loadModule('supabase/functions/coach/index.ts', { 'npm:@anthropic-ai/sdk@0.137.0': { default: Anthropic, __esModule: true }, 'npm:@supabase/supabase-js@2': { createClient: () => sb }, '../_shared/plus.ts': plus },
    { Deno: { env: { get: () => 'x' }, serve: (h: any) => { handler = h; } } });
  const call = async (images: Row[], extra: Row = {}) => {
    const r: Response = await handler(new Request('https://x', { method: 'POST', headers: { Authorization: 'Bearer t' }, body: JSON.stringify({ language: 'en', messages: [{ role: 'user', content: 'what does this mean?' }], images, ...extra }) }));
    return { status: r.status, body: await r.clone().json().catch(() => null) };
  };
  const send = async (images: Row[]) => {
    await call(images);
    const last = asked[0].messages[asked[0].messages.length - 1];
    return (Array.isArray(last.content) ? last.content : []).filter((b: Row) => b.type === 'image').map((b: Row) => b.source.media_type);
  };
  return Object.assign(send, { call, asked, rpcs, used: () => free });
}

test('coach: WebP and GIF screenshots go to the AI as their own type, with JPEG and PNG', async () => {
  const types = await load()([{ media_type: 'image/webp', data: 'QUJD' }, { media_type: 'image/gif', data: 'QUJD' }, { media_type: 'image/png', data: 'QUJD' }]);
  assert.deepEqual(types, ['image/webp', 'image/gif', 'image/png']);
});

test('coach: a screenshot of a type the AI does not read is not sent', async () => {
  assert.deepEqual(await load()([{ media_type: 'image/heic', data: 'QUJD' }, { media_type: 'image/jpeg', data: 'QUJD' }]), ['image/jpeg']);
});

test('coach: a screenshot over 5,000,000 base64 characters is refused with too_large before any use is counted', async () => {
  const run = load();
  const r = await run.call([{ media_type: 'image/png', data: 'A'.repeat(5_000_001) }, { media_type: 'image/png', data: 'QUJD' }]);
  assert.equal(r.status, 422);
  assert.equal(r.body.code, 'too_large');
  assert.equal(run.asked.length, 0, 'the AI is not asked');
  assert.ok(!run.rpcs.includes('bump_coach_usage'), 'no daily use counted');
  assert.equal(run.used(), 0, 'no free use taken');
  // At the limit it still goes through.
  assert.deepEqual(await load()([{ media_type: 'image/png', data: 'A'.repeat(5_000_000) }]), ['image/png']);
});

test('coach: three screenshots at the 5,000,000-character limit are within the request size cap (not 413)', async () => {
  const at = { media_type: 'image/png', data: 'A'.repeat(5_000_000) };
  assert.deepEqual(await load()([at, at, at]), ['image/png', 'image/png', 'image/png']);
});
test('drafts, email screenshots and after-call questions respect the open family and pause under uncertainty', async () => {
  const h = load({a:[{when:'Bills',response:'No financial help'}], b:[{when:'Bills',response:'No cash'}], unavailable:null});
  for (const familyId of ['a','b']) {
    const r = await h.call([{media_type:'image/png',data:'QUJD'}], {familyId, useAgreements:true});
    assert.equal(r.status,200);
    const msg = JSON.stringify(h.asked.at(-1)?.messages);
    assert.ok(msg.includes(familyId === 'a' ? 'No financial help' : 'No cash'));
    assert.ok(!msg.includes(familyId === 'a' ? 'No cash' : 'No financial help'));
    assert.match(JSON.stringify(h.asked.at(-1)?.system), /move the person closer to recovery/);
  }
  await h.call([], {familyId:'a', useAgreements:false, afterCall:{summary:'Decided to wait.'}});
  const msg = JSON.stringify(h.asked.at(-1)?.messages);
  assert.match(msg,/Decided to wait/);
  assert.doesNotMatch(msg,/No financial help/);
  assert.equal((await h.call([], {familyId:'unavailable', useAgreements:true})).status,503);
  assert.equal((await h.call([], {familyId:'other', useAgreements:true})).status,403);
  assert.equal(h.asked.length,3);
});
