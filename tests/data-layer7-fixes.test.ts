import assert from 'node:assert/strict';
import { test } from 'node:test';
import { onlineManager } from '@tanstack/react-query';
import * as careMap from '../src/store/careMap';
import { baseFamily, cheer, familyHarness7, newDisk, tick, win, type Harness7 } from './helpers/familyHarness7';
import { loadModule } from './helpers/module';

// 7.0 data layer, audit of release/7.0 (findings 1–7): a connection failure while a kept edit is sent, money and chat
// never queued, stale whole-list writes, kept edits across app updates and start-ups, NetInfo wrongly offline, sign-out
// during the restore, and "Delete my account" removing the cache. Real store + real src/data (familyHarness7).

const EDITS_KEY = 'familybridge:queryEdits';
const storedEdits = (disk: Map<string, string>) => (disk.has(EDITS_KEY) ? JSON.parse(disk.get(EDITS_KEY)!).clientState.mutations : []);
const signedIn = async (h: Harness7, uid = 'u1') => {
  h.io.nextUid = uid;
  await h.render().signIn('a@example.test', 'pw');
  await h.idle();
};
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const chatMsg = (id: string) => (s: any) => ({ ...s, chat: [...s.chat, { id, memberId: 'm1', kind: 'message', text: 'hi', at: '2026-11-30T10:00:00.000Z' }] });
const withGoal = () => {
  const fam = baseFamily();
  fam.goals = [{ id: 'g1', ownerId: 'family', title: 'Move home plan', why: '', steps: [{ text: 'a', done: false }, { text: 'b', done: false }] }];
  return { fam };
};
const tick0 = (s: any) => ({ ...s, goals: s.goals.map((g: any) => ({ ...g, steps: g.steps.map((st: any, j: number) => (j === 0 ? { ...st, done: true } : st)) })) });

test.beforeEach(() => onlineManager.setOnline(true));

test('1: a kept edit whose send hits a dropped connection stays on screen and waiting, is never undone, and is sent once it gets through', async () => {
  const h = familyHarness7();
  await signedIn(h);
  h.setOnline(false);
  h.render().update(win('w1'));
  h.render().update(cheer('w1'));
  await h.idle();
  assert.equal(h.render().waitingToSend, 2);
  // NetInfo says connected, but the requests still fail at the transport (weak signal, captive Wi-Fi).
  h.io.refuse = (e: any) => (e.table === 'wins' ? 'TypeError: Network request failed' : null);
  h.setOnline(true);
  await h.idle();
  await tick();
  await h.idle();
  let v = h.render();
  assert.deepEqual(v.state.wins.map((w: any) => [w.id, w.cheers.length]), [['w1', 1]], 'both kept edits still on screen');
  assert.equal(v.waitingToSend, 2, 'still waiting, in order');
  assert.equal(v.syncError, null, 'no "couldn\'t save": nothing was refused');
  assert.deepEqual(h.families.fam.wins, []);
  // The connection works again: the retry sends both, in the order they were made.
  h.io.refuse = null;
  await wait(1300);
  await h.idle();
  await tick();
  await h.idle();
  v = h.render();
  assert.deepEqual(h.io.pushes, ['insert:wins:w1', 'update:wins:w1']);
  assert.deepEqual(h.families.fam.wins.map((w: any) => [w.id, w.cheers]), [['w1', ['m1']]]);
  assert.equal(v.waitingToSend, 0);
  assert.deepEqual(h.io.notified, ['win:w1'], 'announced once');
  h.unmount();
});

