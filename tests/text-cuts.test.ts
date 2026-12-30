import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadModule } from './helpers/module';

// Text is cut by characters (code points, as Postgres char_length counts them), never through an emoji: a cut by
// UTF-16 units leaves half a surrogate pair, which fails the column's length check or isn't valid text to send on.
type Row = Record<string, any>;
const lone = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

async function rehearsal(topic: string, others = 0, rollback: 'ok' | 'return' | 'throw' = 'ok') {
  const rows: Row[] = [];
  const removed: string[] = [];
  const errors: unknown[][] = [];
  const q = (t: string): any => {
    let removing = false;
    let id = '';
    const self: any = {
      select: () => self, eq: (key: string, value: string) => { if (key === 'id') id = value; return self; },
      order: () => self, limit: () => self, gte: () => self,
      maybeSingle: async () => ({ data: t === 'family_members' ? { id: 'm1', name: 'Dad', role: 'parent', relation: 'father', family_id: 'f1' } : null, error: null }),
      insert: (row: Row) => {
        assert.equal(t, 'rehearsal_sessions');
        // Other starts appear between the initial count and the post-insert read.
        for (let i = 0; i < others; i++) rows.push({ id: 'prior-' + i, created_at: '2026-01-01T00:00:00Z' });
        rows.push({ ...row, id: 's1', created_at: '2026-01-01T00:00:01Z' });
        return { select: () => ({ single: async () => ({ data: { id: 's1' }, error: null }) }) };
      },
      delete: () => { removing = true; return self; },
      then: (resolve: any) => {
        if (removing) {
          assert.equal(t, 'rehearsal_sessions');
          removed.push(id);
          if (rollback === 'throw') throw Error('fixture rollback');
          if (rollback === 'return') return resolve({ data: null, error: { message: 'fixture rollback' } });
          const index = rows.findIndex(row => row.id === id);
          if (index !== -1) rows.splice(index, 1);
        }
        const data = t === 'rehearsal_sessions' ? rows.slice() : [];
        resolve({ data, error: null, count: data.length });
      },
    };
    return self;
  };
  const db = { from: q, rpc: async () => ({ data: true, error: null }), auth: { getUser: async () => ({ data: { user: { id: 'u1', user_metadata: { ai_consent_at: 'x' } } } }) } };
  class Anthropic { static RateLimitError = class {}; static APIError = class {}; messages = {}; }
  let handler: any;
  loadModule('supabase/functions/rehearse/index.ts', {
    'npm:@anthropic-ai/sdk@0.137.0': { default: Anthropic, __esModule: true },
    'npm:@supabase/supabase-js@2': { createClient: () => db },
    '../_shared/plus.ts': { plusRequired: () => null },
  }, { console: { error: (...args: unknown[]) => errors.push(args) }, Deno: { env: { get: (k: string) => (k === 'ELEVENLABS_VOICES' ? undefined : 'x') }, serve: (h: any) => { handler = h; } } });
  const response = await handler(new Request('https://x', { method: 'POST', headers: { Authorization: 'Bearer t' }, body: JSON.stringify({ action: 'start', familyId: 'f1', temperament: 'guarded', topic: topic + 'more' }) }));
  return { status: response.status, body: await response.json(), rows, removed, errors };
}

test('rehearse start: an eleventh row is rejected and only the new row can be rolled back', async () => {
  for (const outcome of ['ok', 'return', 'throw'] as const) {
    const result = await rehearsal('fixture', 10, outcome);
    assert.deepEqual(result.removed, ['s1']);
    assert.equal(result.rows.filter(row => row.id.startsWith('prior-')).length, 10);
    assert.equal(result.rows.some(row => row.id === 's1'), outcome !== 'ok');
    assert.equal(result.status, outcome === 'throw' ? 502 : 429);
    assert.equal(result.errors.length, outcome === 'throw' ? 1 : 0);
    if (outcome === 'throw') assert.match(String(result.errors[0][2]), /fixture rollback/);
    else assert.equal(result.body.error, 'limit_plus');
    assert.equal(result.body.sessionId, undefined);
  }
});

