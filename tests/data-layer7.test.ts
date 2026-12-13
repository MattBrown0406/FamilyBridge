import assert from 'node:assert/strict';
import { test } from 'node:test';
import { onlineManager } from '@tanstack/react-query';
import * as careMap from '../src/store/careMap';
import { baseFamily, cheer, familyHarness7, money, newDisk, tick, win, type Harness7 } from './helpers/familyHarness7';
import { loadModule } from './helpers/module';
import * as reactQuery from '@tanstack/react-query';

// 7.0 data layer (docs/7.0/DATA_LAYER.md): the account's family kept on the phone, privacy between accounts on a shared
// phone, edits made offline kept and sent in order, refusals undone, and the demo never touching the network. The real
// FamilyStore and src/data run against doubles (tests/helpers/familyHarness7.ts).

const CACHE_KEY = 'familybridge:queryCache';
const EDITS_KEY = 'familybridge:queryEdits';
/** Edits waiting to be sent are stored apart from the family's copy (they outlive app updates). */
const storedEdits = (disk: Map<string, string>) => (disk.has(EDITS_KEY) ? JSON.parse(disk.get(EDITS_KEY)!).clientState.mutations : []);
const stored = (disk: Map<string, string>) => (disk.has(CACHE_KEY) ? JSON.parse(disk.get(CACHE_KEY)!) : null);
const storedFamilies = (disk: Map<string, string>) => [...new Set((stored(disk)?.clientState.queries ?? []).map((q: any) => `${q.queryKey[1]}/${q.queryKey[2]}`))];
const signedIn = async (h: Harness7, uid = 'u1') => {
  h.io.nextUid = uid;
  await h.render().signIn('a@example.test', 'pw');
  await h.idle();
};

test.beforeEach(() => onlineManager.setOnline(true));

test('persistence: the family on screen is kept on the phone for its account (and app version) only', async () => {
  const h = familyHarness7();
  await signedIn(h);
  assert.equal(h.render().mode, 'synced');
  await h.persisted();
  const copy = stored(h.disk);
  assert.equal(copy.buster, '7.0.0:1:u1', 'the stored copy names its account and app version');
  assert.deepEqual(storedFamilies(h.disk), ['u1/fam']);
  assert.ok(copy.clientState.queries.some((q: any) => q.queryKey[3] === 'wins'), 'each feature list is an entry of its own');
  assert.ok(!copy.clientState.queries.some((q: any) => q.queryKey[3] === 'coach'), 'the coach conversation is never in it (kept apart, as before)');
  h.unmount();
});

test('persistence restore: opened again with no connection, the account sees its family as the phone last had it, then the server\'s', async () => {
  const disk = newDisk();
  const first = familyHarness7({ disk });
  await signedIn(first);
  first.render().update(win('w1'));
  await first.idle();
  await first.persisted();
  first.unmount();
  assert.equal(disk.get('familybridge:deviceOwner'), 'u1');

  // The app is opened again, offline, with u1 still signed in.
  const families = { fam: first.families.fam };
  const again = familyHarness7({ disk, session: { user: { id: 'u1' }, access_token: 't-u1' }, families });
  again.setOnline(false);
  again.render();
  await again.idle();
  await again.runTimers();
  const v = again.render();
  assert.equal(v.mode, 'synced', 'not the offline screen: the family the phone kept');
  assert.deepEqual(v.state.wins.map((w: any) => w.id), ['w1']);
  assert.equal(v.syncError, 'common:offlineCopy', 'and it says this is the phone\'s copy');

  // Back online: read from the server (a win someone else added meanwhile shows).
  families.fam.wins.push({ id: 'w2', memberId: 'm1', text: 'x', cheers: [], at: '2026-11-30T11:00:00.000Z' });
  again.setOnline(true);
  await again.idle();
  await again.runTimers();
  assert.deepEqual(again.render().state.wins.map((w: any) => w.id), ['w1', 'w2']);
  again.unmount();
});

