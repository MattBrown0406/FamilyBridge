import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { onlineManager } from '@tanstack/react-query';
import { familyHarness7, newDisk, tick, win, type Harness7 } from './helpers/familyHarness7';

// 7.0 data layer, third audit of release/7.0: the offline_queue switch, a start whose first read failed with NetInfo
// online, saves behind kept edits that keep failing, two tabs of the web app, and an edit dropped at sign-out.

const signedIn = async (h: Harness7, uid = 'u1') => { h.io.nextUid = uid; await h.render().signIn('a@example.test', 'pw'); await h.idle(); };
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const settle = async (h: Harness7, rounds = 5) => { for (let i = 0; i < rounds; i++) { await h.idle(); await h.runTimers(); await tick(); } };
const EDITS_KEY = 'familybridge:queryEdits';
const storedWins = (disk: Map<string, string>) => (disk.has(EDITS_KEY) ? JSON.parse(disk.get(EDITS_KEY)!).clientState.mutations.flatMap((m: any) => (m.state.variables.next.wins ?? []).map((w: any) => w.id)) : []);
test.beforeEach(() => onlineManager.setOnline(true));

test('0: offline_queue off — an offline save fails and is undone with its error, as before 7.0 (nothing kept)', async () => {
  const h = familyHarness7();
  h.io.switches = { offline_queue: false };
  await signedIn(h);
  h.setOnline(false);
  const answer = await h.render().save(win('w1'));
  await h.idle();
  const v = h.render();
  assert.equal(answer, 'Network request failed');
  assert.deepEqual(v.state.wins, [], 'undone');
  assert.equal(v.waitingToSend, 0);
  await h.persisted();
  assert.deepEqual(storedWins(h.disk), [], 'nothing kept on the phone');
  h.unmount();
});

test('0: offline_queue switched off while edits wait — what waits is still sent, then nothing new is kept', async () => {
  const h = familyHarness7();
  await signedIn(h);
  h.setOnline(false);
  h.render().update(win('w1'));
  await h.idle();
  assert.equal(h.render().waitingToSend, 1);
  h.io.switches = { offline_queue: false };
  h.setOnline(true);
  await settle(h);
  assert.deepEqual(h.families.fam.wins.map((w: any) => w.id), ['w1'], 'the waiting edit was sent, not dropped');
  h.setOnline(false);
  const answer = await h.render().save(win('w2'));
  await h.idle();
  assert.equal(answer, 'Network request failed');
  assert.deepEqual(h.render().state.wins.map((w: any) => w.id), ['w1']);
  assert.equal(h.render().waitingToSend, 0);
  h.unmount();
});

/** Opened again with NetInfo online all along, the first read failing at the connection (weak signal at launch). */
async function transientStart(withKeptEdit: boolean) {
  const disk = newDisk();
  const first = familyHarness7({ disk });
  await signedIn(first);
  await first.runTimers();
  if (withKeptEdit) { first.setOnline(false); first.render().update(win('w1')); await first.idle(); }
  await first.persisted();
  first.unmount();
  onlineManager.setOnline(true);
  const again = familyHarness7({ disk, session: { user: { id: 'u1' }, access_token: 't-u1' }, families: first.families });
  again.io.online = false;
  again.render();
  await again.idle();
  return { again, families: first.families };
}

test('1: the phone\'s copy shown after a failed first read is read again on its own (NetInfo online), and its note stays until then', async () => {
  const { again, families } = await transientStart(false);
  let v = again.render();
  assert.equal(v.syncError, 'common:offlineCopy');
  // A save that gets through doesn't take the note away while the copy is still the phone's.
  again.io.online = true;
  families.fam.wins.push({ id: 'spouse', memberId: 'm1', text: 'x', cheers: [], at: '2026-11-30T10:00:00.000Z' });
  const answer = await again.render().save(win('mine'));
  assert.equal(answer, null);
  await settle(again);
  v = again.render();
  assert.equal(v.syncError, null, 'read from the server: the note is gone');
  assert.deepEqual(v.state.wins.map((w: any) => w.id).sort(), ['mine', 'spouse'], 'the spouse\'s win shows');
  // And the live channel works from here.
  families.fam.wins.push({ id: 'later', memberId: 'm1', text: 'y', cheers: [], at: '2026-11-30T11:00:00.000Z' });
  again.remoteChange({ table: 'wins', eventType: 'INSERT' });
  await settle(again);
  assert.ok(again.render().state.wins.some((w: any) => w.id === 'later'));
  again.unmount();
});

