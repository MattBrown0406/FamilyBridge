import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadModule } from './helpers/module';
import * as days from '../src/lib/dayKeys';

const t = (key: string) => key;
const scores = loadModule('src/lib/scores.ts', {
  './recoveryRows': loadModule('src/lib/recoveryRows.ts', {}),
  '@/lib/dates': { addDays: days.addDays, dayKey: days.dayKey, isThisMonth: () => false, isThisWeek: () => true },
  './milestone': { milestone: () => ({}) },
});
const aftercare = loadModule('src/lib/aftercare.ts', { '@/lib/id': { uid: () => 'id' }, '@/lib/dayKeys': days });
const authErrors = loadModule('src/lib/authErrors.ts', { '@/i18n': { t } });
const errors = loadModule('src/lib/errors.ts', { '@/i18n': { t } });

const m = (id: string, role: string, userId?: string, extra: Record<string, unknown> = {}) => ({ id, name: id, role, relation: '', color: '#000', userId, ...extra });
const family = (over: Record<string, unknown>): any => ({
  members: [], boundaries: [], meetings: [], meetingGoals: {}, medications: [], doseLogs: [], appointments: [], ...over,
});

test('fourth audit: canManageFamily — recovery creator alone manages; others (with accounts) take over; demo counts everyone', () => {
  const r = m('r', 'recovery', 'u-r');
  assert.equal(scores.canManageFamily(r, [r]), true);
  assert.equal(scores.canManageFamily(r, [r, m('s', 'sibling', 'u-s')]), false);
  // A removed member (no account any more) doesn't count as someone else who could decide.
  assert.equal(scores.canManageFamily(r, [r, m('x', 'sibling', undefined, { left: true })]), true);
  // Demo: nobody has an account, so everyone counts — the person in recovery never manages a demo family.
  const demoR = m('r', 'recovery');
  assert.equal(scores.canManageFamily(demoR, [demoR, m('mom', 'parent')], true), false);
  assert.equal(scores.canManageFamily(m('mom', 'parent'), [demoR, m('mom', 'parent')], true), true);
});

test('fourth audit: removed members and no-account placeholders never count against "on the same page"', () => {
  const b = { id: 'b', ownerId: 'mom', category: 'home', ifText: '', thenText: '', agreements: { mom: 'agree', dad: 'agree' }, log: [] };
  const members = [m('mom', 'parent', 'u1'), m('dad', 'parent', 'u2'), m('kid', 'child'), m('gone', 'sibling', undefined, { left: true })];
  assert.equal(scores.boundaryAlignment(family({ members, boundaries: [b] })), 1);
  // Demo: nobody has an account, everyone is asked.
  const demo = [m('mom', 'parent'), m('dad', 'parent'), m('kid', 'child')];
  assert.equal(scores.boundaryAlignment(family({ members: demo, boundaries: [b] })), 2 / 3);
  // A removed member is also never offered as a choice.
  assert.deepEqual(scores.familyMembers(family({ members })).map((x: { id: string }) => x.id), ['mom', 'dad', 'kid']);
});

test('fourth audit: meeting-goal progress only counts people who can answer', () => {
  const members = [m('j', 'recovery', 'u1'), m('kid', 'child'), m('gone', 'sibling', undefined, { left: true })];
  const meetings = [{ id: '1', memberId: 'j', date: '2026-09-29' }];
  const s = family({ members, meetings, meetingGoals: { j: 1, kid: 3, gone: 2 } });
  assert.equal(scores.meetingGoalProgress(s), 1);
});

test('fourth audit: medication adherence counts shared medications only (the same score on every phone)', () => {
  const now = new Date(2026, 8, 29, 12);
  const day = (n: number) => days.dayKey(days.addDays(now, -n));
  const med = (id: string, share: boolean) => ({ id, memberId: 'j', name: id, dose: '', purpose: '', times: ['08:00'], shareWithFamily: share });
  const doseLogs = [1, 2, 3, 4, 5, 6, 7].map((n) => ({ medId: 'shared', day: day(n), time: '08:00', takenAt: '' }));
  const s = family({ medications: [med('shared', true), med('private', false)], doseLogs });
  assert.equal(scores.medAdherence(s, 'j', 7, now), 1);
  // The owner's own view can include their private medication.
  assert.equal(scores.medAdherence(s, 'j', 7, now, true), 0.5);
  assert.equal(scores.medAdherence(family({ medications: [med('private', false)] }), 'j', 7, now), null);
});

test('fourth audit: a scanned drug-test date must be a real day and not in the future', () => {
  const now = new Date(2026, 8, 29, 12);
  assert.equal(aftercare.labDay('2026-09-28', now), '2026-09-28');
  assert.equal(aftercare.labDay('2026-09-29', now), '2026-09-29');
  assert.equal(aftercare.labDay('2026-09-30', now), null);
  assert.equal(aftercare.labDay('2026-02-30', now), null);
  assert.equal(aftercare.labDay('2026-13-01', now), null);
  assert.equal(aftercare.labDay('09/28/2026', now), null);
  assert.equal(aftercare.labDay(null, now), null);
});

