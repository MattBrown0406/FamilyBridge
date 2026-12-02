import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadModule } from './helpers/module';

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return { data, getItem: async (k: string) => data.get(k) ?? null, setItem: async (k: string, v: string) => void data.set(k, v), removeItem: async (k: string) => void data.delete(k) };
}
const settle = () => new Promise((r) => setTimeout(r, 5));

function harness(opts: { env?: Record<string, string | undefined>; switchOn?: boolean; os?: string; version?: unknown; storage?: ReturnType<typeof memoryStorage> } = {}) {
  const saved = { ...process.env };
  Object.assign(process.env, { EXPO_PUBLIC_SUPABASE_URL: 'https://db.example', EXPO_PUBLIC_SUPABASE_ANON_KEY: 'anon-key', EXPO_PUBLIC_DEMO_SITE: '', EXPO_PUBLIC_DEMO_ONLY: '' }, opts.env ?? {});
  const storage = opts.storage ?? memoryStorage();
  let n = 0;
  const mod = loadModule('src/lib/usage.ts', {
    '@react-native-async-storage/async-storage': { __esModule: true, default: storage },
    'expo-constants': { __esModule: true, default: { expoConfig: { version: 'version' in opts ? opts.version : '7.0.0' } } },
    'expo-crypto': { randomUUID: () => `00000000-0000-4000-8000-00000000000${++n}` },
    'react-native': { Platform: { OS: opts.os ?? 'ios' } },
    '@/lib/dayKeys': loadModule('src/lib/dayKeys.ts', {}),
    '@/lib/featureSwitches': { featureOn: () => opts.switchOn ?? true },
  });
  process.env = saved;
  // A signed-in account outside the demos (SwitchesAndUsage turns this on).
  mod.setUsageActive(true);
  const sent: { url: string; init: any; body: any }[] = [];
  const fetcher = async (url: string, init: any) => {
    sent.push({ url, init, body: JSON.parse(init.body) });
    return { ok: true } as Response;
  };
  return { mod, storage, sent, fetcher };
}

test('usage: an event is only its name, the app version, the platform, the day and a random install id', async () => {
  const { mod, sent, fetcher, storage } = harness();
  mod.startUsage();
  mod.track('first_check_in');
  await settle();
  assert.equal(await mod.flushUsage(fetcher), 3);
  assert.equal(sent.length, 1);
  const { url, init, body } = sent[0];
  assert.equal(url, 'https://db.example/rest/v1/rpc/track_usage');
  // The anonymous key, never a person's session.
  assert.equal(init.headers.Authorization, 'Bearer anon-key');
  assert.deepEqual(Object.keys(body).sort(), ['p_events', 'p_install', 'p_platform', 'p_version']);
  assert.equal(body.p_version, '7.0.0');
  assert.equal(body.p_platform, 'ios');
  assert.match(body.p_install, /^[0-9a-f-]{36}$/);
  assert.deepEqual(body.p_events.map((e: any) => e.name), ['first_open', 'app_open', 'first_check_in']);
  for (const e of body.p_events) assert.deepEqual(Object.keys(e).sort(), ['day', 'name']);
  assert.equal(storage.data.get(mod.INSTALL_KEY), body.p_install);
});

test('usage: a funnel step goes once ever, a daily event once a day, names off the list never', async () => {
  const { mod, sent, fetcher } = harness();
  mod.track('first_open');
  mod.track('first_open');
  mod.track('app_open');
  mod.track('made_up' as any);
  await settle();
  await mod.flushUsage(fetcher);
  mod.track('first_open');
  mod.track('app_open');
  await settle();
  assert.equal(await mod.flushUsage(fetcher), 0, 'nothing new to send');
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].body.p_events.map((e: any) => e.name), ['first_open', 'app_open']);
});

test('usage: off in the website demo, the in-app demo, when switched off, and when the person turns it off', async () => {
  const site = harness({ env: { EXPO_PUBLIC_DEMO_SITE: '1' } });
  site.mod.track('first_open');
  await settle();
  assert.equal(await site.mod.flushUsage(site.fetcher), 0);

  const demo = harness();
  demo.mod.setUsageActive(false);
  demo.mod.track('first_open');
  await settle();
  assert.equal(await demo.mod.flushUsage(demo.fetcher), 0);

  const switched = harness({ switchOn: false });
  switched.mod.track('first_open');
  await settle();
  assert.equal(await switched.mod.flushUsage(switched.fetcher), 0);

  const person = harness();
  person.mod.track('first_open');
  await settle();
  await person.mod.setUsageOff(true);
  assert.equal(await person.mod.flushUsage(person.fetcher), 0, 'turning off drops what was waiting');
  person.mod.track('app_open');
  await settle();
  assert.equal(await person.mod.flushUsage(person.fetcher), 0);
  assert.equal(person.storage.data.get(person.mod.INSTALL_KEY), undefined, 'no install id kept while off');
  assert.equal(await person.mod.usageOff(), true);
  await person.mod.setUsageOff(false);
  person.mod.track('app_open');
  await settle();
  assert.equal(await person.mod.flushUsage(person.fetcher), 1);
  for (const h of [site, demo, switched]) assert.equal(h.sent.length, 0);
});

