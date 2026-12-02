import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadModule, loadOutcomes7 } from './helpers/module';

const o = loadOutcomes7();

const members = [
  { id: 'm1', name: 'A', role: 'parent', relation: '', color: '' },
  { id: 'm2', name: 'B', role: 'spouse', relation: '', color: '' },
  { id: 'm3', name: 'C', role: 'sibling', relation: '', color: '' },
];
/** A month's combined map where everyone answered `spread` apart on every approach question (active stage). */
const round = (month: string, answers: number[]) => {
  const counts: Record<string, number[]> = {};
  for (const key of ['serious', 'money', 'home', 'rescue', 'askNow', 'talk']) {
    const c = [0, 0, 0, 0, 0];
    for (const a of answers) c[a - 1]++;
    counts[key] = c;
  }
  return { round: month, respondents: answers.length, counts, needs: [] };
};

test('alignment trend: a score per month with three or more answers, oldest first, and the change since the month before', () => {
  const s = { stage: 'active', alignment: [], members, alignmentMap: [round('2026-11', [4, 4, 5]), round('2026-09', [1, 3, 5]), round('2026-10', [2, 3, 4]), { round: '2026-08', respondents: 2, counts: {}, needs: [] }] };
  const t = o.alignmentTrend(s);
  assert.deepEqual(t.points.map((p: any) => p.round), ['2026-09', '2026-10', '2026-11']);
  assert.deepEqual(t.points.map((p: any) => p.score), [0, 50, 75]);
  assert.equal(t.latest.score, 75);
  assert.equal(t.previous.round, '2026-10');
  assert.equal(t.change, 25);
  assert.deepEqual(o.alignmentIn(t, '2026-10'), { score: 50, before: 0 });
  assert.deepEqual(o.alignmentIn(t, '2026-12'), { score: null, before: 75 });
  // No map (the person in recovery, or a practice the plan isn't shared with): no points.
  const none = o.alignmentTrend({ stage: 'active', alignment: [], members, alignmentMap: undefined });
  assert.deepEqual([none.points.length, none.latest, none.change], [0, null, null]);
});

test('alignment trend: the demo builds the map from everyone\'s answers', () => {
  const answers = (memberId: string, v: number) => ({ id: memberId, memberId, round: '2026-11', answers: { serious: v, money: v, home: v, rescue: v, askNow: v, talk: v }, need: '', shareNeed: false, updatedAt: '' });
  const t = o.alignmentTrend({ stage: 'active', members, alignment: [answers('m1', 3), answers('m2', 3), answers('m3', 4)] }, true);
  assert.equal(t.latest.score, 75);
});

test('lines held: held vs. not held over the last 30 days, the 30 before, and by month; future entries skipped', () => {
  const boundaries = [
    { log: [{ day: '2026-11-28', held: true }, { day: '2026-11-20', held: false }, { day: '2026-11-02', held: true }, { day: '2026-12-05', held: true }] },
    { log: [{ day: '2026-10-15', held: false }, { day: '2026-10-01', held: true }, { day: '2026-06-01', held: true }] },
    { log: [] },
    { log: 'broken' as any },
  ];
  const l = o.linesHeld(boundaries, '2026-11-30', 3);
  assert.deepEqual(l.total, { held: 4, broken: 2, rate: 4 / 6 });
  assert.deepEqual(l.recent, { held: 2, broken: 1, rate: 2 / 3 });
  // The 30 days before: Oct 2–31 (Oct 1 is older).
  assert.deepEqual(l.earlier, { held: 0, broken: 1, rate: 0 });
  assert.deepEqual(l.byMonth.map((m: any) => [m.month, m.held, m.broken]), [['2026-09', 0, 0], ['2026-10', 1, 1], ['2026-11', 2, 1]]);
  assert.equal(l.lines, 2);
  assert.deepEqual(o.linesHeldIn(boundaries, '2026-10'), { held: 1, broken: 1, rate: 0.5 });
  assert.deepEqual(o.linesHeld([], '2026-11-30').total, { held: 0, broken: 0, rate: null });
});

const change = (over: object) => ({ familyId: 'f', from: null, to: 'active', at: '2026-09-01T12:00:00Z', atStart: false, beforeRecords: false, ...over });

test('treatment started: the first move from still using into treatment or recovery, and the days since joining', () => {
  const changes = [
    change({ from: 'treatment', to: 'recovery', at: '2026-11-01T12:00:00Z' }),
    change({ from: null, to: 'active', at: '2026-09-01T12:00:00Z', atStart: true }),
    change({ from: 'active', to: 'treatment', at: '2026-10-11T12:00:00Z' }),
  ];
  const t = o.treatmentStarted('recovery', changes);
  assert.equal(t.status, 'started');
  assert.equal(t.startedOn, '2026-10-11');
  assert.equal(t.joinedOn, '2026-09-01');
  assert.equal(t.daysToStart, 40);
  // Started and then back to still using: it still started (the day is kept).
  assert.equal(o.treatmentStarted('active', [...changes, change({ from: 'recovery', to: 'active', at: '2026-11-20T12:00:00Z' })]).status, 'started');
});