test('privacy: signing out removes the family from the phone, and a late throttled save never brings it back', async () => {
  const h = familyHarness7();
  await signedIn(h);
  h.render().update(win('w1'));
  await h.idle();
  await h.persisted();
  assert.ok(h.disk.has(CACHE_KEY));
  // An edit right before signing out: its throttled save is still due.
  h.render().update(cheer('w1'));
  await h.render().signOut();
  await h.idle();
  assert.equal(h.disk.has(CACHE_KEY), false, 'removed at sign-out');
  assert.equal(h.client.getQueryCache().getAll().length, 0, 'and from memory');
  await h.persisted();
  assert.equal(h.disk.has(CACHE_KEY), false, 'the late save went nowhere');
  h.unmount();
});

test('privacy: another account opening the app never sees the last account\'s family, even offline', async () => {
  const disk = newDisk();
  const families = { fam: baseFamily('fam', 'u1'), famB: baseFamily('famB', 'u2', 'The Lees') };
  const first = familyHarness7({ disk, families, memberships: { u1: 'fam', u2: 'famB' } });
  await signedIn(first);
  await first.persisted();
  first.unmount();
  assert.deepEqual(storedFamilies(disk), ['u1/fam']);

  // Someone else signed in on this phone since (the stored session is u2's), and there is no connection.
  const again = familyHarness7({ disk, families, memberships: { u1: 'fam', u2: 'famB' }, session: { user: { id: 'u2' }, access_token: 't-u2' } });
  again.setOnline(false);
  again.render();
  await again.idle();
  await again.runTimers();
  const v = again.render();
  assert.equal(v.mode, 'offline', 'nothing of theirs on the phone: the offline screen, as before');
  assert.notEqual(v.state.familyName, 'The Riveras');
  assert.equal(again.familyCache.cachedFamilyNow('u2'), null);
  assert.equal(again.client.getQueryCache().getAll().length, 0, 'u1\'s copy was never read into memory');
  assert.equal(disk.has(CACHE_KEY), false, 'and it was thrown away');
  again.unmount();
});

test('privacy: switching accounts in the app empties the cache before the next account loads', async () => {
  const families = { fam: baseFamily('fam', 'u1'), famB: baseFamily('famB', 'u2', 'The Lees') };
  const h = familyHarness7({ families, memberships: { u1: 'fam', u2: 'famB' } });
  await signedIn(h, 'u1');
  h.render().update(win('w1'));
  await h.idle();
  await signedIn(h, 'u2');
  const v = h.render();
  assert.equal(v.state.familyName, 'The Lees');
  assert.deepEqual(v.state.wins, []);
  const keys = h.client.getQueryCache().getAll().map((q) => q.queryKey);
  assert.ok(keys.length > 0 && keys.every((k) => k[1] === 'u2' && k[2] === 'famB'), 'only u2\'s family is kept');
  h.unmount();
});

test('privacy: moving to another family drops the last family\'s copy', async () => {
  const families = { fam: baseFamily('fam', 'u1'), fam2: baseFamily('fam2', 'u1', 'New family') };
  const h = familyHarness7({ families });
  await signedIn(h);
  assert.ok(h.client.getQueryCache().getAll().some((q) => q.queryKey[2] === 'fam'));
  // Removed from the first family, joined the second elsewhere: the next read shows it.
  h.io.memberships.u1 = 'fam2';
  await h.render().refresh();
  await h.idle();
  assert.equal(h.render().state.familyName, 'New family');
  const families7 = new Set(h.client.getQueryCache().getAll().map((q) => q.queryKey[2]));
  assert.deepEqual([...families7], ['fam2']);
  h.unmount();
});