test('1: a kept edit sent again counts a new row whose own id is already there as saved (it landed the first time)', async () => {
  const sync = loadModule('src/store/sync.ts', { '@/lib/dates': { dayKey: () => '2026-11-30' }, '@/store/careMap': careMap });
  const sb = { from: () => ({ insert: () => Promise.resolve({ error: { code: '23505', message: 'duplicate key value violates unique constraint "wins_pkey"' } }) }) };
  const s = baseFamily();
  const again = await sync.pushDiff(sb, s, win('w1')(s), { retry: true });
  assert.deepEqual(again.errors, []);
  // Round 3: not announced again (it was announced when it landed, or by the "may have landed" announcement).
  assert.deepEqual(again.events, []);
  const first = await sync.pushDiff(sb, s, win('w1')(s));
  assert.equal(first.errors.length, 1, 'a first save from the screen still reports it');
});

test('2: chat and money are never queued: sent at once while other edits wait, never kept on the phone', async () => {
  const h = familyHarness7();
  await signedIn(h);
  // NetInfo says offline (wrongly, or the server answers anyway): a win waits.
  h.setOnline(false);
  h.render().update(win('w1'));
  await h.idle();
  h.io.online = true;
  const answered = await h.render().save(chatMsg('c1'));
  await h.idle();
  const v = h.render();
  assert.equal(answered, null, 'the message was saved, and save() said so');
  assert.ok(h.io.pushes.includes('insert:chat_messages:c1'), 'sent at once, not behind the waiting win');
  assert.equal(v.waitingToSend, 1, 'only the win waits');
  await h.persisted();
  assert.deepEqual(storedEdits(h.disk).map((m: any) => Object.keys(m.state.variables.next).filter((k) => !['version', 'familyId', 'members', 'meetingGoals'].includes(k))), [['wins']]);
  h.unmount();
});

test('2: an edit that may not wait but changes a list with edits waiting is not made, and says why', async () => {
  const h = familyHarness7();
  await signedIn(h);
  h.setOnline(false);
  h.render().update(win('w1'));
  await h.idle();
  const before = h.render().state;
  const answered = await h.render().save((s: any) => ({ ...win('w2')(s), boundaries: [{ id: 'b1', ownerId: 'm1', category: 'money', ifText: 'a', thenText: 'b', agreements: {}, log: [] }] }));
  const v = h.render();
  assert.equal(answered, 'common:waitForSend');
  assert.equal(v.syncError, 'common:waitForSend');
  assert.equal(v.state, before, 'nothing changed on screen');
  assert.equal(v.waitingToSend, 1);
  h.unmount();
});

test('2: only edits that may wait are stored or sent late (an old stored chat edit is not sent)', () => {
  const features = loadModule('src/data/features/index.ts', { '@/lib/dates': { dayKey: () => '2026-11-30' }, '@/store/careMap': careMap });
  const wq = loadModule('src/data/writeQueue.ts', { '@/data/features': features, '@/data/queryClient': { appQueryClient: () => null } });
  const s = baseFamily();
  assert.equal(wq.mayKeep(wq.compactEdit(s, win('w')(s))), true);
  assert.equal(wq.mayKeep(wq.compactEdit(s, chatMsg('c')(s))), false);
  assert.equal(wq.mayKeep(wq.compactEdit(s, { ...s, financeRequests: [{ id: 'r' }] })), false);
  assert.equal(wq.mayKeep(null), false);
});

test('3: a step ticked offline on an old copy never writes away a step someone else ticked meanwhile (undone and read again)', async () => {
  const h = familyHarness7({ families: withGoal() });
  await signedIn(h);
  h.setOnline(false);
  h.render().update(tick0);
  await h.idle();
  assert.equal(h.render().waitingToSend, 1);
  // Meanwhile, on the spouse's phone: they tick step b.
  h.families.fam.goals[0].steps[1].done = true;
  h.setOnline(true);
  await h.idle();
  await tick();
  await h.idle();
  const v = h.render();
  assert.deepEqual(h.families.fam.goals[0].steps.map((x: any) => x.done), [false, true], 'their tick kept on the server');
  assert.deepEqual(v.state.goals[0].steps.map((x: any) => x.done), [false, true], 'the screen shows the server\'s copy');
  assert.equal(v.syncError, 'not saved: no goals row was changed', 'and says it changed elsewhere (common:errors.changedElsewhere)');
  assert.equal(v.waitingToSend, 0);
  h.unmount();
});

