import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadModule } from './helpers/module';
import { todayReminders } from './helpers/todayReminders';

const dayKeys = loadModule('src/lib/dayKeys.ts', {});
const daysBetween = (a: Date, b: Date) => Math.round((dayKeys.parseDay(dayKeys.dayKey(b)).getTime() - dayKeys.parseDay(dayKeys.dayKey(a)).getTime()) / 864e5);
const dates = { ...dayKeys, daysBetween };
const S = loadModule('src/lib/safety.ts', { '@/lib/dates': dates, '@/lib/recoveryDays': loadModule('src/lib/recoveryDays.ts', { '@/lib/dates': dates }) });

// Thursday, October 15, 2026, noon local time.
const NOW = new Date(2026, 9, 15, 12);
const ago = (days: number, hours = 0) => new Date(NOW.getTime() - days * 864e5 - hours * 3600e3).toISOString();
const day = (offset: number) => dayKeys.dayKey(dayKeys.addDays(NOW, offset));
const member = (id: string, role = 'parent', extra: Record<string, unknown> = {}) => ({ id, name: id, role, relation: '', color: '#000', userId: `u-${id}`, ...extra });
function family(over: Record<string, unknown> = {}): any {
  return {
    version: 1, familyName: 'T', currentMemberId: 'mom', recoveryStartDay: '2026-07-01', stage: 'active',
    members: [member('son', 'recovery'), member('mom'), member('dad'), member('sis', 'sibling'), member('pro', 'professional')],
    boundaries: [], scripts: [], checkIns: [], appointments: [], conversations: [],
    ...S.emptySafety(),
    ...over,
  };
}
const obs = (memberId: string, sign: string, createdAt: string, selfReport = false) => ({ id: `${memberId}-${sign}-${createdAt}`, memberId, sign, note: '', selfReport, createdAt });

test('safety: danger situations always come first, and every situation is offered once', () => {
  for (const stage of ['active', 'treatment', 'recovery']) {
    const list = S.situationsFor(stage);
    assert.deepEqual(list.slice(0, 3), ['unresponsive', 'suicide', 'angry']);
    assert.equal(new Set(list).size, 12);
  }
  assert.equal(S.situationsFor('recovery')[3], 'usingAgain');
  assert.equal(S.situationsFor('treatment')[3], 'leavingTreatment');
});

test('safety: a situation shows the boundaries and words the family agreed for it', () => {
  const s = family({
    boundaries: [{ id: 'b1', category: 'money' }, { id: 'b2', category: 'home' }],
    scripts: [{ id: 'w1', kind: 'money', words: 'We pay bills directly' }, { id: 'w2', kind: 'ride', words: 'x' }],
  });
  assert.deepEqual(S.boundariesFor(s, 'money').map((b: any) => b.id), ['b1']);
  assert.deepEqual(S.scriptsFor(s, 'money').map((b: any) => b.id), ['w1']);
  assert.deepEqual(S.boundariesFor(s, 'unresponsive'), []);
});

test('safety: text tips catch lectures in English and Spanish, and stay quiet on a kind text', () => {
  assert.deepEqual(S.textTips('Thinking of you. Dinner Sunday?'), []);
  assert.ok(S.textTips('You ALWAYS do this. WHY did you lie again?!!').includes('alwaysNever'));
  assert.ok(S.textTips('You ALWAYS do this. WHY did you lie again?!!').includes('shouting'));
  assert.ok(S.textTips('You should go to a meeting').includes('should'));
  assert.ok(S.textTips('If you don\'t stop, I\'ll take the car').includes('ultimatum'));
  assert.ok(S.textTips('Siempre haces lo mismo, otra vez').includes('alwaysNever'));
  assert.ok(S.textTips('Deberías ir a una reunión').includes('should'));
  assert.ok(S.textTips('x'.repeat(400)).includes('long'));
  assert.deepEqual(S.textTips('Talked to AA and NA folks'), []);
});

test('safety: the radar is calm, then watch, then huddle as distinct signs add up within a week', () => {
  assert.equal(S.radar(family(), NOW).level, 'calm');
  const one = family({ observations: [obs('mom', 'Not sleeping', ago(1))] });
  assert.equal(S.radar(one, NOW).level, 'watch');
  // The same sign noticed by two people is one sign, seen twice.
  const same = family({ observations: [obs('mom', 'Not sleeping', ago(1)), obs('dad', ' not sleeping ', ago(2)), obs('sis', 'Isolating', ago(3))] });
  const r = S.radar(same, NOW);
  assert.equal(r.level, 'watch');
  assert.equal(r.signs[0].count, 2);
  assert.deepEqual(r.signs[0].observers, ['mom', 'dad']);
  const three = family({ observations: [obs('mom', 'Not sleeping', ago(1)), obs('dad', 'Isolating', ago(2)), obs('sis', 'Old friends', ago(6))] });
  assert.equal(S.radar(three, NOW).level, 'huddle');
  // Signs older than a week drop off.
  const old = family({ observations: [obs('mom', 'Not sleeping', ago(1)), obs('dad', 'Isolating', ago(8)), obs('sis', 'Old friends', ago(9))] });
  assert.equal(S.radar(old, NOW).level, 'watch');
});

