// Parallel rehearse calls: two starts with one session left keep exactly one; parallel debriefs make one AI call
// (claimed before the call, given back when it fails), and a failed save of the debrief is an error, not a success.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { failDb } from './helpers/faildb';
import { loadModule } from './helpers/module';

type Row = Record<string, any>;

function setup(seed: Row[] = [], o: { aiFails?: () => boolean; fail?: (t: string, op: string, n: number) => boolean } = {}) {
  const tables: Record<string, Row[]> = {
    family_members: [
      { id: 'me', family_id: 'f1', user_id: 'u1', name: 'Pat Lee', role: 'parent', relation: 'Mom', status: 'active' },
      { id: 'lo', family_id: 'f1', user_id: null, name: 'Jordan Lee', role: 'recovery', relation: 'son', status: 'active', left_at: null },
    ],
    boundaries: [],
    rehearsal_sessions: seed,
  };
  const d = failDb(tables, o.fail);
  const client = {
    from: d.from,
    rpc: async () => ({ data: true, error: null }),
    auth: { getUser: async () => ({ data: { user: { id: 'u1', user_metadata: { ai_consent_at: 'x' } } } }) },
  };
  let aiCalls = 0;
  class Anthropic {
    static RateLimitError = class extends Error {};
    messages = {
      create: async () => {
        aiCalls++;
        await new Promise((r) => setTimeout(r, 20));
        if (o.aiFails?.()) throw new Error('overloaded');
        return { stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify({ scores: { warmth: 4, clarity: 4, boundaries: 4, calm: 4 }, wentWell: ['a'], workOn: ['b'], tryThis: 'c' }) }] };
      },
    };
  }
  let handler: any;
  loadModule('supabase/functions/rehearse/index.ts', {
    'npm:@anthropic-ai/sdk@0.137.0': { default: Anthropic, __esModule: true },
    'npm:@supabase/supabase-js@2': { createClient: () => client },
    '../_shared/plus.ts': { plusRequired: () => new Response('plus', { status: 403 }) },
  }, { Deno: { env: { get: () => 'x' }, serve: (h: any) => { handler = h; } }, console: { ...console, error: () => {} } });
  const call = async (body: Row) => (await handler(new Request('https://x', { method: 'POST', headers: { Authorization: 'Bearer t' }, body: JSON.stringify(body) }))).status;
  return { call, tables, ai: () => aiCalls };
}

const START = { action: 'start', familyId: 'f1', temperament: 'defensive', topic: 'money' };
const session = () => ({ id: 's1', user_id: 'u1', family_id: 'f1', temperament: 'defensive', language: 'en', context: { userName: 'Pat', lovedName: 'Jordan' }, transcript: [{ role: 'user', text: 'hi' }, { role: 'partner', text: 'what' }, { role: 'user', text: 'talk' }, { role: 'partner', text: 'no' }], debrief: null, pending_at: null });

test('rehearse start: two parallel starts with one session left keep exactly one', async () => {
  const seed = Array.from({ length: 9 }, (_, i) => ({ id: `old${i}`, user_id: 'u1', created_at: new Date(Date.now() - 3600e3).toISOString() }));
  const h = setup(seed);
  const r = await Promise.all([h.call(START), h.call(START)]);
  assert.deepEqual([...r].sort(), [200, 429]);
  assert.equal(h.tables.rehearsal_sessions.length, 10);
});

test('rehearse debrief: 25 parallel calls make one AI call; the others are told busy', async () => {
  const h = setup([session()]);
  const r = await Promise.all(Array.from({ length: 25 }, () => h.call({ action: 'debrief', sessionId: 's1' })));
  assert.equal(h.ai(), 1);
  assert.deepEqual([...new Set(r)].sort(), [200, 409]);
  assert.ok(h.tables.rehearsal_sessions[0].debrief, 'saved');
  assert.equal(h.tables.rehearsal_sessions[0].pending_at, null, 'claim cleared');
  assert.equal(await h.call({ action: 'debrief', sessionId: 's1' }), 200, 'the saved one, without asking the AI');
  assert.equal(h.ai(), 1);
});

test('rehearse debrief: a failed AI call gives the claim back, so trying again works', async () => {
  let fails = true;
  const h = setup([session()], { aiFails: () => fails });
  assert.equal(await h.call({ action: 'debrief', sessionId: 's1' }), 502);
  assert.equal(h.tables.rehearsal_sessions[0].pending_at, null);
  fails = false;
  assert.equal(await h.call({ action: 'debrief', sessionId: 's1' }), 200);
});

test('rehearse debrief: a failed save is a 502 (not shown as done), and the claim is given back', async () => {
  // update 1 is the claim, 2 the save, 3 the give-back.
  const h = setup([session()], { fail: (t, op, n) => t === 'rehearsal_sessions' && op === 'update' && n === 2 });
  assert.equal(await h.call({ action: 'debrief', sessionId: 's1' }), 502);
  assert.equal(h.tables.rehearsal_sessions[0].debrief, null);
  assert.equal(h.tables.rehearsal_sessions[0].pending_at, null);
});
