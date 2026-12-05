// Live Coaching cues in the ear (November 20): the iPhone's voice, only into headphones or earbuds; a tap otherwise.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadModule } from './helpers/module';

function ear(opts: { os?: string; outputs?: any[][] } = {}) {
  const spoken: any[] = [];
  const taps: string[] = [];
  const seq = [...(opts.outputs ?? [[]])];
  const store: Record<string, string> = {};
  const Speech = {
    VoiceQuality: { Enhanced: 'Enhanced', Default: 'Default' },
    getAvailableVoicesAsync: async () => [
      { identifier: 'com.apple.speech.synthesis.voice.Zarvox', language: 'en-US', quality: 'Default' },
      { identifier: 'com.apple.eloquence.en-US.Eddy', language: 'en-US', quality: 'Default' },
      { identifier: 'com.apple.voice.compact.en-US.Samantha', language: 'en-US', quality: 'Default' },
      { identifier: 'com.apple.voice.enhanced.en-GB.Daniel', language: 'en-GB', quality: 'Enhanced' },
      { identifier: 'com.apple.voice.enhanced.en-US.Ava', language: 'en-US', quality: 'Enhanced' },
      { identifier: 'com.apple.voice.enhanced.es-MX.Paulina', language: 'es-MX', quality: 'Enhanced' },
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
    '@react-native-async-storage/async-storage': { __esModule: true, default: { getItem: async (k: string) => store[k] ?? null, setItem: async (k: string, v: string) => { store[k] = v; } } },
    '../../modules/audio-route': { currentOutputs: () => (seq.length > 1 ? seq.shift() : seq[0]) ?? [], canPlayClips: () => false, playClip: () => false, stopClip: () => {}, preparePlayback: () => {} },
  });
  return { lib, spoken, taps };
}
const AIRPODS = { uid: 'bt-1', name: 'AirPods Pro', kind: 'bluetooth' };
const CAR = { uid: 'bt-car', name: 'Toyota Camry', kind: 'bluetooth' };
const WIRED = { uid: 'w', name: 'Headphones', kind: 'wired' };
const SPEAKER = { uid: 's', name: 'Speaker', kind: 'other' };
const yes = { 'bt-1': true };
const go = (lib: any, cue: any, o: any = {}) => lib.deliverCue(cue, { speak: true, language: 'en', answers: yes, stillWanted: () => true, ...o });

test("what's whispered: the coach's earbud words, else the cue's first sentence, never more than 8 words", () => {
  const { lib } = ear();
  assert.equal(lib.earWords({ cue: 'Slow down. Reflect what you hear.', ear: 'Slow down. Listen.' }), 'Slow down. Listen.');
  assert.equal(lib.earWords({ cue: "Stay calm. Say: “I won't give cash.”" }), 'Stay calm.');
  assert.equal(lib.earWords({ cue: 'one two three four five six seven eight nine ten' }), 'one two three four five six seven eight');
});

test('where sound goes: wired headphones and confirmed earbuds only; Bluetooth not yet confirmed asks; a car, a "no" or the speaker never', () => {
  const { lib } = ear();
  assert.deepEqual(lib.routeNow({}, [WIRED]), { state: 'private' });
  assert.deepEqual(lib.routeNow(yes, [AIRPODS]), { state: 'private' });
  assert.deepEqual(lib.routeNow({}, [CAR]), { state: 'ask', output: CAR });
  assert.deepEqual(lib.routeNow({ 'bt-car': false }, [CAR]), { state: 'not_private' });
  assert.deepEqual(lib.routeNow(yes, [SPEAKER]), { state: 'not_private' });
  assert.deepEqual(lib.routeNow(yes, [AIRPODS, SPEAKER]), { state: 'not_private' });
  assert.deepEqual(lib.routeNow(yes, []), { state: 'not_private' });
});

test('setting off: the cue only shows (a crisis still taps); on the web nothing is spoken or tapped', async () => {
  let e = ear({ outputs: [[WIRED]] });
  assert.deepEqual(await go(e.lib, { state: 'tense', cue: 'Breathe.' }, { speak: false }), { how: 'shown' });
  assert.deepEqual([e.spoken, e.taps], [[], []]);
  await go(e.lib, { state: 'crisis', cue: 'Call 911 now.' }, { speak: false });
  assert.deepEqual(e.taps, ['error']);
  e = ear({ os: 'web', outputs: [[WIRED]] });
  assert.deepEqual(await go(e.lib, { state: 'crisis', cue: 'Call 911 now.' }), { how: 'shown' });
  assert.deepEqual([e.spoken, e.taps], [[], []]);
});

