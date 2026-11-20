import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import * as careMap from '../src/store/careMap';
import { loadModule } from './helpers/module';

// The meeting finder, location check-ins, the document vault and pattern-shift alerts: their rules run here as the
// app and the edge functions run them (no network, no accounts).

const shifts = loadModule('supabase/functions/_shared/shifts.ts', {});
const N = loadModule('supabase/functions/meetings/normalize.ts', {});
const feeds = loadModule('supabase/functions/meetings/feeds.ts', {});
const L = loadModule('src/lib/locationRules.ts', {});
const D = loadModule('src/lib/documentRules.ts', { '../types': loadModule('src/types.ts', {}) });
const sync = loadModule('src/store/sync.ts', { '@/lib/dates': { dayKey: () => '2026-11-15' }, '@/store/careMap': careMap });
const json = (path: string) => JSON.parse(readFileSync(path, 'utf8'));

/* ---------- pattern shifts ---------- */

const TODAY = '2026-11-15';
const day = (ago: number) => new Date(Date.UTC(2026, 10, 15) - ago * 864e5).toISOString().slice(0, 10);
const input = (over: Record<string, unknown> = {}) => ({
  today: TODAY, recoveryIds: ['son'], helperIds: ['mom', 'dad'],
  meetings: [], checkIns: [], appointments: [], meds: [], doses: [], boundaryLogs: [], money: [], activity: [], ...over,
});
const each = (agos: number[], make: (ago: number) => Record<string, unknown>) => agos.map(make);

test('shifts: without two earlier weeks of history there is nothing fair to compare, so nothing is claimed', () => {
  const r = shifts.computeShifts(input({ meetings: each([1, 3, 5], (a) => ({ memberId: 'son', day: day(a) })) }));
  assert.deepEqual(r, { shifts: [], trajectory: 'unknown', enough: false });
  // A family three weeks in has one earlier week: two missed appointments then and two now is no rise, and no alert.
  const young = shifts.computeShifts(input({ appointments: [...each([15, 20], (a) => ({ memberId: 'son', day: day(a), status: 'missed' })), ...each([2, 9], (a) => ({ memberId: 'son', day: day(a), status: 'missed' }))] }));
  assert.deepEqual([young.shifts, young.enough], [[], false]);
  // With five weeks of history the earlier weeks are counted over the days they really cover, not spread over four weeks.
  const fiveWeeks = shifts.computeShifts(input({ appointments: [...each([15, 20, 34], (a) => ({ memberId: 'son', day: day(a), status: 'missed' })), ...each([2, 9], (a) => ({ memberId: 'son', day: day(a), status: 'missed' }))] }));
  assert.deepEqual(fiveWeeks.shifts, []);
  // A drop is called only against all four earlier weeks: a family's first fortnight is busier than what follows, and
  // that is settling in. Four weeks in, 9 things then 2, or two meetings then one, is not the family going quiet.
  const settling = shifts.computeShifts(input({
    activity: [...each([14, 15, 16, 18, 20, 22, 24, 26, 27], (a) => ({ memberId: 'mom', day: day(a) })), ...each([3, 9], (a) => ({ memberId: 'mom', day: day(a) }))],
    meetings: [...each([20, 27], (a) => ({ memberId: 'son', day: day(a) })), { memberId: 'son', day: day(5) }],
  }));
  assert.deepEqual([settling.shifts, settling.enough], [[], true]);
  // The daily check reads six weeks of rows and says which kinds go back further: it then reaches what the app does
  // with everything. Meetings every week or so for months, then one: 3 in the four earlier weeks is 1.5 a fortnight.
  const recentOnly = [...each([28, 21, 16], (a) => ({ memberId: 'son', day: day(a) })), { memberId: 'son', day: day(3) }];
  const app = shifts.computeShifts(input({ meetings: [...each([70, 63, 56], (a) => ({ memberId: 'son', day: day(a) })), ...recentOnly] }));
  const server = shifts.computeShifts(input({ meetings: recentOnly, older: { meetings: true } }));
  assert.deepEqual(server, app);
  assert.deepEqual(app.shifts, []);
  // And the other way: a monthly appointment kept for months, then two missed, is a rise both see.
  const missedNow = each([2, 9], (a) => ({ memberId: 'son', day: day(a), status: 'missed' }));
  const appSees = shifts.computeShifts(input({ appointments: [{ memberId: 'son', day: day(60), status: 'attended' }, { memberId: 'son', day: day(20), status: 'attended' }, ...missedNow] }));
  const serverSees = shifts.computeShifts(input({ appointments: [{ memberId: 'son', day: day(20), status: 'attended' }, ...missedNow], older: { appointments: true } }));
  assert.deepEqual(serverSees, appSees);
  assert.deepEqual(appSees.shifts.map((s: any) => s.key), ['missedAppointments']);
  // A kind of record the family only just started keeping is not "up from nothing".
  const newHabit = shifts.computeShifts(input({ meetings: [{ memberId: 'son', day: day(40) }], boundaryLogs: each([1, 3, 5], (a) => ({ day: day(a), held: false })) }));
  assert.ok(!newHabit.shifts.some((s: any) => s.key === 'boundariesSlipping'));
});

test('shifts: meetings that stop after a steady month are a notable concern; a steady month is steady', () => {
  const before = each([15, 18, 21, 24, 27, 30, 33, 41], (a) => ({ memberId: 'son', day: day(a) }));
  const stopped = shifts.computeShifts(input({ meetings: before }));
  assert.deepEqual(stopped.shifts.map((s: any) => [s.key, s.tone, s.size, s.from, s.to]), [['meetingsDown', 'concern', 'notable', 4, 0]]);
  assert.equal(stopped.trajectory, 'softening');
  const steady = shifts.computeShifts(input({ meetings: [...before, ...each([1, 4, 8, 12], (a) => ({ memberId: 'son', day: day(a) }))] }));
  assert.deepEqual(steady.shifts, []);
  assert.equal(steady.trajectory, 'steady');
  // A helper's own meetings never count as the loved one's.
  const helpers = shifts.computeShifts(input({ meetings: before.map((m) => ({ ...m, memberId: 'mom' })) }));
  assert.deepEqual(helpers.shifts, []);
});

test('shifts: mood, stress and cravings are compared as averages, and need enough check-ins on both sides', () => {
  const base = each([15, 19, 23, 27, 31, 35], (a) => ({ memberId: 'son', day: day(a), mood: 4, stress: 3, craving: 2 }));
  const recent = each([1, 3, 5, 7], (a) => ({ memberId: 'son', day: day(a), mood: 2, stress: 7, craving: 6 }));
  const r = shifts.computeShifts(input({ checkIns: [...base, ...recent] }));
  const by = Object.fromEntries(r.shifts.map((s: any) => [s.key, s]));
  assert.deepEqual([by.moodDown.size, by.moodDown.from, by.moodDown.to], ['notable', 4, 2]);
  assert.equal(by.stressUp.size, 'notable');
  assert.equal(by.cravingUp.size, 'notable');
  assert.equal(r.trajectory, 'slipping');
  // Two recent check-ins say too little to call it a change.
  const thin = shifts.computeShifts(input({ checkIns: [...base, ...recent.slice(0, 2)] }));
  assert.ok(!thin.shifts.some((s: any) => s.key === 'moodDown'));
  // Going the other way reads as better.
  const better = shifts.computeShifts(input({ checkIns: [...base.map((c) => ({ ...c, mood: 2 })), ...recent.map((c) => ({ ...c, mood: 4, stress: 3, craving: 2 }))] }));
  assert.deepEqual(better.shifts.filter((s: any) => s.key === 'moodUp').map((s: any) => s.tone), ['better']);
});