test('fourth audit: aftercare import skips medications it may not add, and counts only what was added', () => {
  const s: any = { appointments: [], medications: [], goals: [], careTeam: [], meetingGoals: {}, relapsePlan: { warningSigns: [] } };
  const plan: any = {
    appointments: [{ kind: 'therapy', title: 'Visit', provider: '', date: null, time: null, repeats: null }, { kind: 'IOP', title: 'IOP', provider: '', date: null, time: null, repeats: null }],
    medications: [{ name: 'Naltrexone', dose: '50 mg', purpose: '', times: ['08:00'] }],
    goals: [], warningSigns: [], contacts: [{ name: 'TBD', role: '', phone: null }], meetingsPerWeek: null,
  };
  const pick = { a0: true, a1: true, m0: true, c0: true };
  const next = aftercare.applyAftercare(s, plan, pick, 'loved-one', { setup: 'Set up', setupWhy: '' }, false);
  assert.equal(next.medications.length, 0);
  // Two undated appointments become one setup goal; the "TBD" contact is skipped.
  assert.equal(aftercare.addedCount(s, next), 1);
});

test('fourth audit: sign-in errors say what actually happened', () => {
  assert.equal(authErrors.friendlyAuthError('Email not confirmed'), 'auth:errors.emailNotConfirmed');
  assert.equal(authErrors.friendlyAuthError('Password is known to be weak and easy to guess, please choose a different one.'), 'auth:errors.leakedPassword');
  assert.equal(authErrors.friendlyAuthError('Password should contain at least one character of each: abc, 123'), 'auth:errors.passwordRules');
  assert.equal(authErrors.friendlyAuthError('New password should be different from the old password.'), 'auth:errors.samePassword');
  assert.equal(authErrors.friendlyAuthError('Password should be at least 8 characters.'), 'auth:errors.weakPassword');
  assert.equal(authErrors.friendlyAuthError('Invalid login credentials'), 'auth:errors.invalidLogin');
});

test('fourth audit: server errors are translated, never shown raw', async () => {
  assert.equal(errors.friendlyError('already a member of a family'), 'auth:errors.alreadyInFamily');
  assert.equal(errors.friendlyError('invalid staff code'), 'pro:onboarding.invalidStaffCode');
  assert.equal(errors.friendlyError('invalid invite code'), 'auth:onboarding.invalidCode');
  assert.equal(errors.friendlyError('new row violates row-level security policy for table "check_ins"'), 'common:errors.changedElsewhere'); // round 52: translated, not the generic error
  assert.equal(errors.friendlyError('TypeError: Network request failed'), 'auth:errors.network');
  assert.equal(errors.friendlyError('boom', 'auth:errors.loadFailed'), 'auth:errors.loadFailed');
  assert.equal(errors.alreadySetUp('already on a practice team'), true);
  // A network failure carries no Response (it used to throw "ctx.json is not a function" and strand the screen).
  assert.deepEqual(await errors.functionFailure({ context: new TypeError('Failed to fetch') }), { status: 0, error: null, code: null });
  const http = await errors.functionFailure({ context: new Response(JSON.stringify({ error: 'x', code: 'plus_required' }), { status: 403 }) });
  assert.equal(errors.aiFailureText(http), 'common:errors.plusRequired');
  assert.equal(errors.aiFailureText({ status: 429, error: "You've reached today's AI limit.", code: null }), 'common:errors.aiLimit');
  assert.equal(errors.aiFailureText({ status: 429, error: 'The AI is busy.', code: null }), 'common:errors.aiBusy');
  assert.equal(errors.aiFailureText({ status: 0, error: null, code: null }), 'auth:errors.network');
});

test('fourth audit: "days since the last check-in" is right across a daylight-saving change', async () => {
  const tz = process.env.TZ;
  process.env.TZ = 'America/New_York';
  try {
    const { computeSignals } = await import('../src/lib/signals');
    const now = new Date(2026, 2, 10, 0, 30); // two days after clocks sprang forward
    const s: any = {
      members: [{ id: 'j', name: 'J', role: 'recovery', relation: '', color: '#000' }], meetingGoals: {}, meetings: [], appointments: [], medications: [], doseLogs: [],
      financeRequests: [], boundaries: [], drugTests: [], chat: [], wins: [], checkIns: [{ id: 'c', memberId: 'j', day: '2026-03-07', mood: 3, stress: 3, selfCare: [] }],
    };
    const none = { money: false, meetings: false, appointments: false, meds: false, tests: false, plan: false, chat: false };
    const out = computeSignals({ family: s, scopes: { ...none, checkins: true }, tasks: [], messages: [], orgId: 'o', now });
    assert.deepEqual(out.find((x) => x.key === 'noCheckIn')?.params, { days: 3 });
  } finally {
    process.env.TZ = tz;
  }
});
