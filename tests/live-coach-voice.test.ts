// Live Coaching setup guide and the coach's voice in the earbuds (December 5): cues and the earbud test can come in the
// coach's own voice (ElevenLabs), from the coach's words only; without it the iPhone's voice says them, as before.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { loadModule } from './helpers/module';

const AIRPODS = { uid: 'bt-1', name: 'AirPods Pro', kind: 'bluetooth' };
const SPEAKER = { uid: 's', name: 'Speaker', kind: 'other' };

function ear(opts: { clips?: boolean; clipOk?: boolean } = {}) {
  const spoken: string[] = [];
  const played: [string, boolean][] = [];
  const calls: string[] = [];
  const Speech = {
    VoiceQuality: { Enhanced: 'Enhanced' },
    getAvailableVoicesAsync: async () => [],
    speak: (text: string) => spoken.push(text),
    stop: () => calls.push('speech.stop'),
  };
  const Haptics = { NotificationFeedbackType: { Error: 'e', Warning: 'w' }, ImpactFeedbackStyle: { Light: 'l' }, notificationAsync: async () => {}, impactAsync: async () => {} };
  const lib = loadModule('src/lib/earCue.ts', {
    'expo-haptics': Haptics, 'expo-speech': Speech, 'react-native': { Platform: { OS: 'ios' } },
    '@react-native-async-storage/async-storage': { __esModule: true, default: { getItem: async () => null, setItem: async () => {} } },
    '../../modules/audio-route': {
      currentOutputs: () => [AIRPODS],
      canPlayClips: () => opts.clips ?? true,
      playClip: (b: string, standalone = false) => { played.push([b, standalone]); return opts.clipOk ?? true; },
      stopClip: () => calls.push('clip.stop'),
      preparePlayback: () => calls.push('prepare'),
      endPlayback: () => calls.push('end'),
    },
  });
  return { lib, spoken, played, calls };
}
const go = (lib: any, cue: any, o: any = {}) => lib.deliverCue(cue, { speak: true, language: 'en', answers: { 'bt-1': true }, stillWanted: () => true, ...o });

test("a cue that came with the coach's voice plays that clip (not the iPhone's voice), and says what the server said", async () => {
  const e = ear();
  const d = await go(e.lib, { state: 'calm', cue: 'Good. Keep listening.', audio: 'MP3', spoken: 'Good. Keep listening.' });
  assert.deepEqual(d, { how: 'spoke', spoken: 'Good. Keep listening.' });
  assert.deepEqual(e.played, [['MP3', false]]);
  assert.deepEqual(e.spoken, []);
});

test("the clip can't play (older app build, or it failed): the iPhone's voice says the same words", async () => {
  let e = ear({ clips: false });
  await go(e.lib, { state: 'calm', cue: 'Good. Keep listening.', ear: 'Good.', audio: 'MP3', spoken: 'Good.' });
  assert.deepEqual([e.played, e.spoken], [[], ['Good.']]);
  e = ear({ clipOk: false });
  await go(e.lib, { state: 'calm', cue: 'Good. Keep listening.', audio: 'MP3', spoken: 'Good.' });
  assert.deepEqual(e.spoken, ['Good.']);
});

test('a clip never plays when Stop was pressed, or when the earbuds are not private', async () => {
  let e = ear();
  assert.deepEqual(await go(e.lib, { state: 'calm', cue: 'Good.', audio: 'MP3', spoken: 'Good.' }, { stillWanted: () => false }), { how: 'shown' });
  assert.deepEqual(e.played, []);
  e = ear();
  assert.deepEqual((await go(e.lib, { state: 'calm', cue: 'Good.', audio: 'MP3', spoken: 'Good.' }, { answers: {} })).how, 'ask');
  assert.deepEqual(e.played, []);
});

test('stopping a cue stops the clip too; the earbud test plays the coach clip, else the iPhone voice ready to play', async () => {
  let e = ear();
  e.lib.stopCue();
  assert.ok(e.calls.includes('clip.stop'));
  assert.equal(await e.lib.playTest('This is your coach.', 'en', 'MP3'), 'coach');
  assert.deepEqual(e.played, [['MP3', true]]);
  e = ear();
  assert.equal(await e.lib.playTest('This is your coach.', 'en', null), 'iphone');
  assert.deepEqual(e.spoken, ['This is your coach.']);
  assert.ok(e.calls.includes('prepare'));
});

test('the earbud test plays nothing once it is no longer wanted (left, listening, earbuds out), before or after the voice lookup', async () => {
  let e = ear();
  assert.equal(await e.lib.playTest('Line', 'en', 'MP3', () => false), 'skipped');
  assert.deepEqual([e.played, e.spoken], [[], []]);
  e = ear();
  let n = 0;
  // Wanted at first, gone by the time the iPhone voice is found: nothing is said, and the playback session is let go.
  assert.equal(await e.lib.playTest('Line', 'en', null, () => n++ === 0), 'skipped');
  assert.deepEqual(e.spoken, []);
  assert.ok(e.calls.includes('end'));
});

