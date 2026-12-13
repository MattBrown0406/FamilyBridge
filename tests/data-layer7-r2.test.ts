import assert from 'node:assert/strict';
import { test } from 'node:test';
import { onlineManager } from '@tanstack/react-query';
import * as careMap from '../src/store/careMap';
import { baseFamily, familyHarness7, newDisk, tick, win, type Harness7 } from './helpers/familyHarness7';
import { loadModule } from './helpers/module';

// 7.0 data layer, second audit of release/7.0: kept edits from before vs. new ones on the phone's copy (no deadlock),
// a retry after a lost answer, unique-key collisions, meeting deletes, server timeouts, and signing out with edits waiting.

const signedIn = async (h: Harness7, uid = 'u1') => {
  h.io.nextUid = uid;
  await h.render().signIn('a@example.test', 'pw');
  await h.idle();
};
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const settle = async (h: Harness7, rounds = 5) => { for (let i = 0; i < rounds; i++) { await h.idle(); await h.runTimers(); await tick(); } };
const dates = { '@/lib/dates': { dayKey: () => '2026-11-30' }, '@/store/careMap': careMap };

test.beforeEach(() => onlineManager.setOnline(true));

/** Opened again offline with a win kept from before, the phone's copy on screen. */
async function reopenedWithKeptEdit() {
  const disk = newDisk();
  const first = familyHarness7({ disk });
  await signedIn(first);
  await first.runTimers();
  first.setOnline(false);
  first.render().update(win('w1'));
  await first.idle();
  await first.persisted();
  first.unmount();
  const again = familyHarness7({ disk, session: { user: { id: 'u1' }, access_token: 't-u1' }, families: first.families });
  again.setOnline(false);
  again.render();
  await again.idle();
  await again.runTimers();
  return { again, families: first.families };
}

test('1: a kept edit from before and a new one made on the phone\'s copy are both sent on reconnect (no deadlock)', async () => {
  const { again, families } = await reopenedWithKeptEdit();
  assert.equal(again.render().syncError, 'common:offlineCopy');
  again.render().update(win('w2'));
  await again.idle();
  assert.equal(again.render().waitingToSend, 2);
  again.setOnline(true);
  await settle(again);
  const v = again.render();
  assert.deepEqual(again.io.pushes, ['insert:wins:w1', 'insert:wins:w2'], 'in order');
  assert.deepEqual(families.fam.wins.map((w: any) => w.id), ['w1', 'w2']);
  assert.equal(v.waitingToSend, 0);
  assert.equal(v.syncError, null, 'the family was read from the server: no "phone\'s copy" note');
  assert.deepEqual(v.state.wins.map((w: any) => w.id), ['w1', 'w2']);
  again.unmount();
});

test('1: in that state, Retry (refresh) and an edit made online both finish', async () => {
  const { again, families } = await reopenedWithKeptEdit();
  again.render().update(win('w2'));
  await again.idle();
  // The connection is back but NetInfo hasn't said so yet; the person pulls to refresh.
  again.io.online = true;
  const refreshed = Promise.race([again.render().refresh().then(() => 'done'), wait(20_000).then(() => 'stuck')]);
  await settle(again);
  assert.equal(await refreshed, 'done');
  // An edit made now saves and answers.
  const answered = await Promise.race([again.render().save(win('w3')), wait(5_000).then(() => 'stuck')]);
  await settle(again);
  assert.equal(answered, null);
  assert.deepEqual(families.fam.wins.map((w: any) => w.id), ['w1', 'w2', 'w3']);
  assert.equal(again.render().waitingToSend, 0);
  assert.deepEqual(again.render().state.wins.map((w: any) => w.id), ['w1', 'w2', 'w3']);
  again.unmount();
});

test('2: a kept goal tick whose answer was lost (it landed) is saved on the retry, not reported as refused', async () => {
  const fam = baseFamily();
  fam.goals = [{ id: 'g1', ownerId: 'family', title: 'Plan', why: '', steps: [{ text: 'a', done: false }, { text: 'b', done: false }] }];
  const h = familyHarness7({ families: { fam } });
  await signedIn(h);
  await h.runTimers();
  h.setOnline(false);
  h.render().update((s: any) => ({ ...s, goals: s.goals.map((g: any) => ({ ...g, steps: g.steps.map((st: any, j: number) => (j === 0 ? { ...st, done: true } : st)) })) }));
  await h.idle();
  let first = true;
  h.io.refuse = (e: any) => {
    if (e.table === 'goals' && e.op === 'update' && first) {
      first = false;
      fam.goals[0].steps = structuredClone(e.value.steps); // landed; the answer is lost on the way back
      return 'TypeError: Network request failed';
    }
    return null;
  };
  h.setOnline(true);
  await settle(h, 3);
  await wait(1300);
  await settle(h);
  const v = h.render();
  assert.equal(v.syncError, null);
  assert.deepEqual(v.state.goals[0].steps.map((x: any) => x.done), [true, false]);
  assert.equal(v.waitingToSend, 0);
  h.unmount();
});

