// Live Coaching cues in the ear (November 20): the iPhone's voice, only into headphones or earbuds; a tap otherwise.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadModule } from './helpers/module';

function ear(opts: { os?: string; privateSeq?: boolean[] } = {}) {
  const spoken: any[] = [];
  const taps: string[] = [];
  const seq = [...(opts.privateSeq ?? [])];
  const Speech = {
    VoiceQuality: { Enhanced: 'Enhanced', Default: 'Default' },
    getAvailableVoicesAsync: async () => [
      { identifier: 'en-basic', language: 'en-US', quality: 'Default' },
      { identifier: 'en-gb-enh', language: 'en-GB', quality: 'Enhanced' },
      { identifier: 'en-us-enh', language: 'en-US', quality: 'Enhanced' },
      { identifier: 'es-enh', language: 'es-MX', quality: 'Enhanced' },
    ],
    speak: (text: string, o: any) => spoken.push([text, o.language, o.voice]),
    stop: () => {},
  };
  const Haptics = {
    NotificationFeedbackType: { Error: 'error', Warning: 'warning' }, ImpactFeedbackStyle: { Light: 'light' },
    notificationAsync: async (k: string) => { taps.push(k); }, impactAsync: async (k: string) => { taps.push(k); },
  };
  const lib = loadModule('src/lib/earCue.ts', {
    'expo-haptics': Haptics, 'expo-speech': Speech, 'react-native': { Platform: { OS: opts.os ?? 'ios' } },
    '../../modules/audio-route': { isPrivateListening: () => (seq.length > 1 ? seq.shift() : seq[0]) ?? false },
  });
  return { lib, spoken, taps };
}

test("what's whispered: the coach's earbud words, else the cue's first sentence, never more than 8 words", () => {
  const { lib } = ear();
  assert.equal(lib.earWords({ cue: 'Slow down. Reflect what you hear.', ear: 'Slow down. Listen.' }), 'Slow down. Listen.');
  assert.equal(lib.earWords({ cue: "Stay calm. Say: “I won't give cash.”" }), 'Stay calm.');
  assert.equal(lib.earWords({ cue: 'one two three four five six seven eight nine ten' }), 'one two three four five six seven eight');
});

test('setting off: the cue only shows (a crisis still taps); on the web nothing is spoken or tapped', async () => {
  let e = ear({ privateSeq: [true] });
  assert.deepEqual(await e.lib.deliverCue({ state: 'tense', cue: 'Breathe.' }, { speak: false, language: 'en' }), { how: 'shown' });
  assert.deepEqual([e.spoken, e.taps], [[], []]);
  await e.lib.deliverCue({ state: 'crisis', cue: 'Call 911 now.' }, { speak: false, language: 'en' });
  assert.deepEqual(e.taps, ['error']);
  e = ear({ os: 'web', privateSeq: [true] });
  assert.deepEqual(await e.lib.deliverCue({ state: 'crisis', cue: 'Call 911 now.' }, { speak: true, language: 'en' }), { how: 'shown' });
  assert.deepEqual([e.spoken, e.taps], [[], []]);
});

test('no earbuds: a tap, never the speaker; earbuds taken out while the voice loads: a tap too', async () => {
  let e = ear({ privateSeq: [false] });
  assert.deepEqual(await e.lib.deliverCue({ state: 'escalating', cue: 'Lower your voice.' }, { speak: true, language: 'en' }), { how: 'tapped' });
  assert.deepEqual([e.spoken, e.taps], [[], ['warning']]);
  e = ear({ privateSeq: [true, false] });
  assert.deepEqual(await e.lib.deliverCue({ state: 'calm', cue: 'Nice. Keep listening.' }, { speak: true, language: 'en' }), { how: 'tapped' });
  assert.deepEqual([e.spoken, e.taps], [[], ['light']]);
});