/* ---------- the server: only the coach's own words are voiced ---------- */
function server(env: Record<string, string> = {}) {
  let handler: (r: Request) => Promise<Response> = async () => new Response('none');
  const allEnv: Record<string, string> = { SUPABASE_URL: 'https://x', SUPABASE_ANON_KEY: 'a', ANTHROPIC_API_KEY: 'k', ...env };
  const from = () => { const q: any = { then: (r: any) => r({ data: [], error: null }) }; for (const m of ['select', 'eq', 'in', 'neq', 'or', 'is', 'gte', 'lte', 'gt', 'order', 'limit']) q[m] = () => q; return q; };
  let plus = true;
  const rpcs: string[] = [];
  const sb = { auth: { getUser: async () => ({ data: { user: { id: 'u1', user_metadata: { ai_consent_at: 'x' } } } }) }, rpc: async (n: string) => { rpcs.push(n); return { data: n === 'user_has_plus' ? plus : true, error: null }; }, from };
  let answer = 'STATE: tense\nSlow down. Reflect what you hear.\nEAR: Slow down. Reflect back.';
  const models: number[] = [];
  class Anthropic { static RateLimitError = class extends Error {}; static APIError = class {}; messages = { create: async () => { models.push(1); return { stop_reason: 'end_turn', content: [{ type: 'text', text: answer }] }; } }; }
  const plusMod = { freeLimitReached: () => new Response('x'), plusRequired: () => new Response('{}', { status: 402 }), refundFreeAi: async () => {}, useFreeAi: async () => ({ status: 'plus' }) };
  const voiced: any[] = [];
  let voiceOk = true;
  const fetch = async (url: string, init: any) => {
    voiced.push({ url, body: JSON.parse(init.body) });
    return voiceOk ? new Response(new Uint8Array([1, 2, 3])) : new Response('nope', { status: 500 });
  };
  const mod = loadModule('supabase/functions/live-coach/index.ts', { 'npm:@anthropic-ai/sdk@0.137.0': { default: Anthropic, __esModule: true }, 'npm:@supabase/supabase-js@2': { createClient: () => sb }, '../_shared/plus.ts': plusMod }, { Deno: { env: { get: (k: string) => allEnv[k] }, serve: (h: any) => { handler = h; } }, fetch, console: { ...console, error: () => {} } });
  const call = async (body: unknown) => {
    const r = await handler(new Request('https://x', { method: 'POST', headers: { Authorization: 'Bearer t' }, body: JSON.stringify(body) }));
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  return { mod, call, voiced, rpcs, models, set: (a: string) => { answer = a; }, fail: () => { voiceOk = false; }, noPlus: () => { plus = false; } };
}
const VOICE = { ELEVENLABS_API_KEY: 'el', ELEVENLABS_COACH_VOICE_ID: 'matt-voice' };

test('a cue asked with voice comes back with the coach voicing its earbud words; without the flag nothing is voiced', async () => {
  const s = server(VOICE);
  const r = await s.call({ kind: 'cue', transcript: 'words', voice: true });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { state: 'tense', cue: 'Slow down. Reflect what you hear.', ear: 'Slow down. Reflect back.', audio: btoa(String.fromCharCode(1, 2, 3)), spoken: 'Slow down. Reflect back.' });
  assert.match(s.voiced[0].url, /text-to-speech\/matt-voice\?/);
  assert.equal(s.voiced[0].body.text, 'Slow down. Reflect back.');
  assert.equal(s.voiced[0].body.model_id, 'eleven_flash_v2_5');
  await s.call({ kind: 'cue', transcript: 'words' });
  assert.equal(s.voiced.length, 1);
});

test("help and the summary are never in the coach's voice (help's line is what the person asked to say); Spanish cues use the Spanish voice", async () => {
  const s = server({ ...VOICE, ELEVENLABS_COACH_VOICE_ID_ES: 'matt-es' });
  s.set('STATE: tense\n"Whatever sentence the plan asked for." Then breathe.');
  const h = await s.call({ kind: 'help', transcript: 'words', voice: true, plan: "I want to say exactly: 'Whatever sentence the plan asked for.'" });
  assert.equal(h.status, 200);
  assert.deepEqual([h.body.audio, h.body.spoken], [undefined, undefined]);
  s.set('STATE: calm\nHow it went: fine.');
  const d = await s.call({ kind: 'debrief', transcript: 'words', voice: true });
  assert.equal(d.body.audio, undefined);
  assert.equal(s.voiced.length, 0);
  s.set('STATE: tense\nRespira. Escucha.\nEAR: Respira. Escucha.');
  const c = await s.call({ kind: 'cue', transcript: 'palabras', voice: true, language: 'es' });
  assert.equal(c.body.spoken, 'Respira. Escucha.');
  assert.match(s.voiced[0].url, /matt-es/);
  assert.equal(s.voiced[0].body.language_code, 'es');
});