test('shifts: check-ins dropping off, missed appointments, boundaries, money and a quiet family', () => {
  const r = shifts.computeShifts(input({
    checkIns: each([16, 18, 20, 22, 24, 26, 28, 30, 32, 34, 36, 38, 41], (a) => ({ memberId: 'son', day: day(a), mood: 3, stress: 3 })),
    appointments: [...each([2, 6, 9], (a) => ({ memberId: 'son', day: day(a), status: 'missed' })), { memberId: 'son', day: day(40), status: 'attended' }],
    boundaryLogs: [...each([1, 4], (a) => ({ day: day(a), held: false })), { day: day(38), held: true }],
    money: [...each([1, 2, 3], (a) => ({ memberId: 'son', day: day(a) })), { memberId: 'mom', day: day(35) }],
    activity: each([15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 36, 38, 40, 41], (a) => ({ memberId: 'mom', day: day(a) })),
  }));
  const keys = r.shifts.map((s: any) => s.key).sort();
  assert.deepEqual(keys, ['boundariesSlipping', 'checkInsStopped', 'familyQuiet', 'missedAppointments', 'moneyUp']);
  assert.equal(r.shifts.find((s: any) => s.key === 'missedAppointments').size, 'notable');
  // Concerns come first, the biggest first.
  assert.equal(r.shifts[0].size, 'notable');
});

test('shifts: medication counts only doses that were due, and a medicine started mid-window from its start', () => {
  const med = { id: 'med', memberId: 'son', times: 1, startDay: day(60) };
  const all = (from: number, to: number, skip: (a: number) => boolean) => { const out = []; for (let a = from; a <= to; a++) if (!skip(a)) out.push({ medId: 'med', day: day(a) }); return out; };
  // Every dose for four weeks, then half of them for two.
  const dropped = shifts.computeShifts(input({ meds: [med], doses: [...all(15, 42, () => false), ...all(1, 14, (a) => a % 2 === 0)] }));
  assert.deepEqual(dropped.shifts.map((s: any) => [s.key, s.size, s.from, s.to]), [['dosesDown', 'notable', 100, 50]]);
  // Started 20 days ago: the days before it started aren't missed doses.
  const fresh = shifts.computeShifts(input({ meds: [{ ...med, startDay: day(20) }], doses: all(1, 20, () => false), meetings: [{ memberId: 'son', day: day(30) }] }));
  assert.ok(!fresh.shifts.some((s: any) => s.key === 'dosesDown' || s.key === 'dosesUp'));
  // Check-ins that only began three weeks ago are too new to call a change in mood.
  const newCheckIns = shifts.computeShifts(input({
    meetings: [{ memberId: 'son', day: day(40) }],
    checkIns: [...each([15, 16, 17, 18, 19, 20], (a) => ({ memberId: 'son', day: day(a), mood: 5, stress: 1 })), ...each([1, 2, 3, 4], (a) => ({ memberId: 'son', day: day(a), mood: 2, stress: 8 }))],
  }));
  assert.deepEqual(newCheckIns.shifts, []);
  // A family that only began logging doses this week hasn't improved from zero: there was nothing logged to compare with.
  const began = shifts.computeShifts(input({ meds: [{ ...med, startDay: null }], doses: all(1, 6, () => false), meetings: [{ memberId: 'son', day: day(30) }] }));
  assert.ok(!began.shifts.some((s: any) => s.key === 'dosesUp'));
  // Nor one that began sixteen days ago: doses count as due from the first one logged.
  const sixteen = shifts.computeShifts(input({ meds: [{ ...med, startDay: day(200) }], doses: all(1, 16, () => false), meetings: [{ memberId: 'son', day: day(30) }] }));
  assert.ok(!sixteen.shifts.some((s: any) => s.key === 'dosesUp' || s.key === 'dosesDown'));
});

test('shifts: a family is told about a concern once, then again only for something new or after a week', () => {
  const list = [{ key: 'meetingsDown', tone: 'concern', size: 'moderate' }, { key: 'moneyUp', tone: 'concern', size: 'minor' }, { key: 'moodUp', tone: 'better', size: 'notable' }];
  const keys = shifts.alertKeys(list);
  assert.deepEqual(keys, ['meetingsDown']);
  const now = Date.UTC(2026, 10, 15);
  assert.equal(shifts.shouldAlert([], {}, now), false);
  assert.equal(shifts.shouldAlert(keys, {}, now), true);
  assert.equal(shifts.shouldAlert(keys, { alertedAt: now - 3 * 864e5, keys }, now), false);
  assert.equal(shifts.shouldAlert(keys, { alertedAt: now - 8 * 864e5, keys }, now), true);
  assert.equal(shifts.shouldAlert(['cravingUp', 'meetingsDown'], { alertedAt: now - 3 * 864e5, keys }, now), true);
  assert.equal(shifts.shouldAlert(['cravingUp', 'meetingsDown'], { alertedAt: now - 864e5, keys }, now), false);
});

test('shifts: the daily check reads the same things from the family\'s rows as the app reads from its own copy', () => {
  // Every row is read, a page at a time: the API stops at 1,000 without a word, and the newest would be the ones lost.
  const source = readFileSync('supabase/functions/pattern-shifts/index.ts', 'utf8');
  // (The only limit left is the one-row "is there anything older" question.)
  assert.ok(!/\.limit\((?!1\))/.test(source));
  assert.match(source, /await q\.range\(from, from \+ PAGE - 1\)/);
  const fn = loadModule('supabase/functions/pattern-shifts/index.ts', {
    'npm:@supabase/supabase-js@2': { createClient: () => ({}) }, '../_shared/push.ts': { sendPush: async () => ({ sent: 0 }) }, '../_shared/shifts.ts': shifts,
  }, { Deno: { serve() {}, env: { get: () => undefined } } });
  const rows = {
    members: [
      { id: 'son', user_id: 'u1', role: 'recovery', status: 'active', left_at: null }, { id: 'mom', user_id: 'u2', role: 'parent', status: 'active', left_at: null },
      { id: 'gran', user_id: null, role: 'grandparent', status: 'active', left_at: null }, { id: 'gone', user_id: 'u3', role: 'sibling', status: 'active', left_at: '2026-10-01T00:00:00Z' },
      { id: 'waiting', user_id: 'u4', role: 'parent', status: 'pending', left_at: null }, { id: 'asking', user_id: 'u5', role: 'recovery', status: 'pending', left_at: null },
    ],
    meetings: [{ member_id: 'son', date: '2026-11-10' }],
    checkIns: [{ member_id: 'son', day: '2026-11-11', mood: 4, stress: 2, craving: null }],
    appointments: [{ member_id: 'son', at: '2026-11-09T17:00:00+00:00', status: 'missed' }],
    meds: [{ id: 'med', member_id: 'son', times: ['08:00', '20:00'], created_at: '2026-09-01T10:00:00+00:00' }],
    doses: [{ med_id: 'med', day: '2026-11-12' }],
    boundaries: [{ log: [{ day: '2026-11-08', held: false }, { day: 5, held: 'no' }] }, { log: null }],
    money: [{ requester_id: 'son', created_at: '2026-11-07T09:00:00+00:00' }],
    chat: [{ member_id: 'mom', at: '2026-11-13T09:00:00+00:00', kind: 'message' }, { member_id: null, at: '2026-11-13T09:00:00+00:00', kind: 'pause' }, { member_id: 'mom', at: '2026-11-13T10:00:00+00:00', kind: 'pause' }],
  };
  const got = fn.inputFrom(new Date('2026-11-15T16:00:00Z'), rows);
  assert.equal(got.today, '2026-11-15');
  assert.deepEqual(got.recoveryIds, ['son']);
  assert.deepEqual(fn.inputFrom(new Date('2026-11-15T16:00:00Z'), { ...rows, older: { meetings: true } }).older, { meetings: true });
  // Whether each kind goes back further than the six weeks read is asked for the same people the rules count.
  assert.match(source, /any\(admin\.from\('meeting_logs'\)\.select\('id'\)\.eq\('family_id', familyId\)\.in\('member_id', theirs\)\.lt\('date', since\)\)/);
  // Helpers still in the family; only those with an account are told.
  assert.deepEqual(got.helperIds, ['mom', 'gran']);
  assert.deepEqual(got.helperUserIds, ['u2']);
  assert.deepEqual(got.meds, [{ id: 'med', memberId: 'son', times: 2, startDay: '2026-09-01' }]);
  assert.deepEqual(got.appointments, [{ memberId: 'son', day: '2026-11-09', status: 'missed' }]);
  assert.deepEqual(got.boundaryLogs, [{ day: '2026-11-08', held: false }]);
  assert.deepEqual(got.checkIns[0].craving, null);
  // A message, a check-in and a meeting each count once; notices and pauses don't.
  assert.deepEqual(got.activity.map((a: any) => a.memberId), ['mom', 'son', 'son']);
  // Off until it is switched on: nothing is read or claimed.
  assert.match(readFileSync('supabase/functions/pattern-shifts/index.ts', 'utf8'), /if \(Deno\.env\.get\('PATTERN_SHIFT_ALERTS'\) !== 'on'\) return json\(\{ skipped: 'off' \}\);\n  const admin/);
});