test('no private output: a tap, never the speaker; unconfirmed Bluetooth: a tap and a question; out while the voice loads: a tap', async () => {
  let e = ear({ outputs: [[SPEAKER]] });
  assert.deepEqual(await go(e.lib, { state: 'escalating', cue: 'Lower your voice.' }), { how: 'tapped' });
  assert.deepEqual([e.spoken, e.taps], [[], ['warning']]);
  e = ear({ outputs: [[CAR]] });
  assert.deepEqual(await go(e.lib, { state: 'calm', cue: 'Good.' }), { how: 'ask', output: CAR });
  assert.deepEqual(e.spoken, []);
  e = ear({ outputs: [[AIRPODS], [SPEAKER]] });
  assert.deepEqual(await go(e.lib, { state: 'calm', cue: 'Nice. Keep listening.' }), { how: 'tapped' });
  assert.deepEqual([e.spoken, e.taps], [[], ['light']]);
});

test('Stop pressed while the voice was loading: nothing is spoken', async () => {
  const e = ear({ outputs: [[AIRPODS]] });
  assert.deepEqual(await go(e.lib, { state: 'calm', cue: 'Good.' }, { stillWanted: () => false }), { how: 'shown' });
  assert.deepEqual(e.spoken, []);
});

test('confirmed earbuds: a natural Apple voice (never Zarvox or Eloquence), Spanish in Spanish; a help line is said whole', async () => {
  let e = ear({ outputs: [[AIRPODS]] });
  const d = await go(e.lib, { state: 'calm', cue: 'Good. Keep listening, ask what would help.', ear: 'Good. Keep listening.' });
  assert.deepEqual(d, { how: 'spoke', spoken: 'Good. Keep listening.' });
  assert.deepEqual(e.spoken, [['Good. Keep listening.', 'en-US', 'com.apple.voice.enhanced.en-US.Ava']]);
  e = ear({ outputs: [[WIRED]] });
  await go(e.lib, { state: 'crisis', cue: 'Llama al 911 ahora.' }, { language: 'es' });
  assert.deepEqual(e.spoken, [['Llama al 911 ahora.', 'es-US', 'com.apple.voice.enhanced.es-MX.Paulina']]);
  assert.deepEqual(e.taps, ['error']);
  e = ear({ outputs: [[WIRED]] });
  await go(e.lib, { state: 'tense', cue: '“I hear you. I’m not giving cash.” Then stop talking.' }, { whole: true });
  assert.equal(e.spoken[0][0], 'I hear you. I’m not giving cash. Then stop talking.');
});

test('the earbud answers are kept on the device', async () => {
  const { lib } = ear();
  assert.deepEqual(await lib.readEarbudAnswers(), {});
  const a = await lib.saveEarbudAnswer({}, 'bt-1', true);
  assert.deepEqual(await lib.readEarbudAnswers(), a);
});

test('the microphone hearing spoken cues: the words of each cue are dropped (curly apostrophes too), the rest kept', () => {
  const { lib } = ear();
  assert.equal(lib.withoutSpoken('I need the money now slow down, listen and you never help', ['Slow down. Listen.']), 'I need the money now and you never help');
  assert.equal(lib.withoutSpoken("he said don't argue about it stay calm no cash fine", ['Don’t argue about it.', 'Stay calm. No cash.']), 'he said fine');
  assert.equal(lib.withoutSpoken('slow is fine', ['Slow down. Listen.']), 'slow is fine');
  assert.equal(lib.withoutSpoken('anything', []), 'anything');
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
  answer = 'STATE: calm EAR: Keep going.';
  assert.deepEqual(await call('cue'), { state: 'calm', cue: 'Keep going.', ear: 'Keep going.' });
  answer = 'STATE: tense\nBreathe first.\nEAR: Breathe first.\nThen listen.';
  assert.deepEqual(await call('cue'), { state: 'tense', cue: 'Breathe first.\nThen listen.', ear: 'Breathe first.' });
  answer = 'STATE: calm\nNo EAR line here.';
  assert.deepEqual(await call('cue'), { state: 'calm', cue: 'No EAR line here.' });
});