test('offline: edits that may wait are kept on the phone, shown as waiting (not saved), then sent in order on reconnect', async () => {
  const h = familyHarness7();
  await signedIn(h);
  h.setOnline(false);
  const firstSave = h.render().save(win('w1'));
  h.render().update(cheer('w1'));
  assert.equal(await firstSave, null, 'kept: no refusal to show');
  await h.idle();
  let v = h.render();
  assert.deepEqual(v.state.wins.map((w: any) => [w.id, w.cheers.length]), [['w1', 1]], 'both edits stay on screen');
  assert.equal(v.waitingToSend, 2, 'and the banner says two wait');
  assert.equal(v.syncError, null, 'nothing failed');
  assert.deepEqual(h.families.fam.wins, [], 'nothing reached the server');
  assert.deepEqual(h.io.notified, [], 'and nobody is told about a win that isn\'t saved');

  h.setOnline(true);
  await h.idle();
  await tick();
  await h.idle();
  v = h.render();
  assert.deepEqual(h.io.pushes, ['insert:wins:w1', 'update:wins:w1'], 'sent once each, in the order they were made');
  assert.deepEqual(h.families.fam.wins.map((w: any) => [w.id, w.cheers]), [['w1', ['m1']]]);
  assert.equal(v.waitingToSend, 0);
  assert.deepEqual(h.io.notified, ['win:w1'], 'the family hears of it once it is saved');
  h.unmount();
});

test('offline: an edit refused when it is finally sent is undone and says why (never left looking saved)', async () => {
  const h = familyHarness7();
  await signedIn(h);
  h.setOnline(false);
  h.render().update(win('w1'));
  await h.idle();
  assert.deepEqual(h.render().state.wins.map((w: any) => w.id), ['w1']);
  // Removed from the family meanwhile: row security refuses the insert.
  h.io.refuse = (e: any) => (e.table === 'wins' ? 'new row violates row-level security policy for table "wins"' : null);
  h.setOnline(true);
  await h.idle();
  await tick();
  await h.idle();
  const v = h.render();
  assert.deepEqual(v.state.wins, [], 'undone: the server\'s copy is shown');
  assert.equal(v.syncError, 'common:errors.notAllowed', 'with the friendly refusal');
  assert.equal(v.waitingToSend, 0);
  assert.deepEqual(h.io.notified, []);
  h.unmount();
});

test('offline: an edit kept on the phone survives closing the app and is sent once its family is read', async () => {
  const disk = newDisk();
  const first = familyHarness7({ disk });
  await signedIn(first);
  first.setOnline(false);
  first.render().update(win('w1'));
  await first.idle();
  await first.persisted();
  first.unmount();
  const kept = storedEdits(disk);
  assert.equal(kept.length, 1, 'the waiting edit is stored with the account');
  assert.deepEqual(Object.keys(kept[0].state.variables.next).sort(), ['familyId', 'meetingGoals', 'members', 'version', 'wins'], 'only what it changed');

  const again = familyHarness7({ disk, session: { user: { id: 'u1' }, access_token: 't-u1' }, families: first.families });
  again.setOnline(true);
  again.render();
  await again.idle();
  await again.runTimers();
  await again.idle();
  assert.deepEqual(again.io.pushes, ['insert:wins:w1'], 'sent after the app opened again');
  assert.deepEqual(first.families.fam.wins.map((w: any) => w.id), ['w1']);
  await again.runTimers();
  assert.deepEqual(again.render().state.wins.map((w: any) => w.id), ['w1'], 'and shown once read');
  again.unmount();
});

test('offline: money is never kept to send later: it fails and is undone, as before', async () => {
  const h = familyHarness7();
  await signedIn(h);
  h.setOnline(false);
  const refused = await h.render().save(money('r1'));
  await h.idle();
  const v = h.render();
  assert.equal(refused, 'Network request failed');
  assert.deepEqual(v.state.financeRequests, [], 'undone');
  assert.equal(v.waitingToSend, 0);
  h.unmount();
});

test('demo: the demo family never touches the network or the account cache', async () => {
  const h = familyHarness7();
  await h.idle();
  h.render().startDemo();
  await h.idle();
  assert.equal(h.render().mode, 'demo');
  h.io.network.length = 0;
  h.setOnline(false);
  h.render().update(win('d-w1'));
  h.setOnline(true);
  h.render().update(cheer('d-w1'));
  await h.idle();
  await h.persisted();
  assert.deepEqual(h.render().state.wins.map((w: any) => w.id), ['d-w1']);
  assert.deepEqual(h.io.network, [], 'no request, no Supabase call');
  assert.equal(h.disk.has(CACHE_KEY), false, 'nothing in the account cache');
  assert.equal(h.client.getMutationCache().getAll().length, 0, 'nothing waiting to send');
  h.unmount();
});

