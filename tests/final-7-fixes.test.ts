// 7.0 final pre-TestFlight audit:
// 1. The words typed on the first-run screen are the account's own: kept with its uid, read only by it, and removed when
//    the account leaves the phone (sign-out, another account) or is deleted.
// 2. Today's "where are things right now?" card saves the stage as where the family started (stage_is_start), so Our
//    progress and the practice report don't count it as "Treatment started".
// 3. The App Store rating sheet never comes up over crisis help, and its five days count from first use.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadModule } from './helpers/module';

function memory() {
  const disk = new Map<string, string>();
  const mod = {
    __esModule: true,
    default: {
      getItem: async (k: string) => disk.get(k) ?? null, setItem: async (k: string, v: string) => { disk.set(k, v); },
      removeItem: async (k: string) => { disk.delete(k); }, multiRemove: async (ks: string[]) => { ks.forEach((k) => disk.delete(k)); },
    },
  };
  return { disk, mod };
}

/* ---------- 1. First-run words ---------- */

test('first-run words: read back only by the account that typed them, in that family', async () => {
  const st = memory();
  const FR = loadModule('src/lib/firstRun.ts', { '@react-native-async-storage/async-storage': st.mod });
  await FR.saveFirstRun({ familyId: 'fam', uid: 'ana', situation: 'scary', text: 'He hit the wall last night', at: '2026-12-01T10:00:00Z' });
  assert.equal((await FR.readFirstRun('fam', 'ana')).text, 'He hit the wall last night');
  assert.equal(await FR.readFirstRun('fam', 'rose'), null, 'another member of the same family on this iPad');
  assert.equal(await FR.readFirstRun('fam', undefined), null, 'nobody signed in');
  assert.equal(await FR.readFirstRun('other', 'ana'), null);
  await FR.markFirstRunAsked('fam', 'rose');
  assert.equal(JSON.parse(st.disk.get('fb.firstRun')!).asked, undefined, 'another account can\'t touch it');
  await FR.markFirstRunAsked('fam', 'ana');
  assert.equal((await FR.readFirstRun('fam', 'ana')).asked, true);
  // A record from before the uid was kept: nobody's.
  st.disk.set('fb.firstRun', JSON.stringify({ familyId: 'fam', situation: 'scary', text: 'old words', at: '' }));
  assert.equal(await FR.readFirstRun('fam', 'ana'), null);
  assert.equal(FR.FIRST_RUN_KEY, 'fb.firstRun');
});