test('treatment started: already in treatment at sign-up, from before the records, not yet, and unknown', () => {
  // Sign-up saved "in treatment" right after the family was made: where it started, not a start.
  const atStart = [change({ from: null, to: 'active', atStart: true }), change({ from: 'active', to: 'treatment', atStart: true })];
  assert.equal(o.treatmentStarted('treatment', atStart).status, 'atStart');
  assert.equal(o.treatmentStarted('treatment', [change({ to: 'treatment', beforeRecords: true })]).status, 'before');
  // A backfilled row is never read as a start.
  assert.equal(o.treatmentStarted('treatment', [change({ from: 'active', to: 'treatment', beforeRecords: true })]).status, 'before');
  assert.equal(o.treatmentStarted('active', [change({ from: null, to: 'active', atStart: true })]).status, 'notYet');
  assert.equal(o.treatmentStarted('active', null).status, 'notYet');
  // The history couldn't be read: in treatment, date unknown (never "no change").
  assert.equal(o.treatmentStarted('recovery', null).status, 'unknown');
  assert.equal(o.treatmentStarted('recovery', []).status, 'unknown');
});

test('stage on a day: the last change up to that day, else the fallback', () => {
  const changes = [change({ from: null, to: 'active', at: '2026-09-01T12:00:00Z', atStart: true }), change({ from: 'active', to: 'treatment', at: '2026-10-11T12:00:00Z' })];
  assert.equal(o.stageOn(changes, '2026-10-10', 'recovery'), 'active');
  assert.equal(o.stageOn(changes, '2026-10-31', 'recovery'), 'treatment');
  // With only the row written when the history began: the stage then, not the stage now.
  assert.equal(o.stageOn([change({ to: 'treatment', beforeRecords: true })], '2026-10-31', 'active'), 'treatment');
  assert.equal(o.stageOn([], '2026-10-31', 'recovery'), 'recovery');
});

test('stage on a day: before the first dated change, the stage it moved from (not the stage now)', () => {
  // A family from before the history (still using then) that went into treatment on Feb 10.
  const ch = [
    change({ from: null, to: 'active', at: '2026-12-02T00:00:00Z', beforeRecords: true }),
    change({ from: 'active', to: 'treatment', at: '2027-02-10T18:00:00Z' }),
  ];
  assert.equal(o.stageOn(ch, '2027-01-31', 'treatment'), 'active');
  assert.equal(o.stageOn(ch, '2027-02-28', 'active'), 'treatment');
  const fam = { familyId: 'f', stage: 'treatment', alignment: [], alignmentMap: [], members: [], boundaries: [] };
  assert.deepEqual(o.practiceProof([fam], '2027-01', ch, '2027-01-31').treatment, { started: 0, inCare: 0, families: 1 });
  assert.deepEqual(o.practiceProof([fam], '2027-02', ch, '2027-02-28').treatment, { started: 1, inCare: 1, families: 1 });
  // A practice sees only the changes since it connected: the first one it sees says where the family was before.
  assert.equal(o.stageOn([change({ from: 'recovery', to: 'active', at: '2027-03-01T12:00:00Z' })], '2027-02-15', 'active'), 'recovery');
  // The row written when the family was made: where it started, also for days before it existed (not counted then).
  assert.equal(o.stageOn([change({ from: null, to: 'active', at: '2027-01-20T18:00:00Z', atStart: true }), change({ from: 'active', to: 'treatment', at: '2027-03-05T18:00:00Z' })], '2026-12-31', 'treatment'), 'active');
});

test('stage change rows: read as the app uses them; a row it can\'t read is skipped', () => {
  assert.deepEqual(o.stageChangeFrom({ family_id: 'f', from_stage: 'active', to_stage: 'treatment', changed_at: '2026-10-01T00:00:00Z', at_start: false, before_records: false }),
    { familyId: 'f', from: 'active', to: 'treatment', at: '2026-10-01T00:00:00Z', atStart: false, beforeRecords: false });
  assert.equal(o.stageChangeFrom({ family_id: 'f', from_stage: null, to_stage: 'nope', changed_at: 'x' }), null);
  assert.equal(o.stageChangeFrom({ family_id: 'f', from_stage: 'weird', to_stage: 'active', changed_at: 'x' }).from, null);
});