test('3: a cheer kept on the phone\'s old copy keeps a cheer someone else added (the server merges cheers)', async () => {
  const disk = newDisk();
  const first = familyHarness7({ disk });
  await signedIn(first);
  await first.render().save(win('w1'));
  await first.idle();
  await first.persisted();
  first.unmount();
  first.families.fam.wins[0].cheers = ['m2'];
  const again = familyHarness7({ disk, session: { user: { id: 'u1' }, access_token: 't-u1' }, families: first.families });
  again.setOnline(false);
  again.render();
  await again.idle();
  await again.runTimers();
  again.render().update(cheer('w1'));
  await again.idle();
  again.setOnline(true);
  await again.idle();
  await again.runTimers();
  await again.idle();
  assert.deepEqual([...first.families.fam.wins[0].cheers].sort(), ['m1', 'm2']);
  again.unmount();
});

test('3: a medication already saved is not changed offline (only new and removed ones wait): its update can\'t be guarded', () => {
  const features = loadModule('src/data/features/index.ts', { '@/lib/dates': { dayKey: () => '2026-11-30' }, '@/store/careMap': careMap });
  const wq = loadModule('src/data/writeQueue.ts', { '@/data/features': features, '@/data/queryClient': { appQueryClient: () => null } });
  const med = { id: 'med1', memberId: 'm1', name: 'Naltrexone', dose: '50 mg', purpose: '', times: ['08:00'], shareWithFamily: true };
  const s = { ...baseFamily(), medications: [med] };
  assert.equal(wq.mayWait(s, { ...s, medications: [{ ...med, times: ['08:00', '20:00'] }] }), false);
  assert.equal(wq.mayWait(s, { ...s, medications: [med, { ...med, id: 'med2' }] }), true, 'a new one may wait');
  assert.equal(wq.mayWait(s, { ...s, medications: [] }), true, 'a removed one may wait');
  assert.equal(wq.mayWait(s, { ...s, doseLogs: [{ medId: 'med1', day: '2026-11-30', time: '08:00', takenAt: 'x' }] }), true, 'a dose taken may wait');
});

test('4: an app update keeps the edits waiting to be sent (only the family\'s copy is per version)', async () => {
  const disk = newDisk();
  const first = familyHarness7({ disk, version: '7.0.0' });
  await signedIn(first);
  first.setOnline(false);
  first.render().update(win('w1'));
  await first.idle();
  await first.persisted();
  first.unmount();
  const again = familyHarness7({ disk, version: '7.0.1', session: { user: { id: 'u1' }, access_token: 't-u1' }, families: first.families });
  again.setOnline(true);
  again.render();
  await again.idle();
  await again.runTimers();
  await again.idle();
  assert.deepEqual(again.io.pushes, ['insert:wins:w1'], 'sent after the update');
  assert.equal(again.render().syncError, null);
  again.unmount();
});

test('4: a start that can\'t tell whose phone it was (no device owner saved) keeps the same account\'s waiting edits', async () => {
  const disk = newDisk();
  const first = familyHarness7({ disk });
  await signedIn(first);
  first.setOnline(false);
  first.render().update(win('w1'));
  await first.idle();
  await first.persisted();
  first.unmount();
  disk.delete('familybridge:deviceOwner');
  const again = familyHarness7({ disk, session: { user: { id: 'u1' }, access_token: 't-u1' }, families: first.families });
  again.setOnline(true);
  again.render();
  await again.idle();
  await again.runTimers();
  await again.idle();
  assert.deepEqual(again.io.pushes, ['insert:wins:w1']);
  again.unmount();
});