test('first-run words leave the phone with the account: sign-out / another account, and "Delete my account"', async () => {
  const st = memory();
  st.disk.set('fb.firstRun', '{}');
  st.disk.set('fb.pendingConnectCode', 'ABC12345');
  const PC = loadModule('src/lib/pendingConnect.ts', { '@react-native-async-storage/async-storage': st.mod });
  await PC.clearPendingCodes();
  assert.equal(st.disk.has('fb.firstRun'), false);
  assert.equal(st.disk.has('fb.pendingConnectCode'), false);
  // teardownIdentity (an account leaving: sign-out, an expired session, another account) runs clearPendingCodes.
  assert.match(readFileSync('src/store/FamilyStore.tsx', 'utf8'), /const teardownIdentity = useCallback\([\s\S]*?if \(identity\.current\) void clearPendingCodes\(\);/);
  const account = loadModule('src/data/accountData.ts', new Proxy({ '@react-native-async-storage/async-storage': memory().mod } as any, { has: () => true, get: (o, k) => (k in o ? o[k as string] : {}) }));
  assert.ok(account.privateKeysToForget([], 'u1').includes('fb.firstRun'));
  // Saved and read with the account's uid.
  assert.match(readFileSync('app/onboarding.tsx', 'utf8'), /saveFirstRun\(\{ familyId: made\.familyId, uid: userId,/);
  assert.match(readFileSync('src/components/today/FirstRunCard.tsx', 'utf8'), /readFirstRun\(familyId, uid\)/);
  assert.match(readFileSync('src/components/today/TodayFocus.tsx', 'utf8'), /readFirstRun\(familyId, me\.userId\)/);
});

/* ---------- 2. The start-details stage is the family's start ---------- */

const selectable = (o: { eq: (...a: any[]) => Promise<any> }) => ({ eq: (...a: any[]) => { const p = o.eq(...a); return Object.assign(p, { select: () => Promise.resolve(p).then((r: any) => ({ ...r, data: r.error ? null : [{ id: 'x' }] })) }); } });
const seed = (): any => ({ familyId: 'family-a', currentMemberId: 'member-a', members: [], stage: 'active',
  coach: [], chatBlockedCount: 0, medications: [], appointments: [], meetingGoals: {},
  financeRequests: [], meetings: [], doseLogs: [], chat: [], boundaries: [], goals: [],
  agenda: [], wins: [], checkIns: [], careTeam: [], drugTests: [], letters: [], conversations: [] });

function sync(missingColumn = false) {
  const { pushDiff } = loadModule('src/store/sync.ts', { '@/lib/dates': { dayKey: () => '2026-12-01' }, '@/store/careMap': {} });
  const patches: any[] = [];
  const sb = { from: (table: string) => ({ update: (patch: any) => selectable({ eq: async () => {
    if (table === 'families') patches.push(patch);
    return missingColumn && 'stage_is_start' in patch ? { error: { code: 'PGRST204', message: "Could not find the 'stage_is_start' column of 'families'" } } : { error: null };
  } }) }) };
  return { pushDiff, sb, patches };
}

test('the start-details card\'s stage goes as the family\'s start; a later move doesn\'t', async () => {
  const card = loadModule('src/components/StartDetailsCard.tsx', new Proxy({ '@/lib/recoveryDays': { pickStage: (s: any, stage: string) => ({ ...s, stage }) } } as any, { has: () => true, get: (o, k) => (k in o ? o[k as string] : {}) }));
  const prev = seed();
  const next = card.withStartDetails(prev, 'treatment', undefined, null);
  assert.equal(next.stageStartMark, 'treatment');
  const s = sync();
  await s.pushDiff(s.sb, prev, next);
  assert.deepEqual(s.patches, [{ stage: 'treatment', stage_is_start: true }]);
  // A later edit that keeps the mark (no stage change, or a move with the Family Members picker): no marker.
  const later = sync();
  await later.pushDiff(later.sb, next, { ...next, stage: 'recovery' });
  assert.deepEqual(later.patches, [{ stage: 'recovery' }]);
  const picker = sync();
  await picker.pushDiff(picker.sb, seed(), { ...seed(), stage: 'treatment' });
  assert.deepEqual(picker.patches, [{ stage: 'treatment' }], 'a real move (Family Members) is still a move');
  // "Still using" answered: no stage change, nothing to mark.
  const same = sync();
  await same.pushDiff(same.sb, prev, card.withStartDetails(prev, 'active', undefined, null));
  assert.deepEqual(same.patches, []);
});

test('a server without the stage_is_start column still saves the stage (as familyStart.ts does)', async () => {
  const s = sync(true);
  const prev = seed();
  const res = await s.pushDiff(s.sb, prev, { ...prev, stage: 'recovery', stageStartMark: 'recovery' });
  assert.deepEqual(s.patches, [{ stage: 'recovery', stage_is_start: true }, { stage: 'recovery' }]);
  assert.deepEqual(res.errors, []);
});

/* ---------- 3. The rating sheet ---------- */

const DAY = 864e5;
function rating(crisis: { on: boolean }) {
  const store: Record<string, string> = {};
  const asked: number[] = [];
  const timers: (() => void)[] = [];
  const m = loadModule('src/lib/ratingPrompt.ts', {
    '@react-native-async-storage/async-storage': { getItem: async (k: string) => store[k] ?? null, setItem: async (k: string, v: string) => { store[k] = v; } },
    'expo-store-review': { isAvailableAsync: async () => true, requestReview: async () => { asked.push(1); } },
    'react-native': { Platform: { OS: 'ios' } },
    '@/lib/crisisOpen': { crisisShown: () => crisis.on },
  }, { setTimeout: (fn: () => void) => { timers.push(fn); return 0; } });
  return { m, asked, timers, store };
}

test('the rating sheet is checked again when it\'s time: crisis help opened meanwhile, no sheet', async () => {
  const t0 = 1_800_000_000_000;
  for (const opened of [false, true]) {
    const crisis = { on: false };
    const r = rating(crisis);
    await r.m.markFirstUse(t0);
    await r.m.noteGoodMoment(true, t0 + 6 * DAY);
    assert.equal(await r.m.noteGoodMoment(true, t0 + 7 * DAY), true);
    crisis.on = opened; // Help or SOS tapped during the wait
    r.timers.forEach((f) => f());
    assert.deepEqual(r.asked, opened ? [] : [1], opened ? 'not over crisis help' : 'asks when nothing is in the way');
  }
});

test('the five days count from first use: a signed-in family\'s first load marks it, once', async () => {
  const src = readFileSync('src/components/SwitchesAndUsage.tsx', 'utf8');
  assert.match(src, /import \{ markFirstUse \} from '@\/lib\/ratingPrompt';/);
  assert.match(src, /if \(mode === 'synced'\) void markFirstUse\(\);/);
  const r = rating({ on: false });
  await r.m.markFirstUse(1000);
  await r.m.markFirstUse(5000);
  assert.equal(JSON.parse(r.store['familybridge:rating']).first, 1000, 'a later call keeps the first day');
});