test('safety: rising obsessive thinking and missed appointments count toward a huddle', () => {
  const check = (d: number, craving: number) => ({ id: `c${d}`, memberId: 'son', day: day(-d), mood: 3, stress: 3, craving, selfCare: [] });
  const s = family({
    checkIns: [check(1, 8), check(2, 7), check(9, 3), check(10, 4)],
    appointments: [{ id: 'a', memberId: 'son', status: 'missed', at: ago(2) }],
    observations: [obs('mom', 'Not sleeping', ago(1))],
  });
  const r = S.radar(s, NOW);
  assert.equal(r.level, 'huddle');
  assert.deepEqual(r.reasons.map((x: any) => x.key), ['signs', 'craving', 'missedAppointments']);
  // A steady (not rising) score doesn't count.
  const steady = family({ checkIns: [check(1, 6), check(9, 6)] });
  assert.equal(S.radar(steady, NOW).level, 'calm');
});

test('safety: self-reports from the person in recovery are counted and named', () => {
  const r = S.radar(family({ observations: [obs('son', 'Isolating', ago(1), true)] }), NOW);
  assert.equal(r.signs[0].selfReported, true);
  assert.ok(r.reasons.some((x: any) => x.key === 'selfReport'));
});

test('safety: coming home and relapse open a lower-tolerance window; early recovery and holidays are listed', () => {
  const home = family({ cameHome: { from: 'treatment', day: day(-3) } });
  assert.deepEqual(S.lowerTolerance(home, NOW), { since: day(-3), reason: 'cameHome' });
  const w = S.riskWindows(home, NOW);
  assert.equal(w[0].kind, 'cameHome');
  assert.equal(w[0].daysIn, 3);
  assert.equal(S.lowerTolerance(family({ cameHome: { from: 'jail', day: day(-31) } }), NOW), null);
  const relapse = family({ moments: [{ id: 'm', memberId: 'mom', situation: 'usingAgain', note: '', toldFamily: true, createdAt: ago(2) }] });
  assert.equal(S.lowerTolerance(relapse, NOW)?.reason, 'relapse');
  const early = family({ stage: 'recovery', recoveryStartDay: day(-20) });
  assert.ok(S.riskWindows(early, NOW).some((x: any) => x.kind === 'early' && x.daysIn === 20));
  assert.ok(!S.riskWindows(family({ stage: 'active', recoveryStartDay: day(-20) }), NOW).some((x: any) => x.kind === 'early'));
  // Early recovery runs from the saved start day only: a family in recovery with nothing saved isn't "day 0" every day.
  assert.ok(!S.riskWindows(family({ stage: 'recovery', recoveryStartDay: day(0), recoveryStartSaved: null }), NOW).some((x: any) => x.kind === 'early'));
  assert.ok(S.riskWindows(family({ stage: 'recovery', recoveryStartDay: day(0), recoveryStartSaved: day(-5) }), NOW).some((x: any) => x.kind === 'early' && x.daysIn === 5));
  // Thanksgiving 2026 is November 26 (the fourth Thursday).
  assert.equal(S.holidays(2026).find((h: any) => h.key === 'thanksgiving').day, '2026-11-26');
  assert.ok(S.riskWindows(family(), new Date(2026, 10, 20, 12)).some((x: any) => x.kind === 'holiday' && x.key === 'thanksgiving' && x.daysAway === 6));
});

test('safety: a yearly hard date is listed on its next anniversary', () => {
  const s = family({ riskDates: [{ id: 'r', day: '2019-10-20', label: 'Anniversary', yearly: true }, { id: 'o', day: '2026-12-31', label: 'Far', yearly: false }] });
  const w = S.riskWindows(s, NOW);
  assert.deepEqual(w.filter((x: any) => x.kind === 'custom').map((x: any) => [x.day, x.daysAway]), [['2026-10-20', 5]]);
});

test('safety: naloxone is ok, expiring within 60 days, expired, or undated', () => {
  const kit = (expiresOn?: string) => ({ id: 'k', location: 'Kitchen', kind: 'nasal', createdAt: '', expiresOn });
  assert.equal(S.kitStatus(kit(day(200)), NOW), 'ok');
  assert.equal(S.kitStatus(kit(day(60)), NOW), 'expiring');
  assert.equal(S.kitStatus(kit(day(-1)), NOW), 'expired');
  assert.equal(S.kitStatus(kit(), NOW), 'noDate');
  const s = family({
    naloxoneKits: [{ ...kit(day(10)), holderId: 'dad' }, { ...kit(day(300)), id: 'k2', createdBy: 'mom' }],
    training: [{ memberId: 'mom', kind: 'naloxone', doneAt: '' }, { memberId: 'pro', kind: 'naloxone', doneAt: '' }],
    members: [...family().members, member('gone', 'parent', { left: true })],
  });
  const ready = S.naloxoneReadiness(s, NOW);
  assert.equal(ready.attention.length, 1);
  assert.deepEqual(ready.trained.map((m: any) => m.id), ['mom']);
  assert.deepEqual(ready.people.map((m: any) => m.id), ['son', 'mom', 'dad', 'sis']);
  assert.deepEqual(S.kitsToRemind(s, 'dad').map((k: any) => k.id), ['k']);
  assert.deepEqual(S.kitsToRemind(s, 'mom').map((k: any) => k.id), ['k2']);
});

