import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadModule } from './helpers/module';

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return { data, getItem: async (k: string) => data.get(k) ?? null, setItem: async (k: string, v: string) => void data.set(k, v), removeItem: async (k: string) => void data.delete(k) };
}

function harness(opts: { storage?: ReturnType<typeof memoryStorage>; rpc?: () => Promise<{ data: unknown; error: unknown }>; noBackend?: boolean } = {}) {
  const storage = opts.storage ?? memoryStorage();
  const calls: string[] = [];
  const supabase = opts.noBackend ? null : {
    rpc: async (name: string) => {
      calls.push(name);
      return opts.rpc ? opts.rpc() : { data: { family: 'f1', stage: 'recovery', switches: {} }, error: null };
    },
  };
  const mod = loadModule('src/lib/featureSwitches.ts', {
    '@react-native-async-storage/async-storage': { __esModule: true, default: storage },
    react: { useSyncExternalStore: (_s: unknown, get: () => unknown) => get() },
    '@/lib/supabase': { supabase },
  });
  return { mod, storage, calls };
}

test('switches: coded defaults with no network; crisis and help can never be switched off', () => {
  const { mod } = harness();
  const r = mod.resolveSwitches({ talk_tab: false, crisis_help: false, help_tab: false, unknown_key: false, one_next_step: 'no', coach_front_door: 0 });
  assert.equal(r.talk_tab, false);
  assert.equal(r.crisis_help, true);
  assert.equal(r.help_tab, true);
  assert.equal(r.one_next_step, true, 'only true/false count');
  assert.equal(r.coach_front_door, true);
  assert.equal('unknown_key' in r, false);
  assert.deepEqual(mod.resolveSwitches(null), mod.SWITCH_DEFAULTS);
  assert.deepEqual(mod.resolveSwitches(['x']), mod.SWITCH_DEFAULTS);
  for (const k of mod.PROTECTED) assert.equal(mod.SWITCH_DEFAULTS[k], true, `${k} defaults on`);
});

test('switches: read from the server at launch, kept for offline, and the kept copy used for the same family only', async () => {
  const { mod, storage, calls } = harness({ rpc: async () => ({ data: { family: 'f1', switches: { talk_tab: false, help_tab: false } }, error: null }) });
  await mod.loadFeatureSwitches('f1');
  assert.deepEqual(calls, ['my_feature_switches']);
  assert.equal(mod.featureOn('talk_tab'), false);
  assert.equal(mod.featureOn('help_tab'), true);
  assert.equal(mod.useFeature('talk_tab'), false);
  const kept = JSON.parse(storage.data.get(mod.CACHE_KEY)!);
  assert.equal(kept.family, 'f1');

  // Next launch, offline: the kept copy for the same family.
  const offline = harness({ storage, rpc: async () => { throw new Error('Network request failed'); } });
  await offline.mod.loadFeatureSwitches('f1');
  assert.equal(offline.mod.featureOn('talk_tab'), false);
  // Another family on this phone: not that copy, the defaults.
  const other = harness({ storage, rpc: async () => ({ data: null, error: { message: 'offline' } }) });
  await other.mod.loadFeatureSwitches('f2');
  assert.equal(other.mod.featureOn('talk_tab'), true);
});

test('switches: an older server (no my_feature_switches) or a broken copy keeps the defaults; signed out reads nothing', async () => {
  const storage = memoryStorage({ 'familybridge:switches:v1': '{not json' });
  const { mod, calls } = harness({ storage, rpc: async () => ({ data: null, error: { code: 'PGRST202', message: 'not found' } }) });
  await mod.loadFeatureSwitches('f1');
  assert.deepEqual(mod.currentSwitches(), mod.SWITCH_DEFAULTS);
  await mod.loadFeatureSwitches(null);
  assert.equal(calls.length, 1, 'signed out or a demo: no request');
  const none = harness({ noBackend: true });
  await none.mod.loadFeatureSwitches('f1');
  assert.deepEqual(none.mod.currentSwitches(), none.mod.SWITCH_DEFAULTS);
});

test('switches: a slower earlier read never overwrites a later family\'s answer', async () => {
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  let n = 0;
  const { mod } = harness({
    rpc: async () => {
      n++;
      if (n === 1) {
        await gate;
        return { data: { switches: { talk_tab: false } }, error: null };
      }
      return { data: { switches: { talk_tab: true } }, error: null };
    },
  });
  const first = mod.loadFeatureSwitches('f1');
  // The first read is waiting on the server when the family changes.
  while (n < 1) await new Promise((r) => setImmediate(r));
  await mod.loadFeatureSwitches('f2');
  release();
  await first;
  assert.equal(mod.featureOn('talk_tab'), true);
});

test('switches: the migration resolves family over stage over global, and only server/admin write', async () => {
  const { readFileSync } = await import('node:fs');
  const sql = readFileSync('supabase/migrations/20261201000000_feature_switches.sql', 'utf8');
  assert.match(sql, /order by s\.key, case s\.scope when 'family' then 0 when 'stage' then 1 else 2 end/);
  assert.match(sql, /revoke insert, update, delete, truncate on public\.feature_switches from anon, authenticated/);
  assert.match(sql, /if not is_app_admin\(\) then raise exception 'admins only'/);
});