test('family outcomes: one family\'s three measures, only its own history', () => {
  const s = { familyId: 'f', stage: 'treatment', alignment: [], members, alignmentMap: [round('2026-11', [3, 3, 3])], boundaries: [{ log: [{ day: '2026-11-29', held: true }] }] };
  const r = o.familyOutcomes(s, [change({ from: 'active', to: 'treatment', at: '2026-11-10T12:00:00Z' }), change({ familyId: 'other', from: 'active', to: 'recovery', at: '2026-11-01T12:00:00Z' })], { today: '2026-11-30' });
  assert.equal(r.alignment.latest.score, 100);
  assert.equal(r.lines.recent.held, 1);
  assert.equal(r.treatment.startedOn, '2026-11-10');
});

test('practice proof: alignment across families, lines held and treatment started in the month', () => {
  const fam = (id: string, over: object = {}) => ({ familyId: id, stage: 'active', alignment: [], members, alignmentMap: [], boundaries: [], ...over });
  const families = [
    fam('a', { stage: 'treatment', alignmentMap: [round('2026-10', [1, 3, 5]), round('2026-11', [3, 3, 4])], boundaries: [{ log: [{ day: '2026-11-03', held: true }, { day: '2026-11-04', held: false }, { day: '2026-10-30', held: true }] }] }),
    fam('b', { alignmentMap: [round('2026-10', [3, 3, 3]), round('2026-11', [2, 3, 4])] }),
    fam('c', { stage: 'recovery', boundaries: [{ log: [{ day: '2026-11-20', held: true }] }] }),
    fam('d'),
  ];
  const changes = [
    change({ familyId: 'a', from: null, to: 'active', at: '2026-08-01T12:00:00Z', atStart: true }),
    change({ familyId: 'a', from: 'active', to: 'treatment', at: '2026-11-12T12:00:00Z' }),
    change({ familyId: 'c', from: null, to: 'recovery', at: '2026-08-01T12:00:00Z', beforeRecords: true }),
  ];
  const p = o.practiceProof(families, '2026-11', changes, '2026-11-30');
  assert.deepEqual(p.alignment, { families: 2, medianScore: 62.5, improved: 1, worse: 1 });
  assert.deepEqual(p.lines, { held: 2, broken: 1, rate: 2 / 3, families: 2 });
  // a started this month; c is in recovery (from before the records: its current stage); b and d are still using.
  assert.deepEqual(p.treatment, { started: 1, inCare: 2, families: 4 });
  // October: a hadn't started yet.
  assert.deepEqual(o.practiceProof(families, '2026-10', changes, '2026-10-31').treatment, { started: 0, inCare: 1, families: 4 });
  // No history read: no "started" count, current stages only.
  assert.deepEqual(o.practiceProof(families, '2026-11', null, '2026-11-30').treatment, { started: null, inCare: 2, families: 4 });
});

test('practice report: the outcomes report carries the proof for ongoing families only', () => {
  const { median, replyWaits } = require('../src/lib/signals');
  const dayKeys = loadModule('src/lib/dayKeys.ts', {});
  const dates = { ...dayKeys };
  const outcomes = loadModule('src/lib/outcomes.ts', {
    '@/lib/serverClock': { serverNowMs: () => Date.now() }, '@/lib/signals': { median, replyWaits }, '@/lib/dates': dates,
    '@/lib/recoveryDays': loadModule('src/lib/recoveryDays.ts', { '@/lib/dates': dates }),
  });
  const fam = { familyName: 'F', recoveryStartDay: '', checkIns: [], meetings: [], drugTests: [], stage: 'treatment', alignment: [], members, boundaries: [{ log: [{ day: '2026-11-05', held: true }] }] };
  const cases = [
    { link: { id: 'a', familyId: 'a', createdAt: '2026-08-01T00:00:00Z', kind: 'ongoing' }, family: fam },
    { link: { id: 'c', familyId: 'c', createdAt: '2026-11-02T00:00:00Z', kind: 'crisis' }, family: fam },
  ];
  const stageChanges = [change({ familyId: 'a', from: 'active', to: 'treatment', at: '2026-11-12T12:00:00Z' }), change({ familyId: 'c', from: 'active', to: 'treatment', at: '2026-11-12T12:00:00Z' })];
  const r = outcomes.outcomesReport({ cases, sessions: [], tasks: [], messages: [], stageChanges }, '2026-11', '2026-11-30');
  assert.deepEqual(r.proof.treatment, { started: 1, inCare: 1, families: 1 });
  assert.equal(r.proof.lines.held, 1);
  // An older caller without the history: "started" unknown.
  assert.equal(outcomes.outcomesReport({ cases, sessions: [], tasks: [], messages: [] }, '2026-11', '2026-11-30').proof.treatment.started, null);
});
