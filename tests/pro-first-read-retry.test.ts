// Round 83: when the first Pro Hub read failed, nothing read again but the minute poll: the debounced reload (coming
// back to the app, a reconnect, a screen's poll) returned early while there was no caseload yet.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { proStoreHarness } from './helpers/proStore';

const practice = () => ({ version: 1, org: { id: 'o1' }, meId: 's1', staff: [], tasks: [], messages: [], sessions: [], notes: [], access: [], assistant: [],
  cases: [{ link: { id: 'l1', familyId: 'f1', guidance: '' }, family: {} }] });
const runTimers = async (h: ReturnType<typeof proStoreHarness>) => {
  const due = [...h.timers.values()];
  h.timers.clear();
  for (const fn of due) await fn();
  await h.flush();
};

for (const how of ['foreground', 'poll'] as const) {
  test(`round 83: after a failed first read, ${how === 'foreground' ? 'coming back to the app' : "a screen's poll"} reads the caseload again`, async () => {
    const h = proStoreHarness();
    let reads = 0;
    h.io.load = async () => { reads++; throw new Error('Failed to fetch'); };
    h.render(); await h.flush();
    assert.equal(h.value.pro, null);
    assert.ok(h.value.error, 'the failed read says so');
    assert.equal(reads, 1);
    h.io.load = async () => { reads++; return practice(); };
    if (how === 'foreground') h.foreground(); else h.value.poll();
    await runTimers(h);
    assert.equal(reads, 2, 'read again');
    assert.equal(h.value.pro?.cases[0].link.familyId, 'f1');
    assert.equal(h.value.error, null);
  });
}

test('round 83: with no caseload, a reload while the first read still runs waits for it instead of stacking', async () => {
  const h = proStoreHarness();
  let reads = 0;
  let release!: () => void;
  h.io.load = () => { reads++; return new Promise((_r, reject) => { release = () => reject(new Error('Failed to fetch')); }); };
  h.render(); await h.flush();
  h.foreground();
  await runTimers(h);
  assert.equal(reads, 1, 'no second read on top of the first');
  h.io.load = async () => { reads++; return practice(); };
  release();
  await h.flush();
  await runTimers(h);
  assert.equal(reads, 2, 'read once more after it ended');
  assert.equal(h.value.pro?.cases[0].link.familyId, 'f1');
});

test('round 83: refresh() is a read the person asks for, and it can fail', async () => {
  const h = proStoreHarness();
  h.io.load = async () => { throw new Error('Failed to fetch'); };
  h.render(); await h.flush();
  assert.equal(typeof h.value.refresh, 'function');
  await assert.rejects(h.value.refresh());
  h.io.load = async () => practice();
  await h.value.refresh();
  await h.flush();
  assert.equal(h.value.pro?.cases[0].link.familyId, 'f1');
});
