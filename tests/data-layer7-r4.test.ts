import assert from 'node:assert/strict';
import { test } from 'node:test';
import { onlineManager } from '@tanstack/react-query';
import { familyHarness7, newDisk, tick, win, type Harness7 } from './helpers/familyHarness7';

// 7.0 data layer, fourth audit: while the phone's copy is on screen, the re-read timer, a reconnect and a save that got
// through each start a read only when none is running (a new one made the running one stale and threw it away: on a
// slow connection, a storm of whole-family reads that never showed), and such a read has a deadline.

test.beforeEach(() => onlineManager.setOnline(true));

/** Fire every store timer once (one round of the fake clock), without waiting for reads to end. */
const fireAll = async (h: Harness7) => { const cbs = [...h.timers.values()]; h.timers.clear(); for (const cb of cbs) void cb(); for (let i = 0; i < 30; i++) await tick(); };
const flush = async (h: Harness7) => { for (let i = 0; i < 40; i++) await tick(); h.render(); };

/** Opened again with NetInfo online and the first read failing at the connection: the phone's copy on screen. */
async function phoneCopy(): Promise<Harness7> {
  const disk = newDisk();
  const first = familyHarness7({ disk });
  first.io.nextUid = 'u1';
  await first.render().signIn('a@example.test', 'pw');
  await first.idle();
  await first.runTimers();
  await first.persisted();
  first.unmount();
  const h = familyHarness7({ disk, session: { user: { id: 'u1' }, access_token: 't-u1' }, families: first.families });
  h.io.online = false;
  await h.idle();
  assert.equal(h.render().syncError, 'common:offlineCopy');
  return h;
}

test('the re-read timer waits for a slow read instead of replacing it: one read, and it is shown', async () => {
  const h = await phoneCopy();
  h.io.online = true;
  const holds: (() => void)[] = [];
  h.io.loadHold = () => new Promise<void>((r) => holds.push(r));
  const before = h.io.loads;
  await fireAll(h); // 2 s: read starts (slow)
  await fireAll(h); // 4 s: one is running, no new read
  await fireAll(h); // 8 s: same
  assert.equal(h.io.loads - before, 1, 'one read, not one per tick');
  assert.equal(h.io.loadOpts.deadlineMs, 45_000, 'with the explicit read\'s deadline: a hung read can\'t hold the loop');
  h.io.loadHold = null;
  holds.splice(0).forEach((r) => r());
  await flush(h);
  assert.equal(h.render().syncError, null, 'the read that finished is shown');
  assert.equal(h.render().mode, 'synced');
  h.unmount();
});

test('a reconnect and a save that got through join the read already running (the 2 s timer doesn\'t kill it)', async () => {
  const h = await phoneCopy();
  h.io.online = true;
  const holds: (() => void)[] = [];
  h.io.loadHold = () => new Promise<void>((r) => holds.push(r));
  onlineManager.setOnline(false);
  onlineManager.setOnline(true); // reconnect: a read starts, and the timer is armed
  await flush(h);
  const before = h.io.loads;
  assert.ok(holds.length >= 1, 'the reconnect read is running');
  await fireAll(h); // the timer
  // A save that got through asks for a read too.
  assert.equal(await h.render().save(win('w1')), null);
  await flush(h);
  assert.equal(h.io.loads, before, 'no read on top of the running one');
  h.io.loadHold = null;
  holds.splice(0).forEach((r) => r());
  await flush(h);
  await h.idle();
  await h.runTimers();
  const v = h.render();
  assert.equal(v.syncError, null);
  assert.deepEqual(v.state.wins.map((w: any) => w.id), ['w1']);
  h.unmount();
});