test('4: waiting edits that can\'t be kept (an older stored shape) are not dropped without a word', async () => {
  const disk = newDisk();
  disk.set('familybridge:deviceOwner', 'u1');
  disk.set(EDITS_KEY, JSON.stringify({ buster: 'edits:0:u1', timestamp: Date.now(), clientState: { queries: [], mutations: [{ mutationKey: ['familyEdit', 'u1'], state: { status: 'pending', isPaused: true, variables: {} } }] } }));
  const h = familyHarness7({ disk, session: { user: { id: 'u1' }, access_token: 't-u1' } });
  h.render();
  await h.idle();
  await h.runTimers();
  await h.idle();
  assert.equal(h.render().syncError, 'common:queuedDropped');
  assert.deepEqual(storedEdits(disk), [], 'the old copy is gone');
  h.unmount();

  // Another account's stored edits are thrown away silently (they aren't this person's to hear about).
  const other = newDisk();
  other.set(EDITS_KEY, JSON.stringify({ buster: 'edits:1:u9', timestamp: Date.now(), clientState: { queries: [], mutations: [{ mutationKey: ['familyEdit', 'u9'], state: { status: 'pending', isPaused: true, variables: {} } }] } }));
  const fc = familyHarness7({ disk: other, storeless: true });
  assert.equal(await fc.familyCache.openAccount('u1'), 0);
  assert.equal(other.has(EDITS_KEY), false);
  fc.unmount();
});

test('5: NetInfo wrongly says offline while the server answers: a live change asks the server, and the waiting edit is sent', async () => {
  const h = familyHarness7();
  await signedIn(h);
  await h.runTimers();
  onlineManager.setOnline(false); // NetInfo: offline
  h.render().update(win('w1')); // the server is reachable all along (io.online)
  await h.idle();
  assert.equal(h.render().waitingToSend, 1);
  h.remoteChange({ table: 'chat_messages', eventType: 'INSERT' });
  await h.runTimers();
  await h.idle();
  await tick();
  await h.idle();
  await h.runTimers();
  assert.equal(onlineManager.isOnline(), true, 'marked online by the server\'s answer');
  assert.deepEqual(h.io.pushes, ['insert:wins:w1']);
  assert.equal(h.render().waitingToSend, 0);
  h.unmount();
});

test('5: a read that reaches the server marks the phone online (Retry, pull to refresh)', async () => {
  const h = familyHarness7();
  await signedIn(h);
  onlineManager.setOnline(false);
  h.render().update(win('w1'));
  await h.idle();
  await h.render().refresh();
  await h.idle();
  await tick();
  await h.idle();
  assert.equal(onlineManager.isOnline(), true);
  assert.deepEqual(h.io.pushes, ['insert:wins:w1']);
  h.unmount();
});

test('6: signing out while the stored copy is being read never puts it back in memory', async () => {
  const disk = newDisk();
  const first = familyHarness7({ disk });
  await signedIn(first);
  first.setOnline(false);
  first.render().update(win('w1'));
  await first.idle();
  await first.persisted();
  first.unmount();
  const fc = familyHarness7({ disk: new Map(disk), storeless: true });
  const opening = fc.familyCache.openAccount('u1');
  await fc.familyCache.closeAccount();
  await opening;
  assert.equal(fc.client.getQueryCache().getAll().length, 0, 'no family');
  assert.equal(fc.client.getMutationCache().getAll().length, 0, 'no waiting edits');
  assert.equal(fc.familyCache.cachedFamilyNow('u1'), null);
  fc.unmount();
});

test('7: "Delete my account" removes the family\'s copy and the waiting edits from the phone', () => {
  const account = loadModule('src/data/accountData.ts', { '@react-native-async-storage/async-storage': {}, '@/lib/supabase': { supabase: null } });
  const keys = account.privateKeysToForget([], 'u1');
  assert.ok(keys.includes('familybridge:queryCache'));
  assert.ok(keys.includes('familybridge:queryEdits'));
});