test('safety: who is ready counts people who can log it, as signers does; the demo has no accounts and counts everyone', () => {
  const m = (id: string, userId?: string) => ({ ...member(id, 'parent'), userId });
  const real = family({ members: [m('a', 'u-a'), m('b', 'u-b'), m('placeholder'), { ...m('c', 'u-c'), left: true }], training: [{ memberId: 'a', kind: 'naloxone', doneAt: '' }, { memberId: 'b', kind: 'naloxone', doneAt: '' }] });
  const ready = S.naloxoneReadiness(real, NOW);
  assert.deepEqual(ready.people.map((x: any) => x.id), ['a', 'b']);
  assert.equal(ready.trained.length, ready.people.length, 'everyone who can finish it finished');
  assert.deepEqual(S.naloxoneReadiness(family({ members: [m('a'), m('b')] }), NOW).people.map((x: any) => x.id), ['a', 'b']);
});

test('safety: the rotation names a helper on duty; heavy contact in one day suggests giving space', () => {
  const s = family({ outreachRotation: { 4: 'dad', 5: 'son', 6: 'gone' }, members: [...family().members, member('gone', 'parent', { left: true })] });
  assert.equal(S.onDuty(s, NOW)?.id, 'dad'); // Thursday
  assert.equal(S.onDuty(s, dayKeys.addDays(NOW, 1)), undefined); // the person in recovery isn't a helper
  assert.equal(S.onDuty(s, dayKeys.addDays(NOW, 2)), undefined); // removed members drop out
  assert.deepEqual(S.myDays(s, 'dad'), [4]);
  const msg = (id: string, memberId: string, hours: number) => ({ id, memberId, channel: 'text', body: 'hi', sentAt: ago(0, hours) });
  const busy = family({ outreach: [msg('a', 'mom', 1), msg('b', 'dad', 3), msg('c', 'mom', 5)] });
  assert.equal(S.contactLoad(busy, NOW).busy, true);
  assert.equal(S.contactLoad(family({ outreach: [msg('a', 'mom', 1), msg('b', 'mom', 2), msg('c', 'mom', 30)] }), NOW).busy, false);
  assert.equal(S.contactLoad(busy, NOW).last.id, 'a');
});

test('safety: reminders schedule naloxone expiry alerts and the weekly outreach day', async () => {
  const scheduled: any[] = [];
  const R = loadModule('src/lib/reminders.ts', {
    '@/lib/todayReminders': todayReminders(),
    'react-native': { Platform: { OS: 'ios' } },
    '@/lib/dates': dates,
    '@/lib/safety': S,
    'expo-notifications': {
      getPermissionsAsync: async () => ({ granted: true }),
      cancelAllScheduledNotificationsAsync: async () => { scheduled.length = 0; },
      scheduleNotificationAsync: async (item: any) => { scheduled.push(item); return 'id'; },
      SchedulableTriggerInputTypes: { DAILY: 'daily', DATE: 'date', WEEKLY: 'weekly' },
    },
  });
  const text = { doseTitle: (x: string) => x, doseBody: (x: string) => x, apptTitle: (x: string) => x, apptBody: (x: string) => x, kitTitle: () => 'Naloxone', kitBody: (w: string, _d: string, today: boolean) => `${w}${today ? ' today' : ''}`, outreachTitle: () => 'Your day', outreachBody: () => 'Reach out' };
  const far = dayKeys.dayKey(dayKeys.addDays(new Date(), 100));
  const s = family({ medications: [], naloxoneKits: [{ id: 'k', holderId: 'mom', location: 'Kitchen', kind: 'nasal', createdAt: '', expiresOn: far }], outreachRotation: { 2: 'mom', 5: 'mom', 6: 'dad' } });
  await R.syncReminders(s, 'mom', text);
  const kits = scheduled.filter((x) => x.content.data.route === '/tools/naloxone');
  assert.deepEqual(kits.map((x) => x.content.body), ['Kitchen', 'Kitchen today']);
  assert.equal(kits[0].trigger.type, 'date');
  const weekly = scheduled.filter((x) => x.trigger.type === 'weekly');
  assert.deepEqual(weekly.map((x) => x.trigger.weekday), [3, 6]); // Tuesday and Friday (Expo counts Sunday as 1)
});
