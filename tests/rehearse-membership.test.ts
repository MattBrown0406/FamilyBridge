// A rehearsal turn (reply, debrief, speak) re-checks that the person is still an active member of the session's
// family: someone removed mid-session is refused (403 not_in_family) before anything is claimed or the AI is asked,
// and a failed membership read answers 503 busy, never a turn.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { failDb } from './helpers/faildb';
import { loadModule } from './helpers/module';

type Row = Record<string, any>;

function setup(me: Row | null, fail?: (t: string, op: string, n: number) => boolean) {
  const session: Row = { id: 's1', user_id: 'u1', family_id: 'f1', temperament: 'defensive', language: 'en', turns: 1, spoken: 0, pending_at: null, ended_at: null, broke_character: false, debrief: null,
    context: { userName: 'Pat', lovedName: 'Jordan' }, transcript: [{ role: 'user', text: 'hi' }, { role: 'partner', text: 'what' }] };
  const tables: Record<string, Row[]> = {
    family_members: me ? [{ id: 'me', family_id: 'f1', user_id: 'u1', role: 'parent', status: 'active', ...me }] : [],
    rehearsal_sessions: [session],
  };
  const d = failDb(tables, fail);
  const client = {
    from: d.from,
    rpc: async () => ({ data: true, error: null }),
    auth: { getUser: async () => ({ data: { user: { id: 'u1', user_metadata: { ai_consent_at: 'x' } } } }) },
  };
  let aiCalls = 0;
  let fetches = 0;
  class Anthropic {
    static RateLimitError = class extends Error {}; static APIError = class extends Error {};
    messages = { create: async () => (aiCalls++, { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Fine, I hear you.' }] }) };
  }
  let handler: any;
  loadModule('supabase/functions/rehearse/index.ts', {
    'npm:@anthropic-ai/sdk': { default: Anthropic, __esModule: true },
    'npm:@supabase/supabase-js@2': { createClient: () => client },
    '../_shared/plus.ts': { plusRequired: () => new Response('plus', { status: 403 }) },
  }, { Deno: { env: { get: () => 'x' }, serve: (h: any) => { handler = h; } }, console: { ...console, error: () => {} },
    fetch: async () => (fetches++, new Response('no', { status: 500 })) });
  const call = async (body: Row) => {
    const r: Response = await handler(new Request('https://x', { method: 'POST', headers: { Authorization: 'Bearer t' }, body: JSON.stringify({ sessionId: 's1', ...body }) }));
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  return { call, session, ai: () => aiCalls, fetches: () => fetches };
}

const TURNS: Row[] = [{ action: 'reply', text: 'I love you and I am worried.' }, { action: 'debrief' }, { action: 'speak' }];

for (const turn of TURNS) {
  for (const [who, me] of [['removed (left_at set)', { left_at: '2026-11-01T00:00:00Z' }], ['removed (no row any more)', null]] as const) {
    test(`rehearse ${turn.action}: a member ${who} mid-session is refused not_in_family, nothing claimed`, async () => {
      const h = setup(me);
      const res = await h.call(turn);
      assert.equal(res.status, 403);
      assert.equal(res.body?.error, 'not_in_family');
      assert.equal(h.ai(), 0);
      assert.equal(h.fetches(), 0);
      assert.equal(h.session.turns, 1);
      assert.equal(h.session.spoken, 0);
      assert.equal(h.session.pending_at, null);
    });
  }
  test(`rehearse ${turn.action}: a failed membership read answers 503 busy, nothing claimed`, async () => {
    const h = setup({ left_at: null }, (t, op) => t === 'family_members' && op === 'select');
    const res = await h.call(turn);
    assert.equal(res.status, 503);
    assert.equal(res.body?.error, 'busy');
    assert.equal(h.ai(), 0);
    assert.equal(h.session.turns, 1);
    assert.equal(h.session.pending_at, null);
  });
}

test('rehearse reply: a member still in the family takes the turn', async () => {
  const h = setup({ left_at: null });
  const res = await h.call(TURNS[0]);
  assert.equal(res.status, 200);
  assert.equal(h.ai(), 1);
  assert.equal(h.session.turns, 2);
});