test('usage: a signed-out visitor is never counted, and signing out drops what was waiting', async () => {
  const { mod, sent, fetcher } = harness();
  mod.track('first_open');
  await settle();
  mod.setUsageActive(false);
  mod.track('app_open');
  await settle();
  assert.equal(await mod.flushUsage(fetcher), 0);
  assert.equal(sent.length, 0);
  mod.setUsageActive(true);
  mod.track('app_open');
  await settle();
  assert.equal(await mod.flushUsage(fetcher), 1);
});

test('usage: a server without track_usage (404) stops sending for the session; a network failure does not', async () => {
  const { mod } = harness();
  let calls = 0;
  const notFound = async () => {
    calls++;
    return { ok: false, status: 404 } as Response;
  };
  mod.track('first_open');
  await settle();
  assert.equal(await mod.flushUsage(notFound), 0);
  mod.track('app_open');
  await settle();
  assert.equal(await mod.flushUsage(notFound), 0);
  assert.equal(calls, 1, 'no second request this session');

  const other = harness();
  let tries = 0;
  const offline = async () => {
    tries++;
    throw new Error('Network request failed');
  };
  other.mod.track('first_open');
  await settle();
  await other.mod.flushUsage(offline);
  other.mod.track('app_open');
  await settle();
  await other.mod.flushUsage(offline);
  assert.equal(tries, 2, 'a dropped connection keeps trying on later batches');
});

test('usage: never throws or blocks, and a failed send is dropped (counts, not records)', async () => {
  const { mod } = harness();
  mod.track('first_open');
  await settle();
  assert.equal(await mod.flushUsage(async () => { throw new Error('Network request failed'); }), 0);
  assert.equal(await mod.flushUsage(async () => ({ ok: false }) as Response), 0);
  // A version with anything but digits and dots isn't sent.
  const odd = harness({ version: '7.0.0 (42)' });
  odd.mod.track('first_open');
  await settle();
  assert.equal(await odd.mod.flushUsage(odd.fetcher), 0);
  assert.equal(odd.mod.cleanVersion('7.0'), '7.0');
  assert.equal(odd.mod.cleanVersion(7), null);
});

test('usage: the first steps a change on this phone shows are this person\'s own', () => {
  const { mod } = harness();
  const base = { familyId: 'f', currentMemberId: 'me', checkIns: [], coach: [], boundaries: [], goals: [], trustSteps: [], scripts: [], pacts: [] };
  assert.deepEqual(mod.eventsFromChange(base, { ...base, checkIns: [{ id: 'c1', memberId: 'me' }], coach: [{ id: 'q', from: 'me' }], boundaries: [{ id: 'b', ownerId: 'me' }] }), ['first_check_in', 'first_coach_question', 'first_plan_item']);
  // Someone else's, the coach's answer, or another family loading: nothing.
  assert.deepEqual(mod.eventsFromChange(base, { ...base, checkIns: [{ id: 'c1', memberId: 'mom' }], coach: [{ id: 'a', from: 'coach' }], goals: [{ id: 'g', ownerId: 'family' }] }), []);
  assert.deepEqual(mod.eventsFromChange({ ...base, familyId: 'g' }, { ...base, checkIns: [{ id: 'c1', memberId: 'me' }] }), []);
  assert.deepEqual(mod.eventsFromChange(null, { ...base, checkIns: [{ id: 'c1', memberId: 'me' }] }), []);
  assert.deepEqual(mod.eventsFromChange(base, { ...base, trustSteps: [{ id: 't', createdBy: 'me' }] }), ['first_plan_item']);
});

test('usage: the app\'s list matches the database\'s allow-list', async () => {
  const { readFileSync } = await import('node:fs');
  const { mod } = harness();
  const sql = readFileSync('supabase/migrations/20261201000100_usage_events.sql', 'utf8');
  const listed = [...sql.matchAll(/^\s+\('([a-z_]+)', (\d+|null), (true|false)\)/gm)].map((m) => ({ name: m[1], once: m[3] === 'true' }));
  assert.deepEqual(listed.map((x) => x.name), [...mod.USAGE_EVENTS]);
  for (const x of listed) assert.equal(mod.ONCE.has(x.name), x.once, x.name);
  // The rows hold no person, family, content or time.
  const table = /create table if not exists public\.usage_events \(([\s\S]*?)\n\);/.exec(sql)![1];
  assert.doesNotMatch(table, /user_id|family_id|member_id|text_body|note|created_at|timestamptz/);
});
