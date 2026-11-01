import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadModule } from './helpers/module';

// A voice clip is claimed before ElevenLabs is called; when the voice can't be made, the clip is given back, so
// repeated voice failures don't use up the session's clips.
type Row = Record<string, any>;
function harness(fetchImpl: () => Promise<Response>) {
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
