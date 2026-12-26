import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadModule } from './helpers/module';
import { baseFamily } from './helpers/familyHarness7';
import { moneyTimeline } from '../src/lib/moneyTimeline';
import { sharingPreview } from '../src/lib/sharingPreview';
import { ALL_SCOPES, NOTHING_SHARED } from '../src/lib/chatRelease';
import { slotTaken, visitDate } from '../src/lib/visitDates';
import type { reviewChanges as reviewType } from '../src/data/editReview';

const daily = loadModule('src/data/features/daily.ts', { '@/lib/dates': {} });
const { reviewChanges }: { reviewChanges: typeof reviewType } = loadModule('src/data/editReview.ts', {
  '@/data/features': { featureForKey: (k: string) => daily.DAILY_FEATURES.find((f: any) => f.specs[k]) },
  '@/data/queryClient': {}, '@/data/writeQueue': {},
});

test('monthly visits recover the original day after a short month and weekly visits keep the local hour', () => {
  const start = new Date(2028, 0, 31, 11, 15);
  assert.equal(visitDate(start, 'monthly', 1).getDate(), 29);
  assert.equal(visitDate(start, 'monthly', 2).getDate(), 31);
  assert.equal(visitDate(start, 'weekly', 8).getHours(), 11);
  assert.equal(visitDate(start, 'biweekly', 4).getTime(), visitDate(start, 'weekly', 8).getTime());
  assert.equal(start.getMonth(), 0);
});

test('rescheduling detects the next recurring visit at the same minute, only for this person', () => {
  const at = new Date(2028, 4, 1, 10, 0, 30);
  const a: any = { id: 'a', memberId: 'a', status: 'upcoming', at: at.toISOString() };
  const b = { ...a, id: 'b', at: visitDate(at, 'weekly', 1).toISOString() };
  const proposed = new Date(Date.parse(b.at) - 10000);
  assert.equal(slotTaken([a, b], a, proposed), true);
  assert.equal(slotTaken([{ ...b, memberId: 'b' }], a, proposed), false);
  assert.equal(slotTaken([{ ...b, status: 'rescheduled' }], a, proposed), false);
});

test('conflict choices only replay the changed fields, keep other rows and never restore deletions', () => {
  const state = baseFamily();
  const before = { id: 'a', title: 'Goal', why: 'Old', steps: [] };
  const after = { ...before, why: 'Mine' };
  const current = { ...before, title: 'Recent' };
  const edit: any = { familyId: 'fam', prev: { goals: [before] }, next: { goals: [after] } };
  state.goals = [current, { ...before, id: 'b' }];
  const review = reviewChanges(state, edit);
  assert.equal(review.result.goals[0].title, 'Recent');
  assert.equal(review.result.goals[0].why, 'Mine');
  assert.equal(review.result.goals[1], state.goals[1]);
  assert.equal(reviewChanges(state, { ...edit, familyId: 'elsewhere' }).blocked, true);
  assert.equal(reviewChanges(state, { ...edit, next: { goals: [] } as any }).blocked, true);
  state.goals = [];
  assert.equal(reviewChanges(state, edit).blocked, true);
});

test('the preview isolates private medication and releases by practice and by connection date', () => {
  const s = baseFamily();
  s.medications = [{ id: 'med', memberId: 'm1', shareWithFamily: true }, { id: 'private', memberId: 'm1', shareWithFamily: false }];
  s.doseLogs = [{ medId: 'med' }, { medId: 'private' }];
  s.chat = [{ memberId: 'm1', at: '2026-02-01' }, { memberId: 'm1', at: '2026-06-01' }];
  s.documents = [{ audience: 'mine', uploadedBy: 'm1' }, { audience: 'family', sharePro: true }];
  s.chatReleases = [{ orgId: 'one', memberId: 'm1', answer: 'signed', answeredAt: '2026-05-01' }];
  const p = sharingPreview(s, 'one', NOTHING_SHARED, true, '2026-03-01');
  assert.equal(p.meds.length, 1);
  assert.equal(p.doses.length, 1);
  assert.equal(p.chat.length, 1);
  assert.equal(p.docs.length, 2);
  assert.equal(sharingPreview(s, 'two', ALL_SCOPES, true, '2026-03-01').meds.length, 0);
  assert.equal(sharingPreview(s, 'one', ALL_SCOPES, true, '2026-05-20').chat.length, 0);
  s.chatReleases[0].answer = 'declined';
  assert.equal(sharingPreview(s, 'one', ALL_SCOPES, false).meds.length, 0);
  assert.equal(sharingPreview(s, 'one', ALL_SCOPES, false).chat.length, 0);
  assert.equal(sharingPreview(s, 'two', NOTHING_SHARED, false).docs.length, 1);
  assert.equal(sharingPreview(s, 'two', NOTHING_SHARED, false, undefined, true).docs.length, 0);
});

test('timeline separates approval from payment and follows the live receipt decision', () => {
  const request: any = { status: 'pending', requesterId: 'q', votes: { a: 'yes' }, proofPath: 'bill' };
  const voters: any[] = [{ id: 'a' }, { id: 'b' }, { id: 'q' }];
  const timeline = () => moneyTimeline(request, voters, true);
  assert.deepEqual(timeline().people, ['b']);
  assert.equal(moneyTimeline(request, voters, true, request).next, 'blocker');
  Object.assign(request, { status: 'approved', receiptOwed: true });
  assert.equal(timeline().next, 'upload');
  request.receiptPath = 'receipt';
  assert.equal(timeline().next, 'checking');
  request.receiptCheck = { verdict: 'needs_review' };
  assert.equal(timeline().next, 'review');
  request.receiptRetakeAt = '2026-06-05';
  assert.equal(timeline().next, 'replace');
  request.receiptWaivedAt = '2026-06-06';
  assert.equal(timeline().next, 'done');
  assert.deepEqual(timeline().events.map((e) => e.key), ['asked', 'bill', 'yes', 'approved', 'sent', 'receipt_needs_review', 'retake', 'unlocked']);
});

test('the shared Expo transport redacts only the opted-in device, retaining the destination', async () => {
  let sent: any[] = [];
  const { sendPushMessages } = loadModule('supabase/functions/_shared/push.ts', {}, {
    fetch: async (_url: string, options: any) => {
      sent = JSON.parse(options.body);
      return { ok: true, json: async () => ({ data: sent.map(() => ({ status: 'ok' })) }) };
    },
  });
  const message = { title: 'Personal title', body: 'Personal details', data: { event: 'insight', id: 'id' } };
  await sendPushMessages([{ ...message, to: 'a', privateLocale: 'es' }, { ...message, to: 'b' }]);
  assert.equal(sent[0].title, 'FamilyBridge');
  assert.match(sent[0].body, /^Abre /);
  assert.deepEqual(sent[0].data, message.data);
  assert.equal(sent[1].body, message.body);
  assert.ok(!JSON.stringify(sent[0]).includes('Personal'));
});

test('offline review compares values even when the server returns goal fields in another order', () => {
  const state = baseFamily();
  const goal = { id: 'g', title: 'Goal', steps: [{ text: 'Call', done: false }] };
  state.goals = [{ title: 'Goal', id: 'g', steps: [{ done: false, text: 'Call' }] }];
  const edit: any = { familyId: 'fam', prev: { goals: [goal] }, next: { goals: [] } };
  const review = reviewChanges(state, edit);
  assert.equal(review.blocked, false);
  assert.deepEqual(review.result.goals, []);
  state.goals[0].steps[0].done = true;
  assert.equal(reviewChanges(state, edit).blocked, true);
});
