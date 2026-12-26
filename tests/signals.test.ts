import { test } from 'node:test';
import assert from 'node:assert/strict';
import { awaitingReplySince, caseStatus, computeSignals, medianReplyHours } from '../src/lib/signals';
import { dayKey, addDays } from '../src/lib/dayKeys';
import type { CareMessage, FamilyState, Scopes } from '../src/types';

const NOW = new Date(2026, 8, 25, 12); // Friday
const ALL: Scopes = { money: true, meetings: true, appointments: true, meds: true, tests: true, plan: true, checkins: true, chat: true };
const NONE: Scopes = { money: false, meetings: false, appointments: false, meds: false, tests: false, plan: false, checkins: false, chat: false };

function family(over: Partial<FamilyState> = {}): FamilyState {
  const base: FamilyState = {
    stage: 'active', alignment: [], asks: [], pacts: [], signatures: [], scripts: [], treatmentPlans: [], trustSteps: [], progress: [], familyMeetings: [],
    moments: [], outreach: [], observations: [], naloxoneKits: [], training: [], outreachRotation: {}, radarShared: false, riskDates: [],
    locationSharing: [], locationRequests: [], locationCheckins: [], documents: [], releases: [],
    version: 1, familyName: 'Test', currentMemberId: 'mom', recoveryStartDay: '2026-06-01',
    members: [{ id: 'j', name: 'J', role: 'recovery', relation: 'Son', color: '#000' }, { id: 'mom', name: 'M', role: 'parent', relation: 'Mom', color: '#000' }],
    financeRules: { monthlyCap: 500, noCash: true, requireReceipt: true, approvalsNeeded: 1 }, financeRequests: [],
    meetingGoals: { j: 4 }, meetings: [0, 1, 2, 3].map((i) => ({ id: `m${i}`, memberId: 'j', type: 'AA' as const, name: 'x', date: dayKey(addDays(NOW, -(i % 4))), verification: 'self' as const })),
    appointments: [], medications: [{ id: 'med', memberId: 'j', name: 'X', dose: '', purpose: '', times: ['08:00'], shareWithFamily: true }],
    doseLogs: [1, 2, 3, 4, 5, 6, 7].map((i) => ({ medId: 'med', day: dayKey(addDays(NOW, -i)), time: '08:00', takenAt: '' })),
    chat: [], chatBlockedCount: 0, boundaries: [], goals: [], relapsePlan: { warningSigns: [], steps: [], whatWeWillNotDo: [] },
    agenda: [], wins: [], checkIns: [{ id: 'c', memberId: 'j', day: dayKey(addDays(NOW, -1)), mood: 4, stress: 2, craving: 1, selfCare: [] }],
    careTeam: [], drugTests: [], letters: [], conversations: [], coach: [],
  };
  return { ...base, ...over };
}
const run = (f: FamilyState, scopes = ALL, messages: CareMessage[] = []) => computeSignals({ family: f, scopes, tasks: [], messages, orgId: 'o', now: NOW });

test('a family doing well is green', () => {
  const s = run(family());
  assert.equal(caseStatus(s), 'green', JSON.stringify(s));
});

test('missed appointment and high craving are red', () => {
  const s = run(family({
    appointments: [{ id: 'a', memberId: 'j', kind: 'IOP', title: 'IOP', provider: '', at: addDays(NOW, -2).toISOString(), status: 'missed' }],
    checkIns: [{ id: 'c', memberId: 'j', day: dayKey(addDays(NOW, -1)), mood: 2, stress: 8, craving: 9, selfCare: [] }],
  }));
  assert.equal(caseStatus(s), 'red');
  assert.ok(s.some((x) => x.key === 'missedAppointment'));
  assert.ok(s.some((x) => x.key === 'highCraving'));
});

test('med adherence thresholds', () => {
  const four = family({ doseLogs: [1, 2, 3, 4].map((i) => ({ medId: 'med', day: dayKey(addDays(NOW, -i)), time: '08:00', takenAt: '' })) });
  assert.ok(run(four).some((x) => x.key === 'medsLow'));
  const six = family({ doseLogs: [1, 2, 3, 4, 5].map((i) => ({ medId: 'med', day: dayKey(addDays(NOW, -i)), time: '08:00', takenAt: '' })) });
  assert.ok(run(six).some((x) => x.key === 'medsSlipping'));
});

test('signals respect what the family chose to share', () => {
  const risky = family({ checkIns: [], appointments: [{ id: 'a', memberId: 'j', kind: 'IOP', title: 'IOP', provider: '', at: addDays(NOW, -1).toISOString(), status: 'missed' }] });
  assert.deepEqual(run(risky, NONE), []);
});

test('reply accountability', () => {
  const h = (n: number) => new Date(NOW.getTime() - n * 3600e3).toISOString();
  const thread: CareMessage[] = [
    { id: '1', familyId: 'f', orgId: 'o', senderMemberId: 'mom', text: 'a', at: h(40) },
    { id: '2', familyId: 'f', orgId: 'o', senderStaffId: 's', text: 'b', at: h(36) },
    { id: '3', familyId: 'f', orgId: 'o', senderMemberId: 'mom', text: 'c', at: h(20) },
    { id: '4', familyId: 'f', orgId: 'o', senderMemberId: 'mom', text: 'd', at: h(18) },
  ];
  assert.equal(medianReplyHours(thread), 4);
  assert.equal(awaitingReplySince(thread), new Date(h(20)).getTime());
  assert.ok(run(family(), ALL, thread).some((x) => x.key === 'awaitingReply'));
});

