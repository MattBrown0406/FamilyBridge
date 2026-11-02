import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadModule } from './helpers/module';

// A person in recovery who has left keeps their history (tests, days), but nobody can log a dose, a check-in or a
// meeting for them any more: no action-now signals for them, and the Unity Score leaves their meds part out (not 0).
const dk = loadModule('src/lib/dayKeys.ts', {});
const rr = loadModule('src/lib/recoveryRows.ts', {});
const scores = loadModule('src/lib/scores.ts', { './recoveryRows': rr, '@/lib/dates': { ...dk, isThisMonth: () => false, isThisWeek: () => false }, './milestone': loadModule('src/lib/milestone.ts', {}) });
const signals = loadModule('src/lib/signals.ts', { './serverClock': loadModule('src/lib/serverClock.ts', {}), './recoveryRows': rr, './dayKeys': dk });

const NOW = new Date(2026, 8, 25, 12); // a Friday, so meetingsBehind can fire
const ALL = { money: true, meetings: true, appointments: true, meds: true, tests: true, plan: true, checkins: true, chat: true };
const mom = { id: 'mom', name: 'Ann', role: 'parent', userId: 'u1' };
const samLeft = { id: 'sam', name: 'Sam', role: 'recovery', left: true };
const med = (memberId: string, id = 'm') => ({
  id, memberId, name: 'Bup', dose: '', purpose: '', times: ['08:00'], shareWithFamily: true,
  startDay: dk.dayKey(dk.addDays(NOW, -40)), startedAt: dk.addDays(NOW, -40).toISOString(),
});
const family = (over: any = {}): any => ({
  members: [samLeft, mom], medications: [med('sam')], doseLogs: [], checkIns: [], appointments: [], meetings: [],
  financeRequests: [], boundaries: [], wins: [], chat: [], drugTests: [], meetingGoals: { sam: 4 }, insights: [], ...over,
});
const run = (s: any) => signals.computeSignals({ family: s, scopes: ALL, tasks: [], messages: [], orgId: 'o', now: NOW });
const keys = (sig: { key: string }[]) => sig.map((x) => x.key);

test('left recovery member: no meds, check-in or meeting signals, and the case is not red because of them', () => {
  const sig = run(family());
  for (const k of ['medsLow', 'medsSlipping', 'neverCheckedIn', 'noCheckIn', 'highCraving', 'meetingsBehind']) assert.ok(!keys(sig).includes(k), `${k}: ${JSON.stringify(sig)}`);
  assert.equal(signals.caseStatus(sig), 'green', JSON.stringify(sig));
});

test('left recovery member: their drug tests are still history and still count', () => {
  const sig = run(family({ drugTests: [{ id: 't', memberId: 'sam', day: dk.dayKey(dk.addDays(NOW, -2)), result: 'positive', substances: [] }] }));
  assert.ok(keys(sig).includes('positiveTest'), JSON.stringify(sig));
});

test('left recovery member: the Unity Score leaves the meds part out instead of counting it as 0', () => {
  const u = scores.unityScore(family(), NOW);
  assert.equal(u.parts.find((p: any) => p.key === 'meds').value, null);
  assert.equal(u.score, null, 'nothing else is known: no score, not 0');
  const kept = scores.unityScore(family({ appointments: [{ id: 'a', memberId: 'mom', kind: 'IOP', title: 'x', provider: '', at: dk.addDays(NOW, -2).toISOString(), status: 'attended' }] }), NOW);
  assert.equal(kept.score, 100, 'the parts that are known make the score');
});

test('after a remove-and-rejoin the current member still raises signals and scores', () => {
  const back = { id: 'sam2', name: 'Sam', role: 'recovery', userId: 'u2' };
  const s = family({ members: [samLeft, back, mom], medications: [med('sam'), med('sam2', 'm2')], meetingGoals: { sam2: 4 } });
  const sig = keys(run(s));
  assert.ok(sig.includes('medsLow') && sig.includes('neverCheckedIn') && sig.includes('meetingsBehind'), JSON.stringify(sig));
  assert.equal(scores.unityScore(s, NOW).parts.find((p: any) => p.key === 'meds').value, 0);
});