test('online manager: NetInfo\'s "no connection" is offline; "connected, internet unknown" is not', () => {
  let listener: (s: any) => void = () => {};
  let config: any = null;
  const online = loadModule('src/data/online.ts', { '@react-native-community/netinfo': { addEventListener: (cb: any) => { listener = cb; return () => {}; }, configure: (c: any) => { config = c; } }, '@tanstack/react-query': reactQuery });
  online.wireOnlineManager();
  assert.equal(config?.reachabilityShouldRun(), false, 'no reachability pings to a third party');
  listener({ isConnected: false });
  assert.equal(online.isOnline(), false);
  listener({ isConnected: null, isInternetReachable: null });
  assert.equal(online.isOnline(), true);
  listener({ isConnected: true, isInternetReachable: false });
  assert.equal(online.isOnline(), true);
  // Back to TanStack's own listener for the other tests.
  onlineManager.setEventListener(() => () => {});
});

test('write queue: only edits of features that allow it may wait, cut down to the rows they changed', async () => {
  const features = loadModule('src/data/features/index.ts', { '@/lib/dates': { dayKey: () => '2026-11-30' }, '@/store/careMap': careMap });
  const wq = loadModule('src/data/writeQueue.ts', { '@/data/features': features, '@/data/queryClient': { appQueryClient: () => null } });
  const s = baseFamily();
  assert.equal(wq.mayWait(s, win('w')(s)), true);
  assert.equal(wq.mayWait(s, { ...s, checkIns: [{ id: 'c' }], goals: [{ id: 'g' }] }), true);
  assert.equal(wq.mayWait(s, money('r')(s)), false, 'money needs the server at once');
  assert.equal(wq.mayWait(s, { ...s, chat: [{ id: 'm' }] }), false, 'so does chat');
  assert.equal(wq.mayWait(s, { ...win('w')(s), boundaries: [{ id: 'b' }] }), false, 'one list that may not wait holds the whole edit');
  assert.equal(wq.mayWait(s, { ...s, coach: [{ role: 'user', text: 'hi' }] }), false, 'the phone-only part is no edit to send');
  const c = wq.compactEdit(s, win('w')(s));
  assert.deepEqual(Object.keys(c.next).sort(), ['familyId', 'meetingGoals', 'members', 'version', 'wins']);
  assert.deepEqual(c.prev.wins, []);
  // Years of dose logs, one more dose taken, one cheered win, one deleted: only those rows are kept.
  const many = { ...s, doseLogs: Array.from({ length: 2000 }, (_, i) => ({ medId: 'med', day: `2025-${i}`, time: '08:00', takenAt: '2025-01-01T08:00:00.000Z' })), wins: [{ id: 'a', memberId: 'm1', text: 'a', cheers: [], at: '2026-11-01T00:00:00.000Z' }, { id: 'b', memberId: 'm1', text: 'b', cheers: [], at: '2026-11-01T00:00:00.000Z' }, { id: 'c', memberId: 'm1', text: 'c', cheers: [], at: '2026-11-01T00:00:00.000Z' }] };
  const after = { ...many, doseLogs: [...many.doseLogs, { medId: 'med', day: '2026-11-30', time: '08:00', takenAt: '2026-11-30T08:00:00.000Z' }], wins: [{ ...many.wins[0], cheers: ['m1'] }, many.wins[1]] };
  const small = wq.compactEdit(many, after);
  assert.deepEqual(small.prev.doseLogs, []);
  assert.deepEqual(small.next.doseLogs.map((d: any) => d.day), ['2026-11-30']);
  assert.deepEqual(small.prev.wins.map((w: any) => w.id), ['a', 'c'], 'the changed and the deleted row');
  assert.deepEqual(small.next.wins.map((w: any) => w.id), ['a']);
  // pushDiff sends the same requests for the small copies as for the whole ones.
  const sync = loadModule('src/store/sync.ts', { '@/lib/dates': { dayKey: () => '2026-11-30' }, '@/store/careMap': careMap });
  const sent = async (a: any, b: any) => {
    const log: string[] = [];
    const q = (table: string, op: string, value?: any) => { const where: any = {}; const chain: any = { eq: (c: string, v: any) => { where[c] = v; return chain; }, select: () => chain, then: (r: any) => { log.push(`${op}:${table}:${JSON.stringify(value ?? null)}:${JSON.stringify(where)}`); return r({ error: null, data: [{}] }); } }; return chain; };
    await sync.pushDiff({ from: (t: string) => ({ insert: (v: any) => q(t, 'insert', v), update: (v: any) => q(t, 'update', v), delete: () => q(t, 'delete') }) }, a, b);
    return log.sort();
  };
  assert.deepEqual(await sent(small.prev, small.next), await sent(many, after));
});

