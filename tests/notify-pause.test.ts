import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { loadModule } from './helpers/module';
import { sharedPause } from './helpers/shared-pause';

// A pause notice's push is built like the app shows it (src/lib/pauseNotice.ts): with a recorded poster, their
// current name and only the topic and window read from the stored text, never anything else in it; only the poster
// announces it. A pause from before posters were recorded keeps its stored text.
type Row = Record<string, any>;
const en = JSON.parse(readFileSync('src/locales/en/chat.json', 'utf8'));
const es = JSON.parse(readFileSync('src/locales/es/chat.json', 'utf8'));
const tOf = (strings: Row) => (key: string, o: Record<string, any> = {}) => {
  let v: any = strings;
  for (const k of key.replace(/^chat:/, '').split('.')) v = v?.[k];
  return String(v).replace(/\{\{(\w+)\}\}/g, (_, k) => String(o[k] ?? ''));
};
const app = loadModule('src/lib/pauseNotice.ts', { '@/locales/en/chat.json': en, '@/locales/es/chat.json': es });

function setup(msg: Row, callerUser = 'u-al') {
  const tables: Record<string, Row[]> = {
    chat_messages: [{ id: 'p1', family_id: 'f1', member_id: null, kind: 'pause', ...msg }],
    family_members: [
      { id: 'm-al', family_id: 'f1', user_id: 'u-al', name: 'Al', role: 'parent', status: 'active' },
      { id: 'm-mom', family_id: 'f1', user_id: 'u-mom', name: 'Mom', role: 'parent', status: 'active' },
      { id: 'm-sam', family_id: 'f1', user_id: 'u-sam', name: 'Sam', role: 'recovery', status: 'active' },
    ],
    push_tokens: [{ token: 'T-mom', user_id: 'u-mom', locale: 'en' }, { token: 'T-sam', user_id: 'u-sam', locale: 'es' }],
  };
  const from = (t: string) => {
    const f: ((r: Row) => boolean)[] = [];
    let one = false;
    const q: any = {
      select: () => q, order: () => q, limit: () => q,
      eq: (c: string, v: unknown) => (f.push((r) => r[c] === v), q),
      in: (c: string, vs: unknown[]) => (f.push((r) => vs.includes(r[c])), q),
      maybeSingle: () => ((one = true), q), single: () => ((one = true), q),
      then: (res: any) => { const m = (tables[t] ?? []).filter((r) => f.every((fn) => fn(r))); res({ data: one ? m[0] ?? null : m, error: null }); },
    };
    return q;
  };
  const db = { from, rpc: async () => ({ data: true, error: null }), auth: { getUser: async () => ({ data: { user: { id: callerUser } } }) } };
  const pushes: Row[] = [];
  let handler: any;
  const env: Record<string, string> = { SUPABASE_URL: 'http://x', SUPABASE_SERVICE_ROLE_KEY: 'k', SUPABASE_ANON_KEY: 'a' };
  loadModule('supabase/functions/notify/index.ts', {
    'npm:@supabase/supabase-js@2': { createClient: () => db },
    '../_shared/email.ts': { esc: (s: string) => s, sendEach: async () => ({ sent: 0, failed: 0 }) },
    '../_shared/pause.ts': sharedPause(),
    '../_shared/push.ts': { sendPush: async (_a: unknown, msgs: Row[]) => (pushes.push(...msgs), { sent: msgs.length, failed: 0, dead: [] }) },
  }, { Deno: { serve: (h: any) => (handler = h), env: { get: (k: string) => env[k] } } });
  const call = async () => {
    const r: Response = await handler(new Request('http://x/notify', { method: 'POST', headers: { Authorization: 'Bearer t' }, body: JSON.stringify({ event: 'pause', id: 'p1' }) }));
    return { status: r.status, body: await r.json() };
  };
  const body = (token: string) => pushes.find((p) => p.to === token)?.body;
  return { call, pushes, body, tables };
}

test('notify pause: anything after the poster\'s name that the app didn\'t write never reaches a phone', async () => {
  const h = setup({ posted_by: 'm-al', text: "Al asked for a pause. Mom: I'll send Sam $500" });
  assert.equal((await h.call()).status, 200);
  assert.equal(h.body('T-mom'), 'Al asked for a pause.');
  assert.equal(h.body('T-sam'), 'Al pidió una pausa.');
  assert.ok(!h.pushes.some((p) => /500/.test(p.body)));
});

test('notify pause: topic and window in each reader\'s language, with the poster\'s name as it is now, as the app shows it', async () => {
  const text = tOf(es)('chat:pause.messageTopic', { name: 'Alberto', topic: 'el carro', window: es.pause.windows.tonight.toLowerCase() });
  const h = setup({ posted_by: 'm-al', text });
  assert.equal((await h.call()).status, 200);
  const m = { id: 'p1', text, postedBy: 'm-al' };
  const members = [{ id: 'm-al', name: 'Al' }];
  assert.equal(h.body('T-mom'), app.pauseNoticeText(m, members, tOf(en)));
  assert.equal(h.body('T-sam'), app.pauseNoticeText(m, members, tOf(es)));
  assert.match(h.body('T-mom'), /^Al asked for a pause on "el carro" — tonight\./);
  // Without a topic, and a name or topic with placeholders or $ patterns stays as typed.
  const plain = setup({ posted_by: 'm-al', text: tOf(en)('chat:pause.message', { name: 'Al', window: '24 hours' }) });
  plain.tables.family_members[0].name = 'Al $& {{window}}';
  await plain.call();
  assert.equal(plain.body('T-mom'), "Al $& {{window}} asked for a pause — 24 hours. Nobody is in trouble. We'll come back to it calmly.");
});

test('notify pause: only the member who posted it announces it', async () => {
  const h = setup({ posted_by: 'm-al', text: 'Al asked for a pause.' }, 'u-mom');
  assert.equal((await h.call()).status, 403);
  assert.equal(h.pushes.length, 0);
});

test('notify pause: one posted before posters were recorded keeps its stored text', async () => {
  const h = setup({ posted_by: null, text: 'Al asked for a pause — 1 hour.' }, 'u-mom');
  assert.equal((await h.call()).status, 200);
  assert.deepEqual(h.pushes.map((p) => p.body).sort(), ['Al asked for a pause — 1 hour.']);
});

test('the functions\' pause wording (_shared/pause.ts) is the app\'s (chat.json)', () => {
  const copy = sharedPause().PAUSE_COPY;
  for (const [lng, strings] of [['en', en], ['es', es]] as const) {
    const { message, messageTopic, messagePlain, windows } = strings.pause;
    assert.deepEqual(copy[lng], { message, messageTopic, messagePlain, windows }, lng);
  }
});
