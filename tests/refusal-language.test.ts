import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadModule } from './helpers/module';

// When the model declines, coach and live-coach answer with a fixed safety text, in the language the person uses.
class RateLimitError extends Error {}
function load(path: string, tables: Record<string, unknown[]> = {}, create?: () => Promise<unknown>) {
  let handler: (r: Request) => Promise<Response> = async () => new Response('none');
  const env: Record<string, string> = { SUPABASE_URL: 'https://x', SUPABASE_ANON_KEY: 'a', ANTHROPIC_API_KEY: 'k' };
  const deno = { env: { get: (k: string) => env[k] }, serve: (h: any) => { handler = h; } };
  const from = (t: string) => {
    const q: any = { then: (r: any) => r({ data: tables[t] ?? [], error: null }) };
    for (const m of ['select', 'eq', 'in', 'neq', 'or', 'is', 'gte', 'lte', 'gt', 'order', 'limit']) q[m] = () => q;
    return q;
  };
  const sb = { auth: { getUser: async () => ({ data: { user: { id: 'u1', user_metadata: { ai_consent_at: 'x' } } } }) }, rpc: async () => ({ data: true, error: null }), from };
  class Anthropic {
    static RateLimitError = RateLimitError; static APIError = class {};
    messages = { create: create ?? (async () => ({ stop_reason: 'refusal', content: [] })) };
  }
  const plus = { freeLimitReached: () => new Response('x'), plusRequired: () => new Response('x'), refundFreeAi: async () => {}, useFreeAi: async () => ({ status: 'plus' }) };
  loadModule(path, { 'npm:@anthropic-ai/sdk@0.137.0': { default: Anthropic, __esModule: true }, 'npm:@supabase/supabase-js@2': { createClient: () => sb }, '../_shared/plus.ts': plus }, { Deno: deno });
  return async (body: unknown) => {
    const r = await handler(new Request('https://x', { method: 'POST', headers: { Authorization: 'Bearer t' }, body: JSON.stringify(body) }));
    return { status: r.status, body: await r.json() };
  };
}

test('coach: a declined question gets the safety text in Spanish for a Spanish user, English otherwise', async () => {
  const call = load('supabase/functions/coach/index.ts');
  const es = await call({ language: 'es', messages: [{ role: 'user', content: 'hola' }] });
  assert.equal(es.status, 200);
  assert.match(es.body.reply, /^No puedo ayudarte con eso\. .*911.*988.*1-800-662-4357/);
  const en = await call({ language: 'en', messages: [{ role: 'user', content: 'hi' }] });
  assert.match(en.body.reply, /^I can't help with that one\./);
});

test('live-coach: a declined cue is in Spanish for a Spanish user, English otherwise', async () => {
  const call = load('supabase/functions/live-coach/index.ts');
  const es = await call({ language: 'es', kind: 'cue', transcript: 'algo' });
  assert.equal(es.status, 200);
  assert.deepEqual(es.body, { state: 'tense', cue: 'No puedo ayudarte con eso. Si alguien está en peligro, llama al 911 o llama o envía un mensaje de texto al 988.' });
  const en = await call({ kind: 'cue', transcript: 'something' });
  assert.equal(en.body.cue, "I can't help with that one. If someone is in danger, call 911 or call/text 988.");
});

test('pro-assistant: a declined request is answered in Spanish for a Spanish staffer, English otherwise', async () => {
  const call = load('supabase/functions/pro-assistant/index.ts', {
    org_staff: [{ org_id: 'o1' }],
    family_links: [{ org_id: 'o1', scopes: {}, guidance: '', ai_allowed: true, organizations: { name: 'P' } }],
    organizations: [{ id: 'o1', plan: 'practice', plan_until: new Date(Date.now() + 864e5).toISOString() }],
  });
  const es = await call({ family_id: 'f1', task: 'summary', language: 'es' });
  assert.equal(es.status, 200);
  assert.equal(es.body.reply, 'No puedo ayudarte con esa solicitud.');
  const en = await call({ family_id: 'f1', task: 'summary' });
  assert.equal(en.body.reply, 'I can’t help with that request.');
});

test('live-coach: a declined debrief is an error (nothing to show or save); a declined cue or help says what to do in danger', async () => {
  const call = load('supabase/functions/live-coach/index.ts');
  const debrief = await call({ language: 'es', kind: 'debrief', transcript: 'algo' });
  assert.equal(debrief.status, 502);
  assert.equal(debrief.body.error, 'Live Coaching is unavailable right now.');
  assert.equal(debrief.body.cue, undefined);
  for (const kind of ['cue', 'help']) {
    const r = await call({ kind, transcript: 'something' });
    assert.equal(r.status, 200, kind);
    assert.equal(r.body.state, 'tense');
    assert.match(r.body.cue, /911.*988/);
  }
});

test('live-coach: the AI provider being busy is a 503, not the 429 of the daily limit', async () => {
  const call = load('supabase/functions/live-coach/index.ts', {}, async () => { throw new RateLimitError('rate limited'); });
  const e = console.error; console.error = () => {};
  try {
    const r = await call({ kind: 'cue', transcript: 'something' });
    assert.equal(r.status, 503);
    assert.match(r.body.error, /busy/);
  } finally { console.error = e; }
});

test('live-coach: an empty answer (state only, or cut off) is the 502 error, not a blank debrief or cue', async () => {
  const answers: [string, unknown][] = [
    ['debrief', { stop_reason: 'end_turn', content: [{ type: 'text', text: 'STATE: calm' }] }],
    ['debrief', { stop_reason: 'max_tokens', content: [] }],
    ['debrief', { stop_reason: 'max_tokens', content: [{ type: 'text', text: 'STATE: calm\nYou stayed calm and' }] }],
    ['cue', { stop_reason: 'end_turn', content: [{ type: 'text', text: '**STATE: tense**' }] }],
    ['help', { stop_reason: 'max_tokens', content: [] }],
  ];
  const e = console.error; console.error = () => {};
  try {
    for (const [kind, answer] of answers) {
      const r = await load('supabase/functions/live-coach/index.ts', {}, async () => answer)({ kind, transcript: 'something' });
      assert.equal(r.status, 502, `${kind} ${JSON.stringify(answer)}`);
      assert.equal(r.body.error, 'Live Coaching is unavailable right now.');
    }
    const ok = await load('supabase/functions/live-coach/index.ts', {}, async () => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'STATE: calm\nYou listened well.' }] }))({ kind: 'debrief', transcript: 'x' });
    assert.deepEqual([ok.status, ok.body], [200, { state: 'calm', cue: 'You listened well.' }]);
  } finally { console.error = e; }
});