/* ---------- meeting finder ---------- */

test('finder: a list entry becomes one small shape, and nothing unsafe in a list reaches a phone', () => {
  const m = N.fromTsml({ name: ' Sunrise <b>Group</b> ', slug: 'sunrise', day: '2', time: '7:00', location: 'Hall', formatted_address: '1 Main St', latitude: '39.74', longitude: -104.99,
    types: ['O', 'ZZZ', 'X', 'O'], conference_url: 'javascript:alert(1)', notes: 'Bring a friend', timezone: 'America/Denver' }, 'Denver');
  assert.equal(m.name, 'Sunrise Group');
  assert.deepEqual([m.day, m.time, m.lat, m.lng, m.inPerson, m.online], [2, '07:00', 39.74, -104.99, true, false]);
  assert.deepEqual(m.tags, ['O', 'X']);
  assert.equal(m.url, undefined);
  assert.equal(N.safeUrl('https://zoom.us/j/1'), 'https://zoom.us/j/1');
  // A link a list still writes as http:// is opened over https, never as written.
  assert.equal(N.safeUrl('http://zoom.us/j/1'), 'https://zoom.us/j/1');
  for (const bad of ['ftp://zoom.us/j/1', 'tel:911', 'https://a b', 'data:text/html,x', 'javascript:alert(1)', '', null]) assert.equal(N.safeUrl(bad), undefined);
  assert.equal(N.fromTsml({ name: 'Shartel &amp; 30th', location: 'St. Luke&#39;s' }, 'x').name, 'Shartel & 30th');
  assert.equal(N.fromTsml({ name: 'A', location: 'St. Luke&#39;s' }, 'x').place, 'St. Luke\'s');
  // Whatever a list puts in its day and time, the id is built from what was understood of them.
  assert.equal(N.fromTsml({ name: 'A', slug: 'a', day: 'x'.repeat(5000), time: 'y'.repeat(5000) }, 'L').id, 'L:a::');
  assert.equal(N.fromTsml({ name: 'Gone', attendance_option: 'inactive' }, 'x'), null);
  assert.equal(N.fromTsml({ name: '' }, 'x'), null);
  // A place closed for now is online-only when there is a way in, and otherwise not listed.
  assert.equal(N.fromTsml({ name: 'Closed', types: ['TC'] }, 'x'), null);
  const online = N.fromTsml({ name: 'Closed', types: ['TC'], conference_url: 'https://zoom.us/j/2' }, 'x');
  assert.deepEqual([online.inPerson, online.online], [false, true]);
});

test('finder: NA days run Sunday = 1, and its formats map onto the same tags', () => {
  const m = N.fromBmlt({ id_bigint: '7', meeting_name: 'Just for Today', weekday_tinyint: '1', start_time: '19:30:00', location_text: 'Church', location_street: '2 Oak', location_municipality: 'Denver', location_province: 'CO',
    latitude: '39.7', longitude: '-105', formats: 'O,WC,BEG,ES,QQ', venue_type: '3', virtual_meeting_link: 'https://zoom.us/j/3', distance_in_miles: '2.345' });
  assert.deepEqual([m.day, m.time, m.address, m.miles, m.inPerson, m.online], [0, '19:30', '2 Oak, Denver, CO', 2.3, true, true]);
  assert.deepEqual(m.tags.sort(), ['BE', 'O', 'S', 'X']);
  assert.equal(N.fromBmlt({ meeting_name: 'Virtual', weekday_tinyint: 7, venue_type: 2 }).inPerson, false);
});

test('finder: nearby keeps what is in reach on the day asked, nearest when there are too many, in time order', () => {
  const at = { lat: 39.74, lng: -104.99 };
  const mk = (id: string, lat: number, d: number, time: string) => ({ id, name: id, day: d, time, place: '', address: '', lat, lng: -104.99, inPerson: true, online: false, tags: [], source: 's' });
  const all = [mk('far', 40.6, 1, '08:00'), mk('late', 39.75, 1, '20:00'), mk('early', 39.78, 1, '07:00'), mk('other-day', 39.74, 2, '07:00'), { ...mk('online', 39.74, 1, '09:00'), inPerson: false, online: true }, mk('late', 39.75, 1, '20:00')];
  const r = N.nearby(all, at, 15, 1, 10);
  assert.deepEqual(r.meetings.map((m: any) => m.id), ['early', 'late']);
  assert.equal(r.truncated, false);
  assert.ok(r.meetings[0].miles > r.meetings[1].miles);
  const one = N.nearby(all, at, 15, 1, 1);
  assert.deepEqual([one.meetings.map((m: any) => m.id), one.truncated], [['late'], true]);
  assert.deepEqual(N.nearby(all, at, 15, null, 10).meetings.map((m: any) => m.id), ['early', 'late', 'other-day']);
});