test('earbuds in: the few words in the best US voice (Spanish: the Spanish one); a help line is said whole', async () => {
  let e = ear({ privateSeq: [true] });
  const d = await e.lib.deliverCue({ state: 'calm', cue: 'Good. Keep listening, ask what would help.', ear: 'Good. Keep listening.' }, { speak: true, language: 'en' });
  assert.deepEqual(d, { how: 'spoke', spoken: 'Good. Keep listening.' });
  assert.deepEqual(e.spoken, [['Good. Keep listening.', 'en-US', 'en-us-enh']]);
  assert.deepEqual(e.taps, []);
  e = ear({ privateSeq: [true] });
  await e.lib.deliverCue({ state: 'crisis', cue: 'Llama al 911 ahora.' }, { speak: true, language: 'es' });
  assert.deepEqual(e.spoken, [['Llama al 911 ahora.', 'es-US', 'es-enh']]);
  assert.deepEqual(e.taps, ['error']); // urgent: spoken and felt
  e = ear({ privateSeq: [true] });
  await e.lib.deliverCue({ state: 'tense', cue: '“I hear you. I’m not giving cash.” Then stop talking.' }, { speak: true, language: 'en', whole: true });
  assert.equal(e.spoken[0][0], 'I hear you. I’m not giving cash. Then stop talking.');
});

test("the microphone hearing a spoken cue: those words are dropped from the transcript, the rest kept", () => {
  const { lib } = ear();
  assert.equal(lib.withoutSpoken('I need the money now slow down, listen and you never help', 'Slow down. Listen.'), 'I need the money now and you never help');
  assert.equal(lib.withoutSpoken('slow is fine', 'Slow down. Listen.'), 'slow is fine');
  assert.equal(lib.withoutSpoken('anything', null), 'anything');
});

test("live-coach: a cue's EAR line becomes `ear` and isn't shown; help and debrief never carry one", async () => {
  let handler: (r: Request) => Promise<Response> = async () => new Response('none');
  const env: Record<string, string> = { SUPABASE_URL: 'https://x', SUPABASE_ANON_KEY: 'a', ANTHROPIC_API_KEY: 'k' };
  const from = () => { const q: any = { then: (r: any) => r({ data: [], error: null }) }; for (const m of ['select', 'eq', 'in', 'neq', 'or', 'is', 'gte', 'lte', 'gt', 'order', 'limit']) q[m] = () => q; return q; };
  const sb = { auth: { getUser: async () => ({ data: { user: { id: 'u1', user_metadata: { ai_consent_at: 'x' } } } }) }, rpc: async () => ({ data: true, error: null }), from };
  let answer = '';
  class Anthropic { static RateLimitError = class extends Error {}; static APIError = class {}; messages = { create: async () => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: answer }] }) }; }
  const plus = { freeLimitReached: () => new Response('x'), plusRequired: () => new Response('x'), refundFreeAi: async () => {}, useFreeAi: async () => ({ status: 'plus' }) };
  loadModule('supabase/functions/live-coach/index.ts', { 'npm:@anthropic-ai/sdk@0.137.0': { default: Anthropic, __esModule: true }, 'npm:@supabase/supabase-js@2': { createClient: () => sb }, '../_shared/plus.ts': plus }, { Deno: { env: { get: (k: string) => env[k] }, serve: (h: any) => { handler = h; } } });
  const call = async (kind: string) => (await handler(new Request('https://x', { method: 'POST', headers: { Authorization: 'Bearer t' }, body: JSON.stringify({ kind, transcript: 'words' }) }))).json();
  answer = 'STATE: tense\nSlow down. Reflect what you hear: "You are stressed."\nEAR: Slow down. Reflect back.';
  assert.deepEqual(await call('cue'), { state: 'tense', cue: 'Slow down. Reflect what you hear: "You are stressed."', ear: 'Slow down. Reflect back.' });
  answer = 'STATE: calm\nNice work.\n**EAR:** "Nice work, keep going."';
  assert.deepEqual(await call('cue'), { state: 'calm', cue: 'Nice work.', ear: 'Nice work, keep going.' });
  answer = 'STATE: calm\nNice work.\nEAR: this one is far too long to whisper into anybody’s ear at all';
  assert.deepEqual(await call('cue'), { state: 'calm', cue: 'Nice work.' });
  answer = 'STATE: tense\n"Say this." Breathe.\nEAR: Say this.';
  assert.deepEqual(await call('help'), { state: 'tense', cue: '"Say this." Breathe.' });
  answer = 'STATE: calm\nNo EAR line here.';
  assert.deepEqual(await call('cue'), { state: 'calm', cue: 'No EAR line here.' });
});