test('2: a kept appointment deletion whose answer was lost is saved on the retry (the row is already gone)', async () => {
  const fam = baseFamily();
  fam.appointments = [{ id: 'a1', memberId: 'm1', kind: 'therapy', title: 'Therapy', provider: 'Dr K', at: '2026-12-02T15:00:00.000Z', status: 'scheduled' }];
  const h = familyHarness7({ families: { fam } });
  await signedIn(h);
  await h.runTimers();
  h.setOnline(false);
  h.render().update((s: any) => ({ ...s, appointments: [] }));
  await h.idle();
  let first = true;
  h.io.refuse = (e: any) => {
    if (e.table === 'appointments' && e.op === 'delete' && first) {
      first = false;
      fam.appointments = [];
      return 'TypeError: Network request failed';
    }
    return null;
  };
  h.setOnline(true);
  await settle(h, 3);
  await wait(1300);
  await settle(h);
  const v = h.render();
  assert.equal(v.syncError, null);
  assert.deepEqual(v.state.appointments, []);
  h.unmount();
});

test('2: on a retry, a guarded update that really was overtaken is still refused', async () => {
  const sync = loadModule('src/store/sync.ts', dates);
  const g = { id: 'g1', ownerId: 'family', title: 'Plan', why: '', steps: [{ text: 'a', done: false }] };
  const s = { ...baseFamily(), goals: [g] };
  const next = { ...s, goals: [{ ...g, steps: [{ text: 'a', done: true }] }] };
  const chain = (data: any) => { const c: any = { eq: () => c, select: () => c, maybeSingle: async () => ({ data, error: null }), then: (r: any) => r({ error: null, data: [] }) }; return c; };
  const sb = { from: () => ({ update: () => chain(null), select: () => chain({ id: 'g1', steps: [{ done: false, text: 'a' }, { done: true, text: 'b' }] }) }) };
  const res = await sync.pushDiff(sb, s, next, { retry: true });
  assert.deepEqual(res.errors, ['not saved: no goals row was changed']);
  const landed = { from: () => ({ update: () => chain(null), select: () => chain({ id: 'g1', steps: [{ done: true, text: 'a' }] }) }) };
  assert.deepEqual((await sync.pushDiff(landed, s, next, { retry: true })).errors, [], 'jsonb hands keys back in its own order: same data');
});

test('3: a kept check-in colliding with another phone\'s check-in for the day is refused, not taken as saved', async () => {
  const sync = loadModule('src/store/sync.ts', dates);
  const s = baseFamily();
  const next = { ...s, checkIns: [{ id: 'c-phone', memberId: 'm1', day: '2026-11-30', mood: 2, stress: 8, selfCare: [], note: 'hard day' }] };
  const insertAnswer = (error: any) => ({ from: () => ({ insert: () => Promise.resolve({ error }) }) });
  const other = await sync.pushDiff(insertAnswer({ code: '23505', message: 'duplicate key value violates unique constraint "check_ins_member_id_day_key"', details: 'Key (member_id, day)=(m1, 2026-11-30) already exists.' }), s, next, { retry: true });
  assert.equal(other.errors.length, 1);
  const own = await sync.pushDiff(insertAnswer({ code: '23505', message: 'duplicate key value violates unique constraint "check_ins_pkey"', details: 'Key (id)=(c-phone) already exists.' }), s, next, { retry: true });
  assert.deepEqual(own.errors, [], 'its own id: it landed before');
});

test('4: deleting a meeting with no location check-ins may wait offline (an unchanged list is no change)', () => {
  const features = loadModule('src/data/features/index.ts', dates);
  const wq = loadModule('src/data/writeQueue.ts', { '@/data/features': features, '@/data/queryClient': { appQueryClient: () => null } });
  const m = { id: 'mt1', memberId: 'm1', type: 'aa', name: 'x', date: '2026-11-30', verification: 'self' };
  const s = { ...baseFamily(), meetings: [m] };
  const next = { ...s, meetings: [], locationCheckins: s.locationCheckins.filter(() => true) };
  assert.deepEqual(wq.changedKeys(s, next), ['meetings']);
  assert.equal(wq.mayWait(s, next), true);
  assert.equal(wq.touchesKeptLists(s, { ...s, locationCheckins: [{ id: 'l1' }] }), false);
  // meetings.tsx builds a new (equal) locationCheckins list on every delete: that is no change.
  const src = require('node:fs').readFileSync('app/tools/meetings.tsx', 'utf8') as string;
  assert.match(src, /locationCheckins: s\.locationCheckins\.filter\(\(c\) => c\.meetingLogId !== m\.id\)/);
});

