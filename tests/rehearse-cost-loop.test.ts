// Practice can't be looped into model calls without end (final security audit, 20261128000100): every model call
// counts against the person's daily ceiling (bump_ai_attempt), a debrief the model ran but couldn't finish is asked at
// most 3 times a session, and only a call that never reached the model gives its try back.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { failDb } from './helpers/faildb';
import { loadModule } from './helpers/module';

type Row = Record<string, any>;

class APIError extends Error { constructor(readonly status?: number) { super(`api ${status}`); } }
class RateLimitError extends APIError { constructor() { super(429); } }
class APIConnectionError extends APIError { constructor() { super(undefined); } }
class APIConnectionTimeoutError extends APIConnectionError {}

function setup(seed: Row, create: () => Promise<Row>, o: { allowed?: number } = {}) {
  const tables: Record<string, Row[]> = { rehearsal_sessions: [seed] };
  const d = failDb(tables);
  const attempts: Row[] = [];
  const client = {
    from: d.from,
    rpc: async (name: string, a: Row) => {
      if (name !== 'bump_ai_attempt') return { data: null, error: { message: `unexpected ${name}` } };
      attempts.push(a);
      return { data: attempts.length <= (o.allowed ?? Infinity), error: null };
    },
    auth: { getUser: async () => ({ data: { user: { id: 'u1', user_metadata: { ai_consent_at: 'x' } } } }) },
  };
  let aiCalls = 0;
  class Anthropic {
    static APIError = APIError; static RateLimitError = RateLimitError; static APIConnectionError = APIConnectionError; static APIConnectionTimeoutError = APIConnectionTimeoutError;
    messages = { create: async () => (aiCalls++, create()) };
  }
  let handler: any;
  loadModule('supabase/functions/rehearse/index.ts', {
    'npm:@anthropic-ai/sdk@0.137.0': { default: Anthropic, __esModule: true },
    'npm:@supabase/supabase-js@2': { createClient: () => client },
    '../_shared/plus.ts': { plusRequired: () => new Response('plus', { status: 403 }) },
  }, { Deno: { env: { get: () => 'x' }, serve: (h: any) => { handler = h; } }, console: { ...console, error: () => {} } });
  const call = async (body: Row) => {
    const r: Response = await handler(new Request('https://x', { method: 'POST', headers: { Authorization: 'Bearer t' }, body: JSON.stringify(body) }));
    return { status: r.status, body: await r.json() };
  };
  return { call, row: () => tables.rehearsal_sessions[0], ai: () => aiCalls, attempts };
}

const lines = [{ role: 'user', text: 'hi' }, { role: 'partner', text: 'what' }, { role: 'user', text: 'talk' }, { role: 'partner', text: 'no' }];
const session = (more: Row = {}) => ({ id: 's1', user_id: 'u1', family_id: 'f1', temperament: 'defensive', language: 'en', topic: '', context: { userName: 'Pat', lovedName: 'Jordan' }, transcript: lines, turns: 2, debrief: null, pending_at: null, ...more });
const DEBRIEF = { action: 'debrief', sessionId: 's1' };
const REPLY = { action: 'reply', sessionId: 's1', text: 'I love you' };
const cutOff = async () => ({ stop_reason: 'max_tokens', content: [{ type: 'text', text: '{"scores":' }] });
const good = async () => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify({ scores: { warmth: 4, clarity: 4, boundaries: 4, calm: 4 }, wentWell: ['a'], workOn: ['b'], tryThis: 'c' }) }] });

test('rehearse debrief: one the model ran but cut off is asked at most 3 times a session', async () => {
  const h = setup(session(), cutOff);
  for (let i = 0; i < 6; i++) assert.equal((await h.call(DEBRIEF)).status, 502);
  assert.equal(h.ai(), 3);
  assert.equal(h.row().debrief_tries, 3);
  assert.equal(h.row().pending_at, null, 'each claim was given back');
  assert.equal(h.attempts.length, 3, 'every model call was counted');
});

test('rehearse debrief: a call that never reached the model gives its try back; a timeout does not', async () => {
  for (const [name, err, tries] of [['connection', new APIConnectionError(), 0], ['overloaded', new APIError(529), 0], ['timeout', new APIConnectionTimeoutError(), 1]] as const) {
    const h = setup(session(), async () => { throw err; });
    assert.ok((await h.call(DEBRIEF)).status >= 429, name);
    assert.equal(h.row().debrief_tries, tries, name);
    assert.equal(h.row().pending_at, null, name);
  }
  const ok = setup(session({ debrief_tries: 2 }), good);
  assert.equal((await ok.call(DEBRIEF)).status, 200, 'a try left still works');
});

test('rehearse: past the daily ceiling a reply or debrief asks the model nothing, and gives the turn and claim back', async () => {
  const reply = setup(session(), good, { allowed: 0 });
  const r = await reply.call(REPLY);
  assert.deepEqual([r.status, r.body.error], [429, 'limit_plus']);
  assert.equal(reply.ai(), 0);
  assert.deepEqual([reply.row().turns, reply.row().pending_at], [2, null]);
  const debrief = setup(session(), good, { allowed: 0 });
  assert.equal((await debrief.call(DEBRIEF)).status, 429);
  assert.equal(debrief.ai(), 0);
  assert.deepEqual([debrief.row().debrief_tries, debrief.row().pending_at], [0, null]);
});

test('rehearse reply: a loop of empty answers gives each turn back but counts every model call', async () => {
  const h = setup(session(), async () => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: '' }] }), { allowed: 4 });
  const out = [];
  for (let i = 0; i < 6; i++) out.push((await h.call(REPLY)).status);
  assert.deepEqual(out, [502, 502, 502, 502, 429, 429]);
  assert.equal(h.ai(), 4);
  assert.equal(h.attempts.length, 6);
  assert.deepEqual(h.attempts[0], { p_user: 'u1', p_kind: 'rehearse' });
  assert.equal(h.row().turns, 2, 'no empty line saved');
  assert.equal(h.row().transcript.length, 4);
});
