import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadModule } from './helpers/module';

// Round 46: two phones tick the same dose. dose_logs is insert-only with unique (med_id, day, time), so the second
// phone's insert met the unique key and the already-saved dose read as a failed save. Same for program_progress
// unique (member_id, lesson) and safety_training unique (member_id, kind).
const { pushDiff } = loadModule('src/store/sync.ts', { '@/lib/dates': { dayKey: () => '2026-11-02' }, '@/store/careMap': {} });
const KEYS = ['financeRequests', 'meetings', 'appointments', 'medications', 'doseLogs', 'chat', 'boundaries', 'goals', 'agenda', 'wins', 'checkIns', 'careTeam', 'drugTests', 'letters', 'conversations', 'alignment', 'asks', 'pacts', 'signatures', 'scripts', 'treatmentPlans', 'trustSteps', 'progress', 'familyMeetings', 'moments', 'outreach', 'observations', 'naloxoneKits', 'training'];
const empty = (): any => {
  const s: any = { familyId: 'f', familyName: 'F', members: [], meetingGoals: {}, financeRules: {}, relapsePlan: {}, outreachRotation: {}, riskDates: [], radarShared: false };
  for (const k of KEYS) s[k] = [];
  return s;
};
const sbAnswering = (answer: (table: string) => any) => ({ from: (table: string) => ({ insert: () => Promise.resolve(answer(table)) }) }) as any;
const dup = { error: { code: '23505', message: 'duplicate key value violates unique constraint' } };

test('round 46: a dose, lesson or training another phone already saved counts as saved', async () => {
  const next = {
    ...empty(),
    doseLogs: [{ medId: 'm1', day: '2026-11-01', time: '22:00', takenAt: '2026-11-01T22:05:00Z' }],
    progress: [{ memberId: 'me', lesson: 'a1', doneAt: '2026-11-01T10:00:00Z' }],
    training: [{ memberId: 'me', kind: 'naloxone', doneAt: '2026-11-01T10:00:00Z' }],
  };
  const r = await pushDiff(sbAnswering(() => dup), empty(), next);
  assert.equal(r.sent, 3);
  assert.deepEqual(r.errors, []);
});

test('round 46: any other refusal of those inserts, or a duplicate of a row with its own id, is still a failed save', async () => {
  const denied = { error: { code: '42501', message: 'new row violates row-level security policy' } };
  const doses = { ...empty(), doseLogs: [{ medId: 'm1', day: '2026-11-01', time: '22:00', takenAt: '2026-11-01T22:05:00Z' }] };
  assert.deepEqual((await pushDiff(sbAnswering(() => denied), empty(), doses)).errors, [denied.error.message]);
  const win = { ...empty(), wins: [{ id: 'w1', memberId: 'me', text: 'x', at: '2026-11-01T10:00:00Z', kind: 'other', reactions: {} }] };
  assert.deepEqual((await pushDiff(sbAnswering(() => dup), empty(), win)).errors, [dup.error.message]);
});