test('finder: only the AA lists that reach a place are read, and a place none reaches is not "no meetings"', () => {
  const list: any[] = feeds.AA_FEEDS;
  assert.ok(list.length >= 40);
  assert.equal(new Set(list.map((f) => f.id)).size, list.length);
  assert.equal(new Set(list.map((f) => f.url)).size, list.length);
  for (const f of list) {
    assert.match(f.url, /^https:\/\/[a-z0-9.-]+\/wp-admin\/admin-ajax\.php\?action=meetings$/);
    assert.ok(Math.abs(f.lat) <= 90 && Math.abs(f.lng) <= 180 && f.reach >= 15 && f.reach <= 150, f.id);
  }
  assert.equal(N.feedsCovering(list, { lat: 39.74, lng: -104.99 }, 15)[0].name, 'Denver');
  // Fargo, ND: no open AA list reaches it.
  assert.deepEqual(N.feedsCovering(list, { lat: 46.88, lng: -96.79 }, 15), []);
  for (const u of [feeds.NA_SEARCH, feeds.AA_ONLINE, ...Object.values(feeds.NATIONAL).map((n: any) => n.url)]) assert.match(u, /^https:\/\//);
});

test('finder: a weekly online meeting is placed at its next start in its own time zone', () => {
  // Sunday 2026-11-15 17:00 UTC is 10:00 in Denver (UTC-7 after the fall change).
  const now = Date.UTC(2026, 10, 15, 17, 0);
  assert.equal(new Date(N.nextStart(0, '12:00', 'America/Denver', now)).toISOString(), '2026-11-15T19:00:00.000Z');
  // Already past today: next week.
  assert.equal(new Date(N.nextStart(0, '09:00', 'America/Denver', now)).toISOString(), '2026-11-22T16:00:00.000Z');
  // The hour is right on either side of a clock change: 3:00 a.m. on the Sunday clocks go back, 3:30 the Sunday they go forward.
  assert.equal(new Date(N.nextStart(0, '03:00', 'America/New_York', Date.UTC(2026, 9, 31, 12))).toISOString(), '2026-11-01T08:00:00.000Z');
  assert.equal(new Date(N.nextStart(0, '03:30', 'America/New_York', Date.UTC(2027, 2, 13, 12))).toISOString(), '2027-03-14T07:30:00.000Z');
  assert.equal(new Date(N.nextStart(0, '06:00', 'America/Los_Angeles', Date.UTC(2026, 9, 31, 12))).toISOString(), '2026-11-01T14:00:00.000Z');
  // One that began five minutes ago can still be joined; a zone nobody knows is left out, not guessed.
  assert.equal(new Date(N.nextStart(0, '09:55', 'America/Denver', now)).toISOString(), '2026-11-15T16:55:00.000Z');
  assert.equal(N.nextStart(0, '12:00', 'Mars/Olympus', now), null);
  const mk = (id: string, d: number, time: string, url?: string) => ({ id, name: id, day: d, time, place: '', address: '', inPerson: false, online: true, url, tags: [], source: 's', timezone: 'America/Denver' });
  const soon = N.onlineSoon([mk('tomorrow-late', 1, '23:00', 'https://x.org/a'), mk('noon', 0, '12:00', 'https://x.org/b'), mk('no-way-in', 0, '13:00'), mk('evening', 0, '18:00', 'https://x.org/c')], now, 24, 10);
  assert.deepEqual(soon.meetings.map((m: any) => m.id), ['noon', 'evening']);
  assert.equal(soon.meetings[0].startsAt, '2026-11-15T19:00:00.000Z');
});

/* ---------- location check-ins ---------- */

const NOW = Date.UTC(2026, 10, 15, 18);
const iso = (minutesAgo: number) => new Date(NOW - minutesAgo * 60e3).toISOString();
const person = (id: string, role = 'parent', extra: Record<string, unknown> = {}) => ({ id, name: id, role, relation: '', color: '#000', userId: `u-${id}`, status: 'active', ...extra });
const request = (over: Record<string, unknown> = {}) => ({ id: 'r1', requesterId: 'mom', targetId: 'son', note: '', status: 'pending', createdAt: iso(10), expiresAt: iso(-110), ...over });

test('location: only helpers ask, and only someone who turned asking on for themselves', () => {
  const members = [person('son', 'recovery'), person('mom'), person('dad'), person('gran', 'grandparent', { userId: undefined }), person('gone', 'sibling', { left: true })];
  const s = { members, locationSharing: [{ memberId: 'son', since: iso(999) }, { memberId: 'dad', since: iso(999) }, { memberId: 'gran', since: iso(999) }, { memberId: 'gone', since: iso(999) }] };
  assert.deepEqual(L.canAsk(s, members[1]).map((m: any) => m.id), ['son', 'dad']);
  // The person in recovery asks nobody, so a helper's whereabouts never reach them.
  assert.deepEqual(L.canAsk(s, members[0]), []);
  assert.equal(L.sharingOn(s, 'mom'), false);
  // A professional in the family neither asks nor is asked (the picker never lists them).
  const withPro = { members: [...members, person('coach', 'professional')], locationSharing: [...s.locationSharing, { memberId: 'coach', since: iso(9) }] };
  assert.deepEqual(L.canAsk(withPro, members[1]).map((m: any) => m.id), ['son', 'dad']);
  assert.deepEqual(L.canAsk(withPro, withPro.members[5]), []);
  // The demo's family has no accounts: there, turning it on is enough.
  assert.deepEqual(L.canAsk({ ...s, members: members.map((m) => ({ ...m, userId: undefined })) }, members[1], true).map((m: any) => m.id), ['son', 'dad', 'gran']);
});

test('location: a request lapses unanswered, one waits at a time, and a person is not asked all day', () => {
  assert.equal(L.requestState(request(), NOW), 'pending');
  assert.equal(L.requestState(request({ expiresAt: iso(1) }), NOW), 'expired');
  assert.equal(L.requestState(request({ status: 'shared', expiresAt: iso(1) }), NOW), 'shared');
  const s = { locationRequests: [request(), request({ id: 'old', expiresAt: iso(5) })] };
  assert.deepEqual(L.waitingFor(s, 'son', NOW).map((r: any) => r.id), ['r1']);
  assert.equal(L.askBlocked(s, 'mom', 'son', NOW), 'waiting');
  assert.equal(L.askBlocked(s, 'dad', 'son', NOW), null);
  const many = { locationRequests: Array.from({ length: 6 }, (_, i) => request({ id: `a${i}`, status: 'declined', createdAt: iso(60 * (i + 1)), expiresAt: iso(60 * (i + 1) - 120) })) };
  assert.equal(L.askBlocked(many, 'mom', 'son', NOW), 'limit');
});

test('location: a check-in can be checked out of the same day, and a meeting search never sends an exact point', () => {
  const c = (over: Record<string, unknown> = {}) => ({ id: 'c1', memberId: 'son', kind: 'checkin', label: '', at: iso(30), lat: 1, lng: 2, ...over });
  assert.equal(L.openCheckin({ locationCheckins: [c()] }, 'son', NOW).id, 'c1');
  assert.equal(L.openCheckin({ locationCheckins: [c({ outAt: iso(5) })] }, 'son', NOW), undefined);
  assert.equal(L.openCheckin({ locationCheckins: [c({ at: iso(13 * 60) })] }, 'son', NOW), undefined);
  assert.equal(L.openCheckin({ locationCheckins: [c()] }, 'mom', NOW), undefined);
  assert.equal(L.stayMinutes(c({ outAt: iso(-45) })), 75);
  assert.equal(L.stayMinutes(c()), undefined);
  assert.equal(L.checkinFor({ locationCheckins: [c({ meetingLogId: 'log' })] }, 'log').id, 'c1');
  assert.deepEqual(L.coarse({ lat: 39.739236, lng: -104.990251 }), { lat: 39.74, lng: -104.99 });
  assert.ok(Math.abs(L.milesBetween({ lat: 39.74, lng: -104.99 }, { lat: 40.02, lng: -105.27 }) - 24.3) < 1);
  assert.match(L.mapsUrl({ lat: 1.5, lng: 2.5 }, 'A & B', true), /^https:\/\/maps\.apple\.com\/\?ll=1\.50000,2\.50000&q=A%20%26%20B$/);
});

test('location: the screens keep the same rules the server does, and the build asks for "while using" access only', () => {
  const meetings = readFileSync('app/tools/meetings.tsx', 'utf8');
  // A helper's check-in on a meeting log is never shown to the person in recovery (the demo holds everyone's rows).
  // It also counts only for the person who made it, and a try that records no place takes an earlier try's check-in off the log.
  assert.match(meetings, /const checkin = linked && linked\.memberId === m\.memberId && \(linked\.memberId === me\.id \|\| me\.role !== 'recovery'\) \? linked : undefined;/);
  assert.match(meetings, /s\.locationCheckins\.filter\(\(c\) => !\(c\.meetingLogId === id && c\.memberId === me\.id\)\)/);
  // A place read for an earlier try is read again after two minutes, and forgotten when the sheet closes.
  assert.match(meetings, /Date\.now\(\) - placeRead\.current\.readAt > 2 \* 60e3/);
  assert.match(meetings, /setOpen\(false\); setFailed\(null\); placeRead\.current = null;/);
  // Deleting a log takes its check-in out of what the phone holds too.
  assert.match(meetings, /locationCheckins: s\.locationCheckins\.filter\(\(c\) => c\.meetingLogId !== m\.id\)/);
  const screen = readFileSync('app/tools/location.tsx', 'utf8');
  // A save that landed with its answer lost: the next one gets its own id.
  assert.match(screen, /if \(state\.locationCheckins\.some\(\(c\) => c\.id === newCheckin\.current\)\) newCheckin\.current = null;/);
  assert.match(screen, /if \(state\.locationRequests\.some\(\(r\) => r\.id === newRequest\.current\)\) newRequest\.current = null;/);
  const plugin = JSON.parse(readFileSync('app.json', 'utf8')).expo.plugins.find((p: any) => Array.isArray(p) && p[0] === 'expo-location')[1];
  assert.deepEqual([plugin.locationAlwaysAndWhenInUsePermission, plugin.locationAlwaysPermission, plugin.isIosBackgroundLocationEnabled, plugin.isAndroidBackgroundLocationEnabled], [false, false, false, false]);
  assert.ok(plugin.locationWhenInUsePermission.length > 40);
});

/* ---------- documents and releases ---------- */

test('documents: a path stays in its family folder, and a file is one of the four types the vault takes', () => {
  assert.equal(D.isDocumentPath('fam/doc-1.pdf', 'fam'), true);
  for (const bad of ['', 'fam', '/fam/x.pdf', 'fam/../other/x.pdf', 'https://evil.example/x.pdf', 'other/x.pdf', 'fam//x.pdf', 'fam\\x.pdf']) assert.equal(D.isDocumentPath(bad, 'fam'), false, bad);
  assert.equal(D.documentPath('fam', 'doc', 'image/png', 5), 'fam/doc-5.png');
  assert.equal(D.docTypeOf('application/pdf', 'x'), 'application/pdf');
  assert.equal(D.docTypeOf(undefined, 'Plan.PDF'), 'application/pdf');
  assert.equal(D.docTypeOf('image/jpg', 'a.jpg'), 'image/jpeg');
  assert.equal(D.docTypeOf('application/zip', 'a.pdf'), null);
  assert.equal(D.docTypeOf(undefined, 'notes.docx'), null);
  assert.equal(D.fileSize(840 * 1024), '840 KB');
  assert.equal(D.fileSize(2.4 * 1024 * 1024), '2.4 MB');
});

test('documents: the person in recovery never sees a helpers-only document, and "only me" is only me', () => {
  const doc = (id: string, uploadedBy: string, audience: string) => ({ id, uploadedBy, audience, title: id, category: 'other', path: `fam/${id}.pdf`, mime: 'application/pdf', sizeBytes: 1, sharePro: false, createdAt: `2026-11-1${id.length}` });
  const s = { documents: [doc('fam', 'mom', 'family'), doc('help', 'mom', 'helpers'), doc('moms', 'mom', 'mine'), doc('sons', 'son', 'mine')] };
  const son = person('son', 'recovery');
  const dad = person('dad');
  assert.deepEqual(D.visibleDocuments(s, son).map((d: any) => d.id).sort(), ['fam', 'sons']);
  assert.deepEqual(D.visibleDocuments(s, dad).map((d: any) => d.id).sort(), ['fam', 'help']);
  assert.deepEqual(D.audiencesFor(son), ['family', 'mine']);
  assert.deepEqual(D.audiencesFor(dad), ['helpers', 'family', 'mine']);
  // Whoever added it removes it; a parent or partner too, unless it is someone's own.
  assert.equal(D.canRemoveDocument(s.documents[1], dad, true), true);
  assert.equal(D.canRemoveDocument(s.documents[1], dad, false), false);
  assert.equal(D.canRemoveDocument(s.documents[3], dad, true), false);
  assert.equal(D.canRemoveDocument(s.documents[3], son, false), true);
});

test('documents: a release is read by its signer and the people it names, and is good through its last day', () => {
  const rel = (over: Record<string, unknown> = {}) => ({ id: 'r', signerId: 'son', recipients: ['mom'], expiresOn: '2026-11-15', signedAt: '2026-01-01T00:00:00Z', ...over });
  assert.equal(D.releaseState(rel(), '2026-11-15'), 'active');
  assert.equal(D.releaseState(rel(), '2026-11-16'), 'expired');
  assert.equal(D.releaseState(rel({ revokedAt: '2026-02-01T00:00:00Z' }), '2026-11-15'), 'revoked');
  const s = { releases: [rel()] };
  assert.equal(D.visibleReleases(s, person('son', 'recovery')).length, 1);
  assert.equal(D.visibleReleases(s, person('mom')).length, 1);
  assert.equal(D.visibleReleases(s, person('dad')).length, 0);
});

/* ---------- saving: what the app sends for each of these ---------- */

function recordingSb(log: any[]) {
  const q = (table: string, op: string, value?: any) => {
    const entry: any = { table, op, value, where: {} };
    log.push(entry);
    const chain: any = { eq: (c: string, v: any) => { entry.where[c] = v; return chain; }, select: () => chain, then: (r: any) => r({ error: null, data: [{ id: 'x' }] }) };
    return chain;
  };
  return { from: (t: string) => ({ insert: (v: any) => q(t, 'insert', v), update: (v: any) => q(t, 'update', v), delete: () => q(t, 'delete') }) };
}
const emptyState = (): any => ({ familyId: 'fam', members: [], meetingGoals: {}, financeRules: {}, relapsePlan: {}, outreachRotation: {}, riskDates: [], stage: 'recovery', recoveryStartDay: '2026-01-01',
  locationSharing: [], locationRequests: [], locationCheckins: [], documents: [], releases: [] });

test('saving: asking sends no times of its own, an answer sends only the answer, and each tells the other person', async () => {
  const log: any[] = [];
  const prev = emptyState();
  const asked = { ...prev, locationRequests: [request()] };
  const first = await sync.pushDiff(recordingSb(log), prev, asked);
  assert.deepEqual(log[0].value, { id: 'r1', family_id: 'fam', requester_id: 'mom', target_id: 'son', note: '', status: 'pending', lat: null, lng: null, accuracy_m: null, place: null });
  assert.deepEqual(first.events, [{ event: 'location_request', id: 'r1' }]);

  log.length = 0;
  const answered = { ...asked, locationRequests: [request({ status: 'shared', lat: 39.7, lng: -105, accuracyM: 12, place: 'Main St', respondedAt: iso(0) })] };
  const second = await sync.pushDiff(recordingSb(log), asked, answered);
  assert.deepEqual([log[0].op, log[0].value, log[0].where], ['update', { status: 'shared', lat: 39.7, lng: -105, accuracy_m: 12, place: 'Main St' }, { id: 'r1' }]);
  assert.deepEqual(second.events, [{ event: 'location_answer', id: 'r1' }]);

  // Taking a request back deletes it only while it is still waiting.
  log.length = 0;
  await sync.pushDiff(recordingSb(log), asked, prev);
  assert.deepEqual([log[0].op, log[0].where], ['delete', { id: 'r1', status: 'pending' }]);
});

test('saving: sharing is a row that is there or not; a check-out and a revocation change nothing else', async () => {
  const log: any[] = [];
  const prev = emptyState();
  const on = { ...prev, locationSharing: [{ memberId: 'son', since: iso(0) }] };
  await sync.pushDiff(recordingSb(log), prev, on);
  assert.deepEqual([log[0].op, log[0].value], ['insert', { family_id: 'fam', member_id: 'son' }]);
  log.length = 0;
  await sync.pushDiff(recordingSb(log), on, prev);
  assert.deepEqual([log[0].op, log[0].where], ['delete', { member_id: 'son' }]);

  log.length = 0;
  const cin = { id: 'c1', memberId: 'son', kind: 'meeting', meetingLogId: 'log', label: 'AA', at: iso(60), lat: 1, lng: 2, place: 'Hall' };
  const inState = { ...prev, locationCheckins: [cin] };
  await sync.pushDiff(recordingSb(log), inState, { ...prev, locationCheckins: [{ ...cin, outAt: iso(0), outLat: 1, outLng: 2, outPlace: 'Hall' }] });
  assert.deepEqual([log[0].op, log[0].value], ['update', { out_lat: 1, out_lng: 2, out_place: 'Hall' }]);

  log.length = 0;
  const rel = { id: 'rel', signerId: 'son', provider: 'Clinic', recipients: ['mom'], recipientNames: 'Mom', info: ['attendance'], purpose: 'p', expiresOn: '2027-01-01', signedName: 'Son', signedAt: iso(0), formVersion: 1 };
  await sync.pushDiff(recordingSb(log), prev, { ...prev, releases: [rel] });
  assert.equal(log[0].value.revoked_at, null);
  assert.ok(!('signed_at' in log[0].value));
  log.length = 0;
  await sync.pushDiff(recordingSb(log), { ...prev, releases: [rel] }, { ...prev, releases: [{ ...rel, revokedAt: '2026-11-15T18:00:00.000Z' }] });
  assert.deepEqual([log[0].op, log[0].value], ['update', { revoked_at: '2026-11-15T18:00:00.000Z' }]);
});

test('saving: the new tables are read with the family, listened to, and read back after an edit', () => {
  for (const t of ['location_sharing', 'location_requests', 'location_checkins', 'family_documents', 'info_releases']) assert.ok(sync.SYNCED_TABLES.includes(t), t);
  const migration = readFileSync('supabase/migrations/20261115000000_finder_location_vault_shifts.sql', 'utf8');
  // Each is published for realtime, sends the delete cue, and is in the practice's one-request read.
  assert.match(migration, /foreach t in array array\['location_sharing', 'location_requests', 'location_checkins', 'family_documents', 'info_releases'\]/);
  for (const t of ['location_sharing', 'location_requests', 'location_checkins', 'family_documents', 'info_releases']) assert.ok(migration.includes(`'${t}', (select coalesce(jsonb_agg(to_jsonb(t))`), t);
  // The alert state has row security and no policy: only the server reads or writes it.
  assert.match(migration, /alter table public\.family_shift_alerts enable row level security;\nrevoke all on public\.family_shift_alerts from anon, authenticated;/);
  assert.ok(!/create policy \w+ on public\.family_shift_alerts/.test(migration));
  // The day's count of asks is kept where taking a request back can't erase it, and is the server's alone.
  assert.match(migration, /insert into location_asks \(family_id, requester_id, target_id\) values \(new\.family_id, new\.requester_id, new\.target_id\);/);
  assert.match(migration, /revoke all on public\.location_asks from anon, authenticated;/);
  // Who may ask or sign is settled before any check that could say something about someone else.
  assert.ok(migration.indexOf("raise exception 'you can only ask as yourself") < migration.indexOf("raise exception 'that person is not in this family'"));
  assert.ok(migration.indexOf("raise exception 'you can only sign a release for yourself'") < migration.indexOf("raise exception 'a release can only name people in this family'"));
});

/* ---------- words: every key a screen asks for exists, in both languages ---------- */

const keysOf = (o: any, p = ''): string[] => Object.entries(o).flatMap(([k, v]) => (v && typeof v === 'object' && !Array.isArray(v) ? keysOf(v, `${p}${k}.`) : [`${p}${k}`]));

test('words: English and Spanish have the same keys, and nothing is left empty', () => {
  for (const ns of ['finder', 'location', 'documents', 'shifts', 'tools', 'meetings', 'letters']) {
    const en = json(`src/locales/en/${ns}.json`);
    const es = json(`src/locales/es/${ns}.json`);
    assert.deepEqual(keysOf(en).sort(), keysOf(es).sort(), ns);
    for (const lang of [en, es]) for (const k of keysOf(lang)) {
      const v = k.split('.').reduce((o: any, part) => o[part], lang);
      assert.ok(Array.isArray(v) ? v.length : String(v).trim().length, `${ns}:${k}`);
    }
  }
});

test('words: every fellowship, tag, shift, tool and release item a screen can show has its text', () => {
  const finder = json('src/locales/en/finder.json');
  const { FELLOWSHIPS } = loadModule('src/data/fellowships.ts', {});
  for (const f of FELLOWSHIPS) {
    for (const part of ['name', 'short', 'blurb']) assert.ok(finder.groups[f.key]?.[part], `${f.key}.${part}`);
    for (const url of [f.find, f.online].filter(Boolean)) assert.match(url, /^https:\/\/[a-z0-9.-]+\//);
  }
  // Family fellowships publish no open list: each one is a link, never a search that would come back empty.
  assert.deepEqual(FELLOWSHIPS.filter((f: any) => f.audience === 'family' && f.search), []);
  assert.deepEqual(FELLOWSHIPS.filter((f: any) => f.search).map((f: any) => f.search).sort(), ['aa', 'cma', 'dharma', 'na', 'refuge']);
  for (const tag of N.TAGS) assert.ok(finder.tags[tag], tag);

  const words = json('src/locales/en/shifts.json');
  const source = readFileSync('supabase/functions/_shared/shifts.ts', 'utf8');
  const keys = [...source.matchAll(/add\('(\w+)'/g)].map((m) => m[1]);
  assert.equal(new Set(keys).size, 16);
  for (const k of keys) for (const part of ['title', 'detail', 'prompt']) assert.ok(words.items[k]?.[part], `${k}.${part}`);
  for (const tr of ['improving', 'steady', 'softening', 'slipping', 'unknown']) assert.ok(words.trajectory[tr]?.title && words.trajectory[tr]?.body);

  const tools = json('src/locales/en/tools.json');
  const toolKeys = [...readFileSync('src/data/tools.ts', 'utf8').matchAll(/\{ key: '(\w+)'/g)].map((m) => m[1]);
  for (const k of toolKeys) assert.ok(tools.items[k]?.title && tools.items[k]?.blurb, k);

  const docs = json('src/locales/en/documents.json');
  const types = loadModule('src/types.ts', {});
  for (const k of types.RELEASE_INFO) assert.ok(docs.release.info[k], k);
  for (const k of types.DOC_CATEGORIES) assert.ok(docs.category[k], k);
  // The guide teaches three paragraphs, and the same three names come back from the feedback.
  const letters = json('src/locales/en/letters.json');
  assert.deepEqual(Object.keys(letters.guide).sort(), ['howAffected', 'requestBoundary', 'toggle', 'whyHere']);
  const docAi = readFileSync('supabase/functions/doc-ai/index.ts', 'utf8');
  assert.match(docAi, /enum: \['whyHere', 'howAffected', 'requestBoundary'\]/);
  // A build from before the template still gets the six parts it can name.
  assert.match(docAi, /enum: \['love', 'memories', 'impact', 'noBlame', 'ask', 'bottomLine'\]/);
});

test('words: nothing in the letter guide or the release names a person, a practice or a way to contact one', () => {
  for (const lang of ['en', 'es']) {
    const text = JSON.stringify([json(`src/locales/${lang}/letters.json`).guide, json(`src/locales/${lang}/documents.json`).release]);
    assert.ok(!/freedom|interventions|matt|@|\d{3}[-.\s]\d{3}[-.\s]\d{4}/i.test(text), lang);
  }
});

test('shifts: someone going weekly is not "going less" on the morning of this week\'s meeting', () => {
  const weekly = (last: number) => each([last, last + 7, last + 14, last + 21, last + 28, last + 35, last + 42], (a) => ({ memberId: 'son', day: day(a) }));
  // Last meeting seven days ago, today's not logged yet: one in the last two weeks against a usual two.
  for (const last of [0, 1, 3, 6, 7]) assert.deepEqual(shifts.computeShifts(input({ meetings: weekly(last) })).shifts, [], `last meeting ${last} days ago`);
  // Two weeks missed is a change.
  const missed = shifts.computeShifts(input({ meetings: weekly(14) }));
  assert.deepEqual(missed.shifts.map((s: any) => [s.key, s.from, s.to]), [['meetingsDown', 2, 0]]);
  // Twice a week down to once a week still counts.
  const halved = shifts.computeShifts(input({ meetings: [...each([15, 18, 22, 25, 29, 32, 36, 41], (a) => ({ memberId: 'son', day: day(a) })), ...each([3, 10], (a) => ({ memberId: 'son', day: day(a) }))] }));
  assert.deepEqual(halved.shifts.map((s: any) => [s.key, s.size, s.from, s.to]), [['meetingsDown', 'moderate', 4, 2]]);
});

test('shifts: a person in recovery who was removed counts for nothing, unless they are back under the same name', () => {
  const m = (id: string, over: Record<string, unknown> = {}) => ({ id, role: 'recovery', name: 'Sam', left: false, ...over });
  assert.deepEqual(shifts.shiftRecoveryIds([m('a', { left: true }), { id: 'mom', role: 'parent', name: 'Ann', left: false }]), []);
  // Removed and rejoined: both rows are theirs. A different person who was removed is not.
  assert.deepEqual(shifts.shiftRecoveryIds([m('old', { left: true, name: ' sam ' }), m('new'), m('other', { left: true, name: 'Lee' })]), ['old', 'new']);
  // Two people in recovery, one removed: only the one still here.
  assert.deepEqual(shifts.shiftRecoveryIds([m('sam'), m('lee', { name: 'Lee', left: true })]), ['sam']);
  // Not yet approved, or no name to match on.
  assert.deepEqual(shifts.shiftRecoveryIds([m('asking', { pending: true }), m('here', { name: '' }), m('gone', { name: '', left: true })]), ['here']);

  // The daily check and the app ask the same question of the same rows.
  const fn = loadModule('supabase/functions/pattern-shifts/index.ts', {
    'npm:@supabase/supabase-js@2': { createClient: () => ({}) }, '../_shared/push.ts': { sendPush: async () => ({ sent: 0 }) }, '../_shared/shifts.ts': shifts,
  }, { Deno: { serve() {}, env: { get: () => undefined } } });
  const empty = { meetings: [], checkIns: [], appointments: [], meds: [], doses: [], boundaries: [], money: [], chat: [] };
  const row = (id: string, name: string, left: boolean, role = 'recovery') => ({ id, user_id: `u-${id}`, name, role, status: 'active', left_at: left ? '2026-10-20T00:00:00Z' : null });
  const now = new Date('2026-11-15T16:00:00Z');
  assert.deepEqual(fn.inputFrom(now, { ...empty, members: [row('sam', 'Sam', true), row('mom', 'Ann', false, 'parent')] }).recoveryIds, []);
  assert.deepEqual(fn.inputFrom(now, { ...empty, members: [row('old', 'Sam', true), row('new', 'sam', false), row('lee', 'Lee', true)] }).recoveryIds, ['old', 'new']);
  const app = loadModule('src/lib/shifts.ts', { '../../supabase/functions/_shared/shifts': shifts, './dayKeys': { dayKey: (d: Date) => d.toISOString().slice(0, 10) } });
  const state = (members: unknown[]) => ({ members, meetings: [], checkIns: [], appointments: [], medications: [], doseLogs: [], boundaries: [], financeRequests: [], chat: [] });
  assert.deepEqual(app.shiftInput(state([{ id: 'sam', role: 'recovery', name: 'Sam', left: true }, { id: 'mom', role: 'parent', name: 'Ann' }]), now).recoveryIds, []);
  assert.deepEqual(app.shiftInput(state([{ id: 'old', role: 'recovery', name: 'Sam', left: true }, { id: 'new', role: 'recovery', name: 'sam' }, { id: 'lee', role: 'recovery', name: 'Lee', left: true }]), now).recoveryIds, ['old', 'new']);
});

test('shifts: a medication whose logging lapsed and resumed reads the same in the app and in the daily check', () => {
  const med = { id: 'med', memberId: 'son', times: 1, startDay: day(200) };
  const taken = (from: number, to: number, skip: (a: number) => boolean) => Array.from({ length: to - from + 1 }, (_, i) => from + i).filter((a) => !skip(a)).map((a) => ({ medId: 'med', day: day(a) }));
  // Logged months ago, nothing for ten weeks, every day for two weeks, then every other day.
  const window = [...taken(15, 28, () => false), ...taken(1, 14, (a) => a % 2 === 0)];
  const app = shifts.computeShifts(input({ meds: [med], doses: [...taken(100, 150, () => false), ...window] }));
  // The daily check reads six weeks of doses, plus each medication's first dose ever.
  const server = shifts.computeShifts(input({ meds: [med], doses: [...window, { medId: 'med', day: day(150) }] }));
  assert.deepEqual(server, app);
  assert.deepEqual(app.shifts, []);
  const source = readFileSync('supabase/functions/pattern-shifts/index.ts', 'utf8');
  assert.match(source, /from\('dose_logs'\)\.select\('med_id, day'\)\.eq\('med_id', id\)\.lt\('day', since\)\.order\('day', \{ ascending: true \}\)\.limit\(1\)/);
  assert.match(source, /doses\.push\(\.\.\.firstDoses\.flat\(\)\)/);
});

test('documents: a release that was saved on a lost first try is never sent again as an edit', () => {
  // A signed release can't change (the server keeps the first one and answers as if the edit was saved): the screen
  // must not send the changed form over it and then show something the practice never received.
  const source = readFileSync('app/tools/documents.tsx', 'utf8');
  const sign = source.slice(source.indexOf('const sign = async'), source.indexOf('const revoke ='));
  const landed = sign.indexOf('state.releases.find((r) => r.id === newRelease.current)');
  assert.ok(landed > 0 && landed < sign.indexOf('await save('), 'the check comes before anything is saved');
  assert.match(sign, /else if \(landed\) \{[\s\S]*?newRelease\.current = null;[\s\S]*?if \(!unchanged\) setProblem\(t\('release\.savedAsFirstSigned'\)\);\s*return;/);
  // One since revoked is over (a new release is signed), and the term, purpose and name count as changes too.
  assert.match(sign, /if \(landed\?\.revokedAt\) newRelease\.current = null;/);
  assert.match(sign, /landed\.expiresOn === expiresOn && landed\.purpose === [\s\S]*?landed\.signedName === /);
  for (const lang of ['en', 'es']) assert.ok(json(`src/locales/${lang}/documents.json`).release.savedAsFirstSigned);
});

test('finder: a place is covered when a list has a meeting right there, not because a wide list reaches it', () => {
  const at = { lat: 42.36, lng: -71.06 }; // Boston, inside the circle Maine's list reaches
  const m = (id: string, lat: number, lng: number, over: Record<string, unknown> = {}) => ({ id, name: id, day: 1, time: '19:00', place: '', address: '', lat, lng, inPerson: true, online: false, tags: [], source: 'Maine', ...over });
  const portland = [m('a', 43.66, -70.26), m('b', 43.65, -70.25), m('c', 43.68, -70.3), m('d', 43.7, -70.2)];
  assert.equal(N.coversPlace(portland, at), false);
  assert.equal(N.coversPlace([], at), false);
  // A neighbour's meetings a town away don't make this place covered (San Francisco from the East Bay's list)...
  assert.equal(N.coversPlace([m('n1', 42.36, -71.2), m('n2', 42.45, -71.2)], at), false);
  // ...one in-person meeting right here does, as in a small town with a single weekly meeting.
  assert.equal(N.coversPlace([...portland, m('x', 42.39, -71.1)], at), true);
  assert.equal(N.coversPlace([m('online', 42.36, -71.06, { inPerson: false, online: true })], at), false);
  assert.equal(N.coversPlace([m('nowhere', 42.36, -71.06, { lat: undefined, lng: undefined })], at), false);
  // The lists read for a place reach a quarter past each list's usual extent (College Station, on Houston's list).
  const houston = { id: 'h', name: 'Houston', state: 'Texas', url: 'https://example.org', lat: 29.76, lng: -95.37, reach: 70 };
  const collegeStation = { lat: 30.63, lng: -96.33 };
  assert.ok(N.miles(collegeStation, houston) > 75);
  assert.deepEqual(N.feedsCovering([houston], collegeStation, 5).map((f: any) => f.id), ['h']);
  assert.deepEqual(N.feedsCovering([houston], { lat: 32.78, lng: -96.8 }, 15), []); // Dallas is not Houston's
  const source = readFileSync('supabase/functions/meetings/index.ts', 'utf8');
  assert.match(source, /const covered = coversPlace\(read, at\);/);
  // A failed list is an error only when nothing that answered covers the place (two offices can overlap).
  assert.match(source, /if \(!covered && failedHere\) throw new Error/);
  // An answer that isn't a list, or a list with nothing in it, is a fault on the list's side, never "no meetings".
  assert.match(source, /if \(!rows \|\| !rows\.length\) throw/);
  assert.equal((source.match(/if \(!Array\.isArray\(data\)\) throw/g) ?? []).length, 2);
  // Who an online AA meeting is for is given apart, as `communities`.
  const online = N.fromOiaa({ name: 'Women in the Solution', conference_url: 'https://zoom.us/j/1', nextEventUTC: '2026-11-16T02:00:00Z', types: ['O'], communities: ['W'] });
  assert.ok(online.tags.includes('W'));
});

test('shifts: the daily check tells a family only what their phones also show, whatever US clock they are on', () => {
  const fn = loadModule('supabase/functions/pattern-shifts/index.ts', {
    'npm:@supabase/supabase-js@2': { createClient: () => ({}) }, '../_shared/push.ts': { sendPush: async () => ({ sent: 0 }) }, '../_shared/shifts.ts': shifts,
  }, { Deno: { serve() {}, env: { get: () => undefined } } });
  const members = [{ id: 'son', user_id: 'u1', name: 'Sam', role: 'recovery', status: 'active', left_at: null }, { id: 'mom', user_id: 'u2', name: 'Ann', role: 'parent', status: 'active', left_at: null }];
  const empty = { members, meetings: [], checkIns: [], appointments: [] as unknown[], meds: [], doses: [], boundaries: [], money: [], chat: [] };
  const now = new Date('2026-11-15T16:00:00Z');
  const appt = (at: string, status: string) => ({ member_id: 'son', at, status });
  // Los Angeles: missed on Nov 1 at 5 pm (already Nov 2 in UTC) and on Nov 14. Counted in UTC both are in the last two
  // weeks; on the family's phones the first is fifteen days back, and nothing shows.
  const edge = { ...empty, appointments: [appt('2026-10-15T18:00:00+00:00', 'attended'), appt('2026-11-02T01:00:00+00:00', 'missed'), appt('2026-11-14T22:00:00+00:00', 'missed')] };
  assert.deepEqual(shifts.alertKeys(shifts.computeShifts(fn.inputFrom(now, edge)).shifts), ['missedAppointments']);
  assert.deepEqual(shifts.alertKeys(shifts.computeShifts(fn.inputFrom(now, edge, -8)).shifts), []);
  assert.deepEqual(fn.sharedAlertKeys(now, edge), []);
  // Two missed well inside the last two weeks is the same on every clock, and is told.
  const clear = { ...empty, appointments: [appt('2026-10-15T18:00:00+00:00', 'attended'), appt('2026-11-10T18:00:00+00:00', 'missed'), appt('2026-11-13T18:00:00+00:00', 'missed')] };
  assert.deepEqual(fn.sharedAlertKeys(now, clear), ['missedAppointments']);
  assert.ok(fn.PHONE_OFFSETS.includes(0) && fn.PHONE_OFFSETS.includes(-8) && fn.PHONE_OFFSETS.includes(-5) && fn.PHONE_OFFSETS.includes(-10));
  // A medication's start day is counted on the same clock as the phone's.
  const med = { ...empty, meds: [{ id: 'med', member_id: 'son', times: ['08:00'], created_at: '2026-11-02T01:00:00+00:00' }] };
  assert.equal(fn.inputFrom(now, med, -8).meds[0].startDay, '2026-11-01');
  assert.equal(fn.inputFrom(now, med).meds[0].startDay, '2026-11-02');
  const source = readFileSync('supabase/functions/pattern-shifts/index.ts', 'utf8');
  assert.match(source, /const keys = sharedAlertKeys\(now, rows\);/);
});

test('shifts: a quiet family is counted in days someone was active, not in messages', () => {
  // Steady helpers (three days a week) and one evening of forty messages three weeks ago: still steady.
  const steady = each([1, 3, 5, 8, 10, 12, 15, 17, 19, 22, 24, 26, 29, 31, 33, 36, 38, 41], (a) => ({ memberId: 'mom', day: day(a) }));
  const burst = Array.from({ length: 40 }, () => ({ memberId: 'dad', day: day(21) }));
  assert.deepEqual(shifts.computeShifts(input({ activity: [...steady, ...burst] })).shifts, []);
  // Active most days, then nearly nothing: that is quiet, however few messages each day held.
  const before = each([14, 15, 17, 18, 20, 21, 23, 24, 26, 27, 29, 30, 32, 33, 35, 36, 38, 39, 41], (a) => ({ memberId: 'mom', day: day(a) }));
  const quiet = shifts.computeShifts(input({ activity: [...before, { memberId: 'mom', day: day(6) }] }));
  assert.deepEqual(quiet.shifts.map((s: any) => [s.key, s.size, s.to]), [['familyQuiet', 'moderate', 1]]);
  assert.deepEqual(shifts.computeShifts(input({ activity: before })).shifts.map((s: any) => [s.key, s.size]), [['familyQuiet', 'notable']]);
});

test('shifts: a concern that comes and goes is not new each time it comes back', () => {
  const DAY = 864e5;
  const t0 = Date.UTC(2026, 10, 1, 16);
  // Told about A on day 0; A drops out on day 1 and B appears on day 2: B is new, and A stays remembered.
  assert.deepEqual(shifts.keysToRemember(['meetingsDown'], {}, t0), ['meetingsDown']);
  assert.equal(shifts.shouldAlert(['moneyUp'], { alertedAt: t0, keys: ['meetingsDown'] }, t0 + 2 * DAY), true);
  const day2 = shifts.keysToRemember(['moneyUp'], { alertedAt: t0, keys: ['meetingsDown'] }, t0 + 2 * DAY);
  assert.deepEqual(day2, ['meetingsDown', 'moneyUp']);
  // A is back on day 4: already told this week, so no push (before, it counted as new again every other day).
  assert.equal(shifts.shouldAlert(['meetingsDown'], { alertedAt: t0 + 2 * DAY, keys: day2 }, t0 + 4 * DAY), false);
  // After a week, what was told before is forgotten and only what is told now is kept.
  assert.deepEqual(shifts.keysToRemember(['meetingsDown'], { alertedAt: t0, keys: ['moneyUp'] }, t0 + 8 * DAY), ['meetingsDown']);
  const source = readFileSync('supabase/functions/pattern-shifts/index.ts', 'utf8');
  assert.match(source, /alerted_keys: remembered/);
  // Each clock is counted with its own "today", so the check is right whatever hour it runs.
  assert.match(source, /today: dayAt\(now\.toISOString\(\), hours\),/);
});

test('location: a rough point is shown as an area, and someone in the family as a professional is not a helper for it', () => {
  assert.equal(L.isApproximate(undefined), false);
  assert.equal(L.isApproximate(65), false);
  assert.equal(L.isApproximate(500), false);
  assert.equal(L.isApproximate(3200), true);
  const place = readFileSync('src/lib/place.ts', 'utf8');
  assert.match(place, /nameOf\(lat, lng, isApproximate\(accuracyM\)\)/);
  assert.match(place, /const street = rough \? '' :/);
  const screen = readFileSync('app/tools/location.tsx', 'utf8');
  assert.match(screen, /const seesFamily = helper && me\.role !== 'professional';/);
  assert.match(screen, /c\.memberId === me\.id \|\| seesFamily\)/);
  assert.match(screen, /const nowMs = serverNowMs\(useNow\(\)\);/);
  const sql = readFileSync('supabase/migrations/20261116000000_location_helpers_only.sql', 'utf8');
  assert.equal((sql.match(/not public\.i_am_family_professional\(family_id\)/g) ?? []).length, 2);
  assert.match(sql, /or i_am_family_professional\(new\.family_id\) then/);
  for (const lang of ['en', 'es']) {
    const loc = json(`src/locales/${lang}/location.json`);
    assert.ok(loc.place.approx.includes('{{place}}') && loc.place.approxUnnamed && loc.here.another && loc.today.answered.includes('{{name}}') && loc.today.answeredSub);
    assert.ok(json(`src/locales/${lang}/meetings.json`).checkIn.near.includes('{{place}}'));
  }
});

test('photos: a library photo is asked for in a format every screen can open, wherever one is picked', () => {
  // The picker otherwise hands back Apple's HEIC bytes, which were then stored and sent labelled as JPEG.
  for (const file of ['src/lib/documents.ts', 'src/lib/receipts.ts', 'src/lib/docAi.ts', 'app/(tabs)/coach.tsx']) {
    assert.match(readFileSync(file, 'utf8'), /preferredAssetRepresentationMode: ImagePicker\.UIImagePickerPreferredAssetRepresentationMode\.Compatible/, file);
  }
  // The finder's "I went" logs today's date: it is offered only for a meeting that is today's.
  assert.match(readFileSync('app/tools/meeting-finder.tsx', 'utf8'), /\(m\.startsAt \? startsToday : m\.day == null \|\| m\.day === today\) \? \(/);
});
