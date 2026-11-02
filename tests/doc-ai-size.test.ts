import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadModule } from './helpers/module';

// Five PDFs at the app's 5 MB each are over the AI's request limit: doc-ai refuses files that come to more than about
// 24 MB together, before today's AI use is counted, with an answer the app shows as "try fewer pages".
type Row = Record<string, any>;

function setup(failRpc = '') {
  const rpcs: string[] = [];
  const asked: Row[] = [];
  const sb = {
    auth: { getUser: async () => ({ data: { user: { id: 'u1', user_metadata: { ai_consent_at: 'x' } } } }) },
    rpc: async (name: string) => (rpcs.push(name), name === failRpc ? { data: null, error: { message: 'timeout' } } : { data: true, error: null }),
  };
  class Anthropic {
    static RateLimitError = class extends Error {};
    static BadRequestError = class extends Error {};
    static APIError = class extends Error {};
    messages = { create: async (p: Row) => (asked.push(p), { stop_reason: 'end_turn', content: [{ type: 'text', text: '{"readable":true}' }] }) };
  }
  let handler: any;
  loadModule('supabase/functions/doc-ai/index.ts', {
    'npm:@anthropic-ai/sdk': { __esModule: true, default: Anthropic },
    'npm:@supabase/supabase-js@2': { createClient: () => sb },
    '../_shared/plus.ts': { plusRequired: () => new Response('plus', { status: 403 }) },
  }, { Deno: { env: { get: () => 'x' }, serve: (h: any) => { handler = h; } }, console: { ...console, error: () => {} } });
  const call = async (files: Row[]) => {
    const r: Response = await handler(new Request('https://x', { method: 'POST', headers: { Authorization: 'Bearer t' }, body: JSON.stringify({ mode: 'lab', files }) }));
    return { status: r.status, body: await r.json() };
  };
  return { call, rpcs, asked };
}
// A base64 file of about `mb` MB decoded.
const pdf = (mb: number) => ({ media_type: 'application/pdf', data: 'A'.repeat(Math.ceil((mb * 1_000_000 * 4) / 3)) });

test('doc-ai: files over about 24 MB together are refused before the AI use is counted', async () => {
  const h = setup();
  const r = await h.call([pdf(5), pdf(5), pdf(5), pdf(5), pdf(5)]);
  assert.equal(r.status, 422);
  assert.equal(r.body.code, 'too_large');
  assert.match(r.body.error, /too long/, 'the app shows its "try fewer pages" message for this');
  assert.ok(!h.rpcs.includes('bump_coach_usage'));
  assert.equal(h.asked.length, 0);
});

test('doc-ai: files under the cap together still go to the AI', async () => {
  const h = setup();
  const r = await h.call([pdf(5), pdf(5), pdf(5), pdf(5)]);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.ok(h.rpcs.includes('bump_coach_usage'));
  assert.equal(h.asked.length, 1);
});

// A file doc-ai can't send is refused, not left out (the AI would answer as if it had read them all).
test('doc-ai: a file of 7,000,000 base64 characters or more is refused as too long, not dropped', async () => {
  const h = setup();
  const r = await h.call([{ media_type: 'application/pdf', data: 'A'.repeat(7_000_000) }, pdf(1)]);
  assert.equal(r.status, 422);
  assert.match(r.body.error, /too long/, 'the app shows its "try fewer pages" message for this');
  assert.ok(!h.rpcs.includes('bump_coach_usage'));
  assert.equal(h.asked.length, 0);
});

test('doc-ai: a file of an unsupported type is refused with 400, not dropped', async () => {
  for (const f of [{ media_type: 'image/heic', data: 'AAAA' }, { media_type: 'text/html', data: 'AAAA' }, { media_type: 'application/pdf', data: 42 }]) {
    const h = setup();
    const r = await h.call([pdf(1), f]);
    assert.equal(r.status, 400, JSON.stringify(f));
    assert.match(r.body.error, /couldn.t be read/, 'the app shows its "couldn\'t be read" message for this');
    assert.ok(!h.rpcs.includes('bump_coach_usage'));
    assert.equal(h.asked.length, 0);
  }
});

test('doc-ai: more than 5 files are refused as too long ("try fewer pages"), never read in part', async () => {
  const h = setup();
  const r = await h.call([pdf(1), pdf(1), pdf(1), pdf(1), pdf(1), pdf(1)]);
  assert.equal(r.status, 422);
  assert.match(r.body.error, /too long/, 'the app shows its "try fewer pages" message for this');
  assert.ok(!h.rpcs.includes('bump_coach_usage'));
  assert.equal(h.asked.length, 0);
  const five = setup();
  assert.equal((await five.call([pdf(1), pdf(1), pdf(1), pdf(1), pdf(1)])).status, 200);
});

test('doc-ai: when today\'s AI use can\'t be counted, it says busy (503), not that the limit was reached', async () => {
  const h = setup('bump_coach_usage');
  const r = await h.call([pdf(1)]);
  assert.equal(r.status, 503, JSON.stringify(r.body));
  assert.doesNotMatch(r.body.error, /limit/);
  assert.equal(h.asked.length, 0, 'still fails closed: nothing read');
});

test('doc-ai: when the Plus check fails, it says busy (503), not the upgrade answer', async () => {
  const h = setup('user_has_plus');
  const r = await h.call([pdf(1)]);
  assert.equal(r.status, 503, JSON.stringify(r.body));
  assert.ok(!h.rpcs.includes('bump_coach_usage'));
  assert.equal(h.asked.length, 0, 'still fails closed: nothing read');
});

// Round 72: a photo over the AI's 5 MB per image (5,000,000 base64 characters) is refused before the use is counted,
// as coach refuses a screenshot; a PDF keeps the 7,000,000 cap.
test('doc-ai: a photo over 5,000,000 base64 characters is refused (422 too_large) before the use is counted; a PDF that size is read', async () => {
  for (const media_type of ['image/jpeg', 'image/png', 'image/webp', 'image/gif']) {
    const h = setup();
    const r = await h.call([{ media_type, data: 'A'.repeat(5_000_004) }]);
    assert.deepEqual([r.status, r.body], [422, { error: 'That photo is too large. Try a smaller one.', code: 'too_large' }], media_type);
    assert.ok(!h.rpcs.includes('bump_coach_usage'), media_type);
    assert.equal(h.asked.length, 0, media_type);
  }
  const ok = setup();
  assert.equal((await ok.call([{ media_type: 'image/jpeg', data: 'A'.repeat(5_000_000) }])).status, 200, 'at the limit is read');
  const big = setup();
  assert.equal((await big.call([{ media_type: 'application/pdf', data: 'A'.repeat(6_000_000) }])).status, 200, 'a PDF keeps the 7M cap');
  assert.equal(big.asked.length, 1);
});