test('privacy: a stored copy is restored only for the account (and app version) it was stored for', async () => {
  const disk = newDisk();
  const first = familyHarness7({ disk });
  await signedIn(first);
  await first.persisted();
  first.unmount();
  const copy = disk.get(CACHE_KEY)!;

  // Straight to the cache, as if nothing had cleaned up (a crash before sign-out finished).
  const other = familyHarness7({ disk: new Map(disk), storeless: true });
  await other.familyCache.openAccount('u2');
  assert.equal(other.familyCache.cachedFamilyNow('u2'), null);
  assert.equal(other.client.getQueryCache().getAll().length, 0);
  assert.equal(other.disk.has(CACHE_KEY), false, 'another account\'s copy is thrown away unread');
  other.unmount();

  const older = familyHarness7({ disk: new Map([[CACHE_KEY, copy.replace('"7.0.0:1:u1"', '"6.3.2:1:u1"')]]), storeless: true });
  await older.familyCache.openAccount('u1');
  assert.equal(older.familyCache.cachedFamilyNow('u1'), null, 'a copy from another app version is not read either');
  older.unmount();

  const same = familyHarness7({ disk: new Map(disk), storeless: true });
  await same.familyCache.openAccount('u1');
  assert.equal(same.familyCache.cachedFamilyNow('u1')?.familyName, 'The Riveras', 'the same account gets its own back');
  same.unmount();
});

test('live: a change to a feature\'s own table reads only that feature; anything else reads the whole family', async () => {
  const h = familyHarness7();
  await signedIn(h);
  await h.runTimers(); // the channel's first SUBSCRIBED-style read, if any
  h.io.network.length = 0;
  // A spouse adds a win and a money request on their phone.
  h.families.fam.wins.push({ id: 'w9', memberId: 'm1', text: 'x', cheers: [], at: '2026-11-30T11:00:00.000Z' });
  h.families.fam.financeRequests.push({ id: 'r9', requesterId: 'm1', amount: 10, purpose: 'Bus', category: 'transport', payTo: 'Metro', status: 'pending', votes: {}, receiptConfirmed: false, createdAt: '2026-11-30T11:00:00.000Z' });
  h.remoteChange({ table: 'wins', eventType: 'INSERT' });
  h.remoteChange({ table: 'finance_requests', eventType: 'INSERT' });
  await h.runTimers();
  let v = h.render();
  assert.deepEqual(v.state.wins.map((w: any) => w.id), ['w9']);
  assert.deepEqual(v.state.financeRequests.map((r: any) => r.id), ['r9']);
  assert.deepEqual(h.io.network.filter((n: string) => n.startsWith('read:')).sort(), ['read:money', 'read:wins'], 'two small reads, not the whole family');

  // A boundary changed (not a feature of the data layer yet): the whole family, as before.
  h.io.network.length = 0;
  h.families.fam.boundaries.push({ id: 'b1', ownerId: 'm1', category: 'money', ifText: 'a', thenText: 'b', agreements: {}, log: [] });
  h.remoteChange({ table: 'boundaries', eventType: 'INSERT' });
  h.remoteChange({ table: 'wins', eventType: 'UPDATE' });
  await h.runTimers();
  v = h.render();
  assert.deepEqual(v.state.boundaries.map((b: any) => b.id), ['b1']);
  assert.ok(h.io.network.includes('read:family'));
  assert.ok(!h.io.network.includes('read:wins'), 'folded into the whole read');
  h.unmount();
});

