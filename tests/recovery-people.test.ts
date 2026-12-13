// Two people in recovery, or one with an entry from before they joined: warnings are read on each person's own numbers.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadModule } from './helpers/module';

const dk = loadModule('src/lib/dayKeys.ts', {});
const rr = loadModule('src/lib/recoveryRows.ts', {});
const serverClock = loadModule('src/lib/serverClock.ts', {});
const signals = loadModule('src/lib/signals.ts', { './serverClock': serverClock, './recoveryRows': rr, './dayKeys': dk });
const daysBetween = (a: Date, b: Date) => Math.round((dk.parseDay(dk.dayKey(b)).getTime() - dk.parseDay(dk.dayKey(a)).getTime()) / 864e5);
const safety = loadModule('src/lib/safety.ts', { '@/lib/dates': { ...dk, daysBetween }, '@/lib/recoveryDays': { daysInRecovery: () => null } });
const scores = loadModule('src/lib/scores.ts', { './recoveryRows': rr, '@/lib/dates': { ...dk, isThisMonth: () => false, isThisWeek: () => false }, './milestone': loadModule('src/lib/milestone.ts', {}) });

const NOW = new Date(2026, 8, 25, 12);
const ago = (n: number) => dk.dayKey(dk.addDays(NOW, -n));
const ALL = { money: true, meetings: true, appointments: true, meds: true, tests: true, plan: true, checkins: true, chat: true };
const alex = { id: 'alex', name: 'Alex', role: 'recovery', userId: 'u1' };
const ben = { id: 'ben', name: 'Ben', role: 'recovery', userId: 'u2' };
const mom = { id: 'mom', name: 'Ann', role: 'parent', userId: 'u3' };
const med = (id: string, memberId: string) => ({ id, memberId, name: 'Bup', dose: '', purpose: '', times: ['08:00'], shareWithFamily: true, startDay: ago(40), startedAt: dk.addDays(NOW, -40).toISOString() });
const allWeek = (medId: string) => [1, 2, 3, 4, 5, 6, 7].map((i) => ({ medId, day: ago(i), time: '08:00' }));
const family = (over: any = {}): any => ({
  members: [alex, ben, mom], medications: [], doseLogs: [], checkIns: [], appointments: [], meetings: [], financeRequests: [], boundaries: [],
  wins: [], chat: [], drugTests: [], meetingGoals: {}, insights: [], observations: [], ...over,
});
const sig = (s: any) => signals.computeSignals({ family: s, scopes: ALL, tasks: [], messages: [], orgId: 'o', now: NOW });
const one = (s: any, key: string) => sig(s).find((x: any) => x.key === key);
const checkIn = (memberId: string, n: number, craving = 0) => ({ memberId, day: ago(n), craving });

test('radar: one person\'s cravings aren\'t averaged away by another\'s', () => {
  const checkIns = [1, 2, 3, 4, 5].flatMap((n) => [checkIn('alex', n, 9), checkIn('ben', n, 1)]);
  const { reasons } = safety.radar(family({ checkIns }), NOW);
  const craving = reasons.find((r: any) => r.key === 'craving');
  assert.equal(craving?.recent, 9);
});

test('check-ins: someone gone quiet isn\'t covered by someone else checking in', () => {
  const quiet = family({ checkIns: [checkIn('alex', 10), checkIn('ben', 0)] });
  assert.equal(one(quiet, 'noCheckIn')?.params.days, 10);
  const never = family({ checkIns: [checkIn('ben', 0)] });
  assert.ok(one(never, 'neverCheckedIn'));
});

test('check-ins: an entry with no account never says "never", beside someone who is checking in', () => {
  const s = family({ members: [{ id: 'old', name: 'Sam', role: 'recovery' }, ben, mom], checkIns: [checkIn('ben', 0)] });
  assert.equal(one(s, 'neverCheckedIn'), undefined);
  assert.equal(one(s, 'noCheckIn'), undefined);
});

test('medication: the lowest person\'s rate is the one raised', () => {
  const s = family({ medications: [med('a', 'alex'), med('b1', 'ben'), med('b2', 'ben'), med('b3', 'ben')], doseLogs: [...allWeek('b1'), ...allWeek('b2'), ...allWeek('b3')] });
  assert.equal(one(s, 'medsLow')?.params.pct, 0);
  assert.equal(one(s, 'medsSlipping'), undefined);
});

test('medication: an entry from before they joined doesn\'t drag down the list on their account', () => {
  const sam = { id: 'sam', name: 'Sam', role: 'recovery', userId: 'u4' };
  const old = { id: 'old', name: 'Sam', role: 'recovery' };
  const s = family({ members: [old, sam, mom], medications: [med('o', 'old'), med('m', 'sam')], doseLogs: allWeek('m') });
  assert.equal(one(s, 'medsLow'), undefined);
  // With nothing on the account yet, the entry is all there is, and it counts.
  const only = family({ members: [old, sam, mom], medications: [med('o', 'old')] });
  assert.equal(one(only, 'medsLow')?.params.pct, 0);
  // The Unity Score reads the same row.
  assert.equal(scores.unityScore(s, NOW).parts.find((p: any) => p.key === 'meds').value, 1);
});

test('Unity Score selects the same shared medication history on the owner and family phones', () => {
  const old = { id: 'old', name: 'Alex', role: 'recovery' };
  const shared = med('shared', old.id);
  const privateMed = { ...med('private', alex.id), shareWithFamily: false };
  const otherPhone = family({ members: [old, alex, mom], medications: [shared], doseLogs: allWeek(shared.id) });
  const ownerPhone = { ...otherPhone, medications: [shared, privateMed] };
  assert.equal(scores.unityScore(otherPhone, NOW).score, 100);
  assert.deepEqual(scores.unityScore(ownerPhone, NOW), scores.unityScore(otherPhone, NOW));
});
