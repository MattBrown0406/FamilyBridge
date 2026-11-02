import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadModule } from './helpers/module';

// A voice clip is claimed before ElevenLabs is called; when the voice can't be made, the clip is given back, so
// repeated voice failures don't use up the session's clips.
type Row = Record<string, any>;
function harness(fetchImpl: (url: string, init: RequestInit) => Promise<Response>) {
  const session: Row = { id: 's1', user_id: 'u1', spoken: 0, temperament: 'guarded', language: 'en', context: {}, broke_character: false, transcript: [{ role: 'partner', text: 'Leave me alone.' }] };
  const from = (t: string) => {
    const f: [string, unknown][] = [];
    let patch: Row | null = null;
    const match = () => t === 'rehearsal_sessions' && f.every(([c, v]) => session[c] === v);
    const q: any = {
      select: () => q,
      eq: (c: string, v: unknown) => (f.push([c, v]), q),
      update: (p: Row) => ((patch = p), q),
      maybeSingle: async () => ({ data: match() ? { ...session } : null, error: null }),
      then: (res: any) => {
        // Still an active member of the session's family (each turn re-checks it).
        if (t === 'family_members') return res({ data: [{ id: 'me', left_at: null }], error: null });
        if (patch && match()) { Object.assign(session, patch); return res({ data: [{ id: 's1' }], error: null }); }
        return res({ data: patch ? [] : null, error: null });
      },
    };
    return q;
  };
  const db = { from, auth: { getUser: async () => ({ data: { user: { id: 'u1', user_metadata: { ai_consent_at: 'x' } } } }) } };
  class Anthropic { static RateLimitError = class {}; static APIError = class {}; messages = {}; }
  let handler: any;
  loadModule('supabase/functions/rehearse/index.ts', {
    'npm:@anthropic-ai/sdk': { default: Anthropic, __esModule: true },
    'npm:@supabase/supabase-js@2': { createClient: () => db },
    '../_shared/plus.ts': { plusRequired: () => null },
  }, { Deno: { env: { get: (k: string) => (k === 'ELEVENLABS_VOICES' ? undefined : 'x') }, serve: (h: any) => { handler = h; } }, fetch: fetchImpl });
  const speak = async () => {
    const e = console.error; console.error = () => {};
    try {
      const r: Response = await handler(new Request('https://x', { method: 'POST', headers: { Authorization: 'Bearer t' }, body: JSON.stringify({ action: 'speak', sessionId: 's1' }) }));
      return r.status;
    } finally { console.error = e; }
  };
  return { session, speak };
}

test('rehearse speak: a failed ElevenLabs answer or a failed fetch gives the clip back', async () => {
  let n = 0;
  const h = harness(async () => {
    n++;
    if (n === 1) return new Response('quota', { status: 500 });
    if (n === 2) throw new Error('network');
    return new Response(new Uint8Array([1, 2, 3]), { status: 200 });
  });
  assert.equal(await h.speak(), 502);
  assert.equal(h.session.spoken, 0, 'given back after a non-OK answer');
  assert.equal(await h.speak(), 502);
  assert.equal(h.session.spoken, 0, 'given back after a thrown fetch');
  assert.equal(await h.speak(), 200);
  assert.equal(h.session.spoken, 1, 'a clip that was made counts');
});

test('rehearse speak: a 200 whose audio can\'t be read, or a timed-out call, gives the clip back; the call has a timeout', async () => {
  const signals: unknown[] = [];
  let n = 0;
  const h = harness(async (_url, init) => {
    signals.push(init.signal);
    n++;
    if (n === 1) return { ok: true, status: 200, arrayBuffer: async () => { throw new Error('connection dropped'); }, text: async () => '' } as unknown as Response;
    if (n === 2) throw new DOMException('The operation timed out.', 'TimeoutError');
    return new Response(new Uint8Array([1]), { status: 200 });
  });
  assert.equal(await h.speak(), 502);
  assert.equal(h.session.spoken, 0, 'given back after a failed body read');
  assert.equal(await h.speak(), 502);
  assert.equal(h.session.spoken, 0, 'given back after a timeout');
  assert.equal(await h.speak(), 200);
  assert.equal(h.session.spoken, 1);
  assert.ok(signals.every((x) => x instanceof AbortSignal), 'every call carries an abort signal');
});
