import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadModule } from './helpers/module';

const dayKeys = loadModule('src/lib/dayKeys.ts', {});
const daysBetween = (a: Date, b: Date) => Math.round((dayKeys.parseDay(dayKeys.dayKey(b)).getTime() - dayKeys.parseDay(dayKeys.dayKey(a)).getTime()) / 864e5);
const dates = { ...dayKeys, daysBetween };
const recoveryDays = loadModule('src/lib/recoveryDays.ts', { '@/lib/dates': dates });
const T = loadModule('src/lib/together.ts', { '@/lib/dates': dates, '@/lib/recoveryDays': recoveryDays });

const NOW = new Date(2026, 8, 29, 12);
const member = (id: string, role = 'parent', extra: Record<string, unknown> = {}) => ({ id, name: id, role, relation: '', color: '#000', userId: `u-${id}`, ...extra });
function family(over: Record<string, unknown> = {}): any {
  return {
    version: 1, familyName: 'T', currentMemberId: 'mom', recoveryStartDay: '2026-07-01',
    members: [member('son', 'recovery'), member('mom'), member('dad'), member('sis', 'sibling')],
    financeRules: { monthlyCap: 0, noCash: true, requireReceipt: false, approvalsNeeded: 1 }, financeRequests: [], meetingGoals: {}, meetings: [], appointments: [],
    medications: [], doseLogs: [], chat: [], chatBlockedCount: 0, boundaries: [], goals: [], relapsePlan: { warningSigns: [], steps: [], whatWeWillNotDo: [] },
    agenda: [], wins: [], checkIns: [], careTeam: [], drugTests: [], letters: [], conversations: [], coach: [],
    ...T.emptyTogether(),
    ...over,
  };
}
const answer = (memberId: string, answers: Record<string, number>, round = '2026-09') => ({ id: `${memberId}-${round}`, memberId, round, answers, need: '', shareNeed: false, updatedAt: '' });

test('together: nothing is shown until three people have answered (as on the server), and it never says who', () => {
  const s = family({ alignment: [answer('mom', { money: 4 }), answer('dad', { money: 5 })] });
  const [r] = T.mapFromResponses(s.alignment, s.members);
  assert.equal(r.respondents, 2);
  assert.deepEqual(r.counts, {});
  assert.deepEqual(r.needs, []);
  const three = T.mapFromResponses([...s.alignment, answer('sis', { money: 5 })], s.members)[0];
  assert.deepEqual(three.counts.money, [0, 0, 0, 1, 2]);
  assert.ok(!JSON.stringify(three).includes('mom') && !JSON.stringify(three).includes('dad') && !JSON.stringify(three).includes('sis'));
});

test('together: removed members and pending joiners do not count', () => {
  const members = [...family().members, member('ex', 'parent', { left: true }), member('new', 'parent', { status: 'pending' })];
  const rs = [answer('mom', { money: 4 }), answer('ex', { money: 1 }), answer('new', { money: 1 })];
  assert.equal(T.mapFromResponses(rs, members)[0].respondents, 1);
});

test('together: alignment score is how close answers are on what to do', () => {
  const r = T.mapFromResponses([answer('mom', { money: 4, home: 5, united: 1 }), answer('dad', { money: 4, home: 2, united: 5 }), answer('sis', { money: 4, home: 5, united: 3 })], family().members)[0];
  const res = T.analyzeRound(r, 'active');
  // money: same answer (100%), home: 3 apart (25%) — "united" is a feeling, not part of the score.
  assert.equal(res.score, Math.round(((1 + 0.25) / 2) * 100));
  assert.equal(res.topics.find((x: any) => x.key === 'home').status, 'apart');
  assert.equal(T.splitTopic(res).key, 'home');
});

test('together: the pact is signed only at its current version', () => {
  const s = family({ pacts: [{ id: 'p', version: 3, body: {}, updatedAt: '' }], signatures: [{ id: 'a', memberId: 'mom', version: 3, signedAt: '' }, { id: 'b', memberId: 'dad', version: 2, signedAt: '' }] });
  assert.equal(T.hasSignedLatest(s, 'mom'), true);
  assert.equal(T.hasSignedLatest(s, 'dad'), false);
  assert.deepEqual(T.signers(s).map((m: any) => m.id), ['son', 'mom', 'dad', 'sis']);
});

test('together: one voice counts asks answered the way the family agreed (not help requests)', () => {
  const at = (d: number) => new Date(NOW.getTime() - d * 864e5).toISOString();
  const s = family({ asks: [
    { id: '1', memberId: 'mom', kind: 'money', note: '', response: 'holding', createdAt: at(1) },
    { id: '2', memberId: 'dad', kind: 'ride', note: '', response: 'yes', createdAt: at(2) },
    { id: '3', memberId: 'dad', kind: 'money', note: '', response: 'family', createdAt: at(3) },
    { id: '4', memberId: 'son', kind: 'help', note: '', response: 'family', createdAt: at(1) },
    { id: '5', memberId: 'mom', kind: 'money', note: '', response: 'holding', createdAt: at(20) },
  ] });
  assert.deepEqual(T.oneVoice(T.asksSince(s, 7, NOW)), { total: 3, together: 2 });
  assert.equal(T.helpRequest(s, NOW).id, '4');
});

test('together: the week\'s lesson follows the calendar but waits for a lesson nobody has done', () => {
  const started = new Date(NOW.getTime() - 22 * 864e5).toISOString(); // week 4
  assert.equal(T.lessonOfWeek(family({ programStartedAt: started }), NOW), 'a1');
  const progress = ['a1', 'a2', 'a3', 'a4', 'a5'].map((lesson) => ({ memberId: 'mom', lesson, doneAt: '' }));
  assert.equal(T.lessonOfWeek(family({ programStartedAt: started, progress }), NOW), 'a4');
  assert.equal(T.lessonOfWeek(family({ stage: 'recovery' }), NOW), 'r1');
  assert.equal(T.lessonOpen('active', 'a3', false), true);
  assert.equal(T.lessonOpen('active', 'a4', false), false);
});

test('together: trust progress counts days from the saved start day; burnout needs repeated high stress', () => {
  const day = dayKeys.dayKey(new Date(NOW.getTime() - 45 * 864e5));
  // A family from before stage-first onboarding reads "still using" by default but has a saved day: it counts.
  const s = family({ stage: 'active', recoveryStartDay: day, recoveryStartSaved: day });
  assert.equal(T.trustProgress({ days: 90 }, s, NOW), 0.5);
  assert.equal(T.trustProgress({}, s, NOW), null);
  // No saved day (the loaded copy only shows a default): nothing is counted, whatever the stage.
  for (const stage of ['active', 'recovery']) assert.equal(T.trustProgress({ days: 90 }, family({ stage, recoveryStartDay: day, recoveryStartSaved: null }), NOW), 0);
  const ci = (day: string, stress: number) => ({ id: day, memberId: 'mom', day, mood: 3, stress, selfCare: [] });
  assert.equal(T.carryingALot(family({ checkIns: [ci('2026-09-28', 9), ci('2026-09-27', 7), ci('2026-09-26', 2)] }), 'mom'), false);
  assert.equal(T.carryingALot(family({ checkIns: [ci('2026-09-28', 9), ci('2026-09-27', 7), ci('2026-09-26', 7)] }), 'mom'), true);
  // The scale is 0-10 (default 3): moderate stress, however steady, is not "carrying a lot".
  assert.equal(T.carryingALot(family({ checkIns: [ci('2026-09-28', 6), ci('2026-09-27', 5), ci('2026-09-26', 4), ci('2026-09-25', 6)] }), 'mom'), false);
});