test('1: with an edit kept from before, the retry timer reads, the kept edit and a new one are sent, and save() answers', async () => {
  const { again, families } = await transientStart(true);
  assert.equal(again.render().waitingToSend, 1);
  again.io.online = true;
  const answer = await Promise.race([again.render().save(win('w2')), wait(3000).then(() => 'stuck')]);
  assert.equal(answer, null);
  await settle(again);
  assert.deepEqual(families.fam.wins.map((w: any) => w.id), ['w1', 'w2']);
  assert.equal(again.render().waitingToSend, 0);
  assert.equal(again.render().syncError, null);
  again.unmount();
});

test('2: a save made online behind kept edits that keep failing answers at once (kept), never hangs', async () => {
  const h = familyHarness7();
  await signedIn(h);
  await h.runTimers();
  h.setOnline(false);
  h.render().update(win('w1'));
  await h.idle();
  h.io.refuse = (e: any) => (e.table === 'wins' ? 'TypeError: Network request failed' : null);
  h.setOnline(true);
  await h.idle();
  const answer = await Promise.race([h.render().save(win('w2')), wait(2000).then(() => 'stuck')]);
  assert.equal(answer, null);
  assert.equal(h.render().waitingToSend, 2);
  h.io.refuse = null;
  await wait(1300);
  await settle(h);
  assert.deepEqual(h.families.fam.wins.map((w: any) => w.id), ['w1', 'w2']);
  h.unmount();
});

test('3: two tabs offline: both tabs\' kept edits are stored (merged by id), none lost when the tabs close', async () => {
  const disk = newDisk();
  const t1 = familyHarness7({ disk });
  await signedIn(t1);
  await t1.runTimers();
  const t2 = familyHarness7({ disk, session: { user: { id: 'u1' }, access_token: 't-u1' }, families: t1.families });
  await settle(t2);
  t1.setOnline(false);
  t2.io.online = false;
  t1.render().update(win('w1'));
  await t1.idle();
  await t1.persisted();
  t2.render().update(win('w2'));
  await t2.idle();
  await t2.persisted();
  assert.deepEqual(storedWins(disk), ['w1', 'w2']);
  t1.unmount();
  t2.unmount();
  // Opened again: both are sent.
  const again = familyHarness7({ disk, session: { user: { id: 'u1' }, access_token: 't-u1' }, families: t1.families });
  again.render();
  await settle(again);
  assert.deepEqual(t1.families.fam.wins.map((w: any) => w.id), ['w1', 'w2']);
  await again.persisted();
  assert.deepEqual(storedWins(disk), [], 'sent: no longer stored');
  again.unmount();
});

test('3: a tab opened while another holds a kept edit may send it too, but the family hears of it once', async () => {
  const disk = newDisk();
  const t1 = familyHarness7({ disk });
  await signedIn(t1);
  await t1.runTimers();
  t1.setOnline(false);
  t1.render().update(win('w1'));
  await t1.idle();
  await t1.persisted();
  const t2 = familyHarness7({ disk, session: { user: { id: 'u1' }, access_token: 't-u1' }, families: t1.families });
  t2.io.online = false;
  await settle(t2);
  t1.setOnline(true);
  t2.io.online = true;
  await settle(t1); await settle(t2); await settle(t1); await settle(t2);
  assert.deepEqual(t1.families.fam.wins.map((w: any) => w.id), ['w1'], 'one row');
  assert.deepEqual([...t1.io.notified, ...t2.io.notified], ['win:w1'], 'one announcement');
  assert.equal(t1.render().syncError, null);
  assert.equal(t2.render().syncError, null);
  t1.unmount(); t2.unmount();
});

test('3: the notify function sends a win (and a missed appointment) once per row, whoever asks again', () => {
  const src = readFileSync('supabase/functions/notify/index.ts', 'utf8');
  assert.match(src, /appointment_missed: 'appointments', win: 'wins'/);
  assert.match(src, /if \(event !== 'finance_receipt'\) onceKey = event === 'finance_vote' \? `\$\{row\.id\}:\$\{row\.status\}` : row\.id;/);
});

test('4: an edit dropped at sign-out is never sent, even if the same account signs back in while it sleeps between retries', async () => {
  const h = familyHarness7();
  await signedIn(h);
  await h.runTimers();
  h.setOnline(false);
  h.render().update(win('w1'));
  await h.idle();
  h.io.refuse = (e: any) => (e.table === 'wins' ? 'TypeError: Network request failed' : null);
  h.setOnline(true);
  await h.idle(); await tick(); await h.idle();
  assert.equal(h.render().waitingToSend, 1);
  await h.render().signOut();
  await h.idle();
  h.io.refuse = null;
  await signedIn(h);
  await h.runTimers();
  await wait(2500);
  await settle(h);
  assert.deepEqual(h.families.fam.wins, []);
  assert.deepEqual(h.io.notified, []);
  h.unmount();
});