test('rehearse start: a 600-character topic ending in an emoji is kept whole', async () => {
  const topic = 'a'.repeat(599) + '🙏';
  const { status, body, rows, removed, errors } = await rehearsal(topic, 9);
  assert.equal(status, 200);
  assert.equal(body.sessionId, 's1');
  assert.equal(rows.length, 10);
  assert.deepEqual(errors, []);
  assert.deepEqual(removed, []);
  const stored = rows.find(row => row.id === 's1');
  assert.equal(stored?.topic, topic);
  assert.equal(Array.from(stored!.topic).length, 600);
  assert.doesNotMatch(stored!.topic, lone);
});

test('outreach: a long draft is cut on a character boundary before it is sent', async () => {
  const sent: string[] = [];
  const q: any = { select: () => q, eq: () => q, maybeSingle: async () => ({ data: { stage: 'using' }, error: null }),
    then: (res: any) => res({ data: [{ id: 'm1', user_id: 'u1', name: 'Dad', role: 'parent', relation: 'father', status: 'active', left_at: null, created_at: '2026-01-01' }], error: null }) };
  const sb = { from: () => q, rpc: async () => ({ data: true, error: null }), auth: { getUser: async () => ({ data: { user: { id: 'u1', user_metadata: { ai_consent_at: 'x' } } } }) } };
  class Anthropic {
    static RateLimitError = class {}; static APIError = class {};
    messages = { create: async (p: any) => (sent.push(JSON.stringify(p)), { stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify({ versions: [{ text: 'hi' }], safety: false }) }] }) };
  }
  let handler: any;
  loadModule('supabase/functions/outreach/index.ts', {
    'npm:@anthropic-ai/sdk@0.137.0': { default: Anthropic, __esModule: true },
    'npm:@supabase/supabase-js@2': { createClient: () => sb },
    '../_shared/plus.ts': { freeLimitReached: () => null, plusRequired: () => null, refundFreeAi: async () => {}, useFreeAi: async () => ({ status: 'plus' }) },
  }, { Deno: { env: { get: () => 'x' }, serve: (h: any) => { handler = h; } } });
  await handler(new Request('https://x', { method: 'POST', headers: { Authorization: 'Bearer t' }, body: JSON.stringify({ familyId: 'f1', draft: 'a'.repeat(1499) + '😊😊' }) }));
  const content = JSON.parse(sent[0]).messages[0].content as string;
  assert.ok(content.includes('a'.repeat(1499) + '😊\n</draft>'), 'cut after the first emoji, whole');
  assert.doesNotMatch(content, lone);
});

test('pro-assistant: a long text in the snapshot is capped on a character boundary', () => {
  const { fitSnapshot } = loadModule('supabase/functions/pro-assistant/index.ts', {
    'npm:@anthropic-ai/sdk@0.137.0': { default: class { static RateLimitError = class {}; static APIError = class {}; }, __esModule: true },
    'npm:@supabase/supabase-js@2': { createClient: () => ({}) },
    '../_shared/plus.ts': { paidPlanRequired: () => null },
  }, { Deno: { env: { get: () => 'x' }, serve: () => {} } }) as any;
  const out = JSON.parse(fitSnapshot({ wins: [{ text: 'w'.repeat(1999) + '🎉🎉', at: 'x' }] }, 60000));
  assert.equal(out.wins[0].text, 'w'.repeat(1999) + '🎉…');
  // Exactly 2000 characters (with an emoji) is not cut at all.
  assert.equal(JSON.parse(fitSnapshot({ wins: [{ text: 'w'.repeat(1999) + '🎉', at: 'x' }] }, 60000)).wins[0].text, 'w'.repeat(1999) + '🎉');
});