test('unanswered urgent SOS message is high priority', () => {
  const at = new Date(NOW.getTime() - 3600e3).toISOString();
  const s = run(family(), ALL, [{ id: 'u', familyId: 'f', orgId: 'o', senderMemberId: 'mom', text: 'help', at, urgent: true }]);
  assert.equal(caseStatus(s), 'red');
  assert.ok(s.some((x) => x.key === 'urgentMessage'));
  const answered = run(family(), ALL, [
    { id: 'u', familyId: 'f', orgId: 'o', senderMemberId: 'mom', text: 'help', at, urgent: true },
    { id: 'r', familyId: 'f', orgId: 'o', senderStaffId: 's', text: 'here', at: NOW.toISOString() },
  ]);
  assert.ok(!answered.some((x) => x.key === 'urgentMessage'));
});

import { milestone } from '../src/lib/milestone';
test('milestone counts to whole years', () => {
  assert.deepEqual(milestone(0), { prev: 0, next: 365 });
  assert.deepEqual(milestone(94), { prev: 0, next: 365 });
  assert.deepEqual(milestone(365), { prev: 365, next: 730 });
  assert.deepEqual(milestone(800), { prev: 730, next: 1095 });
});

test('a positive drug test in the last two weeks is red', () => {
  const f = family({ drugTests: [{ id: 't', memberId: 'j', day: dayKey(addDays(NOW, -3)), kind: 'urine', source: 'program', result: 'positive', substances: ['fentanyl'], observed: true, createdAt: '' }] });
  const s = run(f);
  assert.equal(caseStatus(s), 'red');
  assert.equal(s[0].key, 'positiveTest');
  assert.equal(s[0].params?.substances, 'fentanyl');
  assert.ok(!run(f, { ...ALL, tests: false }).some((x) => x.key === 'positiveTest'), 'hidden without the tests scope');
});

test('an old positive test or a negative one does not flag', () => {
  const f = family({ drugTests: [
    { id: 'a', memberId: 'j', day: dayKey(addDays(NOW, -20)), kind: 'urine', source: 'lab', result: 'positive', substances: ['cocaine'], observed: true, createdAt: '' },
    { id: 'b', memberId: 'j', day: dayKey(addDays(NOW, -2)), kind: 'urine', source: 'lab', result: 'negative', substances: [], observed: true, createdAt: '' },
  ] });
  assert.equal(caseStatus(run(f)), 'green');
});

// Year-end audit: a recovery member with no account can't log a check-in, so "never checked in" kept the family yellow.
test('never checked in: only someone with an account who could have', () => {
  const none = (userId?: string) => family({
    checkIns: [],
    members: [{ id: 'j', name: 'J', role: 'recovery', relation: 'Son', color: '#000', userId }, { id: 'mom', name: 'M', role: 'parent', relation: 'Mom', color: '#000', userId: 'u-mom' }],
  });
  assert.ok(run(none('u-j')).some((x) => x.key === 'neverCheckedIn'));
  const placeholder = run(none());
  assert.ok(!placeholder.some((x) => x.key === 'neverCheckedIn'));
  assert.equal(caseStatus(placeholder), 'green', JSON.stringify(placeholder));
});

// 7.0 (the coaching playbook): Insights no longer rate readiness, so no signal is raised from one, not even from a read
// stored before the change that still says "open".
test('no readiness window signal, whatever an older stored read says', () => {
  const insights = [{ id: 'i', createdAt: new Date(NOW.getTime() - 864e5).toISOString(), trigger: 't', data: { window: { state: 'open' } } }] as unknown as FamilyState['insights'];
  assert.ok(!run(family({ insights, insightsEnabled: true })).some((x) => x.key === 'windowOpen'));
  assert.ok(!run(family({ insights, insightsEnabled: false })).some((x) => x.key === 'windowOpen'));
});

test('records from a later week cannot hide a meeting shortfall or flag an appointment as missed today', () => {
  const future = addDays(NOW, 7);
  const meetings = family().meetings.map((m) => ({ ...m, date: dayKey(future) }));
  const appointments = [{ id: 'a', memberId: 'j', kind: 'IOP' as const, title: 'IOP', provider: '', at: future.toISOString(), status: 'missed' as const }];
  const signals = run(family({ meetings, appointments }));
  assert.deepEqual(signals.map((s) => s.key), ['meetingsBehind']);
});

test('future rows cannot raise alerts or mask a gap in check-ins', () => {
  const tomorrow = dayKey(addDays(NOW, 1));
  const last = dayKey(addDays(NOW, -5));
  const check = { id: 'c', memberId: 'j', day: last, mood: 2, stress: 8, craving: 2, selfCare: [] };
  const s = run(family({
    checkIns: [check, { ...check, id: 'future', day: tomorrow, craving: 9 }],
    drugTests: [{ id: 't', memberId: 'j', day: tomorrow, kind: 'urine', result: 'positive', source: 'home', observed: false, substances: [], createdAt: NOW.toISOString() }],
    wins: [{ id: 'w', memberId: 'j', at: addDays(NOW, 1).toISOString(), text: 'Win', cheers: [] }],
  }));
  assert.deepEqual(s.map((signal) => signal.key), ['noCheckIn']);
  assert.equal(s[0].params?.days, 5);
});
