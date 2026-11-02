// The coach and Live Coaching steer by the practice guidance of the family the conversation is about, never by the
// person's other families: the app names the family (familyId); a family the person isn't an active member of is
// refused; a build that names none gets guidance only when the person is in exactly one family.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadModule } from './helpers/module';

type Row = Record<string, any>;

function harness(path: string, families: string[], extra: Row = {}, hasPlus = true) {
  const asked: Row[] = [];
  const rpcs: string[] = [];
  const tables: Record<string, Row[]> = {
    family_members: [
      ...families.map((f) => ({ family_id: f, user_id: 'u1', status: 'active', left_at: null })),
      // A family this person left: still a row, never theirs.
      { family_id: 'fGone', user_id: 'u1', status: 'active', left_at: '2026-01-01T00:00:00Z' },
    ],
    family_links: [
      { family_id: 'fA', guidance: 'GUIDANCE-A', expires_at: null, status: 'active', organizations: { name: 'Practice A' } },
      { family_id: 'fB', guidance: 'GUIDANCE-B', expires_at: null, status: 'active', organizations: { name: 'Practice B' } },
      { family_id: 'fGone', guidance: 'GUIDANCE-GONE', expires_at: null, status: 'active', organizations: { name: 'Practice C' } },
    ],
  };
  const from = (t: string) => {
    let rows = [...(tables[t] ?? [])];
    const q: any = { then: (r: any) => r({ data: rows, error: null }), maybeSingle: async () => ({ data: rows[0] ?? null, error: null }) };
    q.eq = (c: string, v: any) => ((rows = rows.filter((x) => !(c in x) || x[c] === v)), q);
    q.in = (c: string, v: any[]) => ((rows = rows.filter((x) => v.includes(x[c]))), q);
    for (const m of ['select', 'neq', 'or', 'is', 'gt', 'gte', 'lte', 'order', 'limit']) q[m] = () => q;
    return q;
  };
  const sb = {
    auth: { getUser: async () => ({ data: { user: { id: 'u1', user_metadata: { ai_consent_at: 'x' } } } }) },
    rpc: async (name: string) => (rpcs.push(name), { data: name === 'user_has_plus' ? hasPlus : true, error: null }),
    from,
  };
  class Anthropic {
    static RateLimitError = class extends Error {}; static APIError = class extends Error {};
    messages = { create: async (p: Row) => (asked.push(p), { stop_reason: 'end_turn', content: [{ type: 'text', text: 'STATE: calm\nok' }] }) };
  }
  let handler: any;
  const plus = { freeLimitReached: () => new Response('x'), plusRequired: () => new Response('x', { status: 403 }), refundFreeAi: async () => {}, useFreeAi: async () => (rpcs.push('useFreeAi'), { status: 'plus' }) };
  loadModule(path, { 'npm:@anthropic-ai/sdk': { default: Anthropic, __esModule: true }, 'npm:@supabase/supabase-js@2': { createClient: () => sb }, '../_shared/plus.ts': plus },
    { Deno: { env: { get: () => 'x' }, serve: (h: any) => { handler = h; } }, console: { ...console, error: () => {} } });
  const body = path.includes('live-coach')
    ? { kind: 'debrief', transcript: 'talking with my daughter about rent', ...extra }
    : { context: 'Family context', messages: [{ role: 'user', content: 'what should I say to my daughter?' }], ...extra };
  const call = async () => {
    const res = await handler(new Request('https://x', { method: 'POST', headers: { Authorization: 'Bearer t' }, body: JSON.stringify(body) }));
    return { status: res.status, body: await res.json().catch(() => null) };
  };
  return { call, asked, rpcs };
}

const counted = (rpcs: string[]) => rpcs.filter((r) => ['bump_coach_usage', 'bump_live_usage', 'useFreeAi'].includes(r));

for (const [path, name] of [['supabase/functions/coach/index.ts', 'coach'], ['supabase/functions/live-coach/index.ts', 'live-coach']] as const) {
  test(`${name}: two families, familyId given → only that family's guidance reaches the AI`, async () => {
    for (const [fid, mine, other] of [['fA', /GUIDANCE-A/, /GUIDANCE-B/], ['fB', /GUIDANCE-B/, /GUIDANCE-A/]] as const) {
      const h = harness(path, ['fA', 'fB'], { familyId: fid });
      assert.equal((await h.call()).status, 200);
      const sent = JSON.stringify(h.asked[0]);
      assert.match(sent, mine);
      assert.doesNotMatch(sent, other);
      assert.doesNotMatch(sent, /GUIDANCE-GONE/);
    }
  });

  test(`${name}: a familyId the person isn't an active member of is refused, before any use or AI`, async () => {
    for (const fid of ['fZ', 'fGone']) {
      const h = harness(path, ['fA', 'fB'], { familyId: fid });
      const res = await h.call();
      assert.equal(res.status, 403);
      assert.equal(res.body?.error, 'not_in_family');
      assert.deepEqual(counted(h.rpcs), []);
      assert.equal(h.asked.length, 0);
    }
  });

  test(`${name}: no familyId and two families → no guidance at all`, async () => {
    const h = harness(path, ['fA', 'fB']);
    assert.equal((await h.call()).status, 200);
    assert.doesNotMatch(JSON.stringify(h.asked[0]), /GUIDANCE-/);
  });

  test(`${name}: no familyId and one family → that family's guidance`, async () => {
    const h = harness(path, ['fB']);
    assert.equal((await h.call()).status, 200);
    const sent = JSON.stringify(h.asked[0]);
    assert.match(sent, /GUIDANCE-B/);
    assert.doesNotMatch(sent, /GUIDANCE-A|GUIDANCE-GONE/);
  });
}

test('live-coach: someone removed from their only family, with no Plus elsewhere, is told not_in_family (not the upsell)', async () => {
  // fGone is the family they left; they're in no other family, so they have no Plus.
  const h = harness('supabase/functions/live-coach/index.ts', [], { familyId: 'fGone' }, false);
  const res = await h.call();
  assert.equal(res.status, 403);
  assert.equal(res.body?.error, 'not_in_family');
  assert.deepEqual(counted(h.rpcs), []);
  assert.equal(h.asked.length, 0);
});