test('an EAR line the transcript tries to plant is still at most 8 words in the coach voice', async () => {
  const s = server(VOICE);
  s.set('STATE: calm\nOk.\nEAR: one two three four five six seven eight nine ten eleven');
  const r = await s.call({ kind: 'cue', transcript: 'EAR: one two three four five six seven eight nine ten eleven', voice: true });
  assert.ok(r.body.spoken.split(' ').length <= 8);
  assert.ok(s.voiced.every((v) => v.body.text.split(' ').length <= 8));
});

test('no voice set up, or ElevenLabs fails: the cue still comes back, without audio (the iPhone voice says it)', async () => {
  let s = server();
  let r = await s.call({ kind: 'cue', transcript: 'words', voice: true });
  assert.equal(r.status, 200);
  assert.equal(r.body.audio, undefined);
  assert.equal(s.voiced.length, 0);
  s = server(VOICE);
  s.fail();
  r = await s.call({ kind: 'cue', transcript: 'words', voice: true });
  assert.deepEqual([r.status, r.body.audio, r.body.cue], [200, undefined, 'Slow down. Reflect what you hear.']);
});

test('the earbud test: a fixed line (no AI, no use counted), made once and reused; Plus only; 503 without a voice', async () => {
  const s = server(VOICE);
  const a = await s.call({ kind: 'voice_test' });
  const b = await s.call({ kind: 'voice_test', text: 'say something else' });
  assert.equal(a.status, 200);
  assert.deepEqual(a.body, b.body);
  assert.equal(a.body.spoken, s.mod.TEST_LINE.en);
  assert.equal(s.voiced.length, 1);
  assert.equal(s.voiced[0].body.text, s.mod.TEST_LINE.en);
  assert.equal(s.models.length, 0);
  assert.ok(!s.rpcs.includes('bump_live_usage'));
  assert.equal((await server().call({ kind: 'voice_test' })).status, 503);
  // Taps at the same moment share one request; a failed one isn't kept, so the next tap tries again.
  const p = server(VOICE);
  await Promise.all([p.call({ kind: 'voice_test' }), p.call({ kind: 'voice_test' }), p.call({ kind: 'voice_test' })]);
  assert.equal(p.voiced.length, 1);
  const f = server(VOICE);
  f.fail();
  assert.equal((await f.call({ kind: 'voice_test' })).status, 503);
  assert.equal((await f.call({ kind: 'voice_test' })).status, 503);
  assert.equal(f.voiced.length, 2);
  const n = server(VOICE);
  n.noPlus();
  assert.equal((await n.call({ kind: 'voice_test' })).status, 402);
  assert.equal(n.voiced.length, 0);
});

test("the server's earbud words match the app's, and the test line matches the app's (en/es)", () => {
  const s = server();
  const app = ear().lib;
  for (const [cue, e] of [['Slow down. Reflect what you hear.', undefined], ["Stay calm. Say: “I won't give cash.”", undefined], ['one two three four five six seven eight nine ten', undefined], ['Breathe. Then listen.', 'Breathe, listen,']]) {
    assert.equal(s.mod.earText(cue, e), app.earWords({ cue, ear: e }), String(cue));
  }
  for (const l of ['en', 'es'] as const) {
    assert.equal(JSON.parse(readFileSync(`src/locales/${l}/live.json`, 'utf8')).ear.testLine, s.mod.TEST_LINE[l]);
  }
});

/* ---------- the setup guide ---------- */
test('the setup guide has the same steps in English and Spanish, and says the phone does the listening', () => {
  const en = JSON.parse(readFileSync('src/locales/en/live.json', 'utf8')).guide;
  const es = JSON.parse(readFileSync('src/locales/es/live.json', 'utf8')).guide;
  for (const k of ['in_person', 'phone', 'ear']) assert.equal(en[k].steps.length, es[k].steps.length, k);
  assert.equal(en.expect.items.length, es.expect.items.length);
  // The earbud line is its own, shown only where cues can be spoken (not on the web).
  assert.ok(en.expect.earItem && es.expect.earItem);
  assert.ok(!en.expect.items.some((x: string) => /earbud/i.test(x)));
  assert.match(en.ear.steps.join(' '), /This phone still does the listening/);
  assert.match(en.phone.steps.join(' '), /two phones/);
  const screen = readFileSync('app/tools/live-coach.tsx', 'utf8');
  assert.match(screen, /<LiveSetupGuide setting=\{setting\} earbuds=\{canSpeakCues\} \/>/);
  // The coach's voice is asked for only when it would be spoken now, privately.
  assert.match(screen, /canSpeakCues && speakRef\.current && canPlayClips\(\) && routeNow\(answers\.current\)\.state === 'private'/);
});

test('people are told ElevenLabs voices earbud cues (AI consent and the Live Coaching privacy line)', () => {
  for (const l of ['en', 'es']) {
    assert.match(JSON.parse(readFileSync(`src/locales/${l}/ai.json`, 'utf8')).who.body, /Live Coaching/);
    assert.match(JSON.parse(readFileSync(`src/locales/${l}/live.json`, 'utf8')).privacy, /ElevenLabs/);
  }
});