test('5: only the connection\'s failures are retried; a server that answered with a timeout did answer', () => {
  const fd = loadModule('src/data/familyData.ts', { '@/data/familyCache': {}, '@/data/features': {}, '@/data/online': {}, '@/data/writeQueue': {} });
  for (const m of ['TypeError: Network request failed', 'Failed to fetch', 'fetch failed: The Internet connection appears to be offline.', 'The request timed out.', 'Load failed', 'Network request failed: the read took too long', 'The network connection was lost.']) assert.equal(fd.isNetworkFailure(m), true, m);
  for (const m of ['canceling statement due to statement timeout', 'new row violates row-level security policy', 'not saved: no goals row was changed', 'Request timeout from upstream (504)']) assert.equal(fd.isNetworkFailure(m), false, m);
});

test('6: signing out with edits waiting asks first, naming how many, and says they will be lost', async () => {
  const asked: any[] = [];
  const guard = loadModule('src/components/signOutGuard.ts', {
    'react-native': { Platform: { OS: 'ios' }, Alert: { alert: (q: string, _m: any, buttons: any[]) => { asked.push({ q, buttons: buttons.map((b) => b.text) }); buttons[0].onPress(); } } },
    '@/i18n': { __esModule: true, default: { t: (k: string, o?: any) => (o ? `${k}:${o.count}` : k) } },
  });
  assert.equal(await guard.confirmSignOut(0), true, 'nothing waiting: no question');
  assert.equal(asked.length, 0);
  assert.equal(await guard.confirmSignOut(2), false, 'staying signed in keeps them');
  assert.deepEqual(asked, [{ q: 'common:signOutWaiting.question:2', buttons: ['common:signOutWaiting.stay', 'common:signOutWaiting.signOut'] }]);
  const en = JSON.parse(require('node:fs').readFileSync('src/locales/en/common.json', 'utf8')).signOutWaiting;
  const es = JSON.parse(require('node:fs').readFileSync('src/locales/es/common.json', 'utf8')).signOutWaiting;
  assert.match(en.question_other, /haven't been sent/);
  assert.match(en.question_other, /will be lost/);
  assert.match(es.question_other, /se perderán/);
  for (const f of ['app/tools/family.tsx', 'app/offline.tsx', 'src/components/WebSignOut.tsx']) assert.match(require('node:fs').readFileSync(f, 'utf8'), /confirmSignOut\(waitingToSend\)/, f);
});

for (const op of ['update', 'delete']) {
  test(`a queued appointment ${op} cannot undo a check-in made on another phone`, async () => {
    const fam = baseFamily();
    fam.appointments = [{ id: 'a1', memberId: 'm1', kind: 'therapy', title: 'Visit', provider: '', at: '2026-11-01T10:00:00Z', status: 'upcoming' }];
    const h = familyHarness7({ families: { fam } });
    try {
      await signedIn(h);
      await h.runTimers();
      h.setOnline(false);
      h.render().update((s: any) => ({ ...s, appointments: op === 'delete' ? [] : [{ ...s.appointments[0], status: 'missed' }] }));
      await h.idle();
      fam.appointments[0].status = 'attended';
      h.setOnline(true);
      await settle(h);
      assert.equal(fam.appointments[0]?.status, 'attended');
      assert.equal(h.render().state.appointments[0]?.status, 'attended');
      assert.equal(h.render().waitingToSend, 0);
      assert.deepEqual(h.io.notified, []);
    } finally { h.unmount(); }
  });
}

test('losing the connection during verification of a queued check-in keeps the error retryable', async () => {
  const { pushDiff } = loadModule('src/store/sync.ts', dates);
  const a = { id: 'a', memberId: 'm1', status: 'upcoming', at: '2026-11-01T10:00:00Z' };
  const s = { ...baseFamily(), appointments: [a] };
  const next = { ...s, appointments: [{ ...a, status: 'missed' }] };
  const chain: any = {
    eq: () => chain, select: () => chain, update: () => chain,
    then: (resolve: any) => resolve({ data: [], error: null }),
    maybeSingle: async () => ({ data: null, error: { message: 'Network request failed' } }),
  };
  const res = await pushDiff({ from: () => chain }, s, next, { retry: true });
  assert.deepEqual(res.errors, ['Network request failed']);
  assert.deepEqual(res.events, []);
});