test('live: a feature read that overlaps an edit here is not shown over it (the whole family is read once it lands)', async () => {
  const h = familyHarness7();
  await signedIn(h);
  await h.runTimers();
  h.families.fam.wins.push({ id: 'w9', memberId: 'm1', text: 'x', cheers: [], at: '2026-11-30T11:00:00.000Z' });
  let release!: () => void;
  h.io.featureHold = new Promise<void>((r) => { release = r; });
  h.io.network.length = 0;
  h.remoteChange({ table: 'wins', eventType: 'INSERT' });
  const timers = h.runTimers();
  for (let i = 0; i < 50 && !h.io.network.includes('read:wins'); i++) await tick();
  // The read went out (without w1); the person adds a win of their own before it answers.
  h.render().update(win('w1'));
  release();
  h.io.featureHold = null;
  await timers;
  await h.idle();
  await h.runTimers();
  const v = h.render();
  assert.deepEqual(v.state.wins.map((w: any) => w.id).sort(), ['w1', 'w9'], 'the older answer never took w1 off the screen');
  const reads = h.io.network.filter((n: string) => n.startsWith('read:'));
  assert.equal(reads[0], 'read:wins');
  assert.ok(reads.includes('read:family'), 'it was dropped and the whole family read instead');
  assert.deepEqual(h.families.fam.wins.map((w: any) => w.id).sort(), ['w1', 'w9']);
  h.unmount();
});

test('offline: an edit kept from before is not sent on the phone\'s copy alone; it waits for a read that reached the server', async () => {
  const disk = newDisk();
  const first = familyHarness7({ disk });
  await signedIn(first);
  first.setOnline(false);
  first.render().update(win('w1'));
  await first.idle();
  await first.persisted();
  first.unmount();

  // Opened again: the phone says it is online, but nothing gets through (a captive Wi-Fi, the server down).
  const again = familyHarness7({ disk, session: { user: { id: 'u1' }, access_token: 't-u1' }, families: first.families });
  onlineManager.setOnline(true);
  again.io.online = false;
  again.render();
  await again.idle();
  await again.runTimers();
  let v = again.render();
  assert.equal(v.syncError, 'common:offlineCopy');
  assert.deepEqual(v.state.wins.map((w: any) => w.id), ['w1'], 'the kept edit shows on the phone\'s copy');
  assert.deepEqual(again.io.network.filter((n: string) => n.startsWith('insert')), [], 'and was not tried');
  assert.equal(v.waitingToSend, 1);
  await again.persisted();
  assert.equal(storedEdits(disk).length, 1, 'still kept on the phone while it waits (closing the app now loses nothing)');

  again.io.online = true;
  await again.render().refresh();
  await again.idle();
  await again.runTimers();
  v = again.render();
  assert.deepEqual(again.io.pushes, ['insert:wins:w1'], 'sent once the server was reached');
  assert.deepEqual(v.state.wins.map((w: any) => w.id), ['w1']);
  assert.equal(v.waitingToSend, 0);
  again.unmount();
});

test('an older offline copy with malformed goal steps is safe to open', async () => {
  const h = familyHarness7({ storeless: true });
  try {
    await h.familyCache.openAccount('u1');
    const fam = baseFamily();
    fam.goals = [{ id: 'old', steps: { invalid: true } }];
    h.familyCache.remember('u1', fam);
    assert.deepEqual(h.familyCache.cachedFamilyNow('u1').goals[0].steps, []);
  } finally { h.unmount(); }
});
