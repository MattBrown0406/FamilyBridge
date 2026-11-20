import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadModule } from './helpers/module';
import { median as realMedian } from '../src/lib/signals';
import * as serverClock from '../src/lib/serverClock';

const i18n = { t: (k: string) => k, language: 'en' };
const errors = loadModule('src/lib/errors.ts', { '@/i18n': { __esModule: true, default: i18n } });

test('free AI: running out of the free allowance shows the server sentence; other Plus refusals keep the generic text', () => {
  const base = { status: 403, code: 'plus_required' };
  assert.equal(errors.aiFailureText({ ...base, error: 'You have used today’s free questions.', reason: 'free_limit' }), 'You have used today’s free questions.');
  assert.equal(errors.aiFailureText({ ...base, error: 'AI features are part of Family Plus.', reason: null }), 'common:errors.plusRequired');
  assert.equal(errors.aiFailureText({ status: 0, error: null, code: null, reason: null }), 'auth:errors.network');
});

const { firstStep } = loadModule('src/lib/firstStep.ts', {});

test('first step: a provider code wins, then the step answers what is hardest for the stage', () => {
  assert.equal(firstStep('active', 'money', ' ab12cd34 ').href, '/tools/professionals?code=AB12CD34');
  assert.equal(firstStep('active', 'safety').href, '/tools/naloxone');
  assert.equal(firstStep('active', 'treatment').ask, 'getHelp');
  assert.equal(firstStep('treatment', undefined).ask, 'treatment');
  assert.equal(firstStep('treatment', 'treatment').href, '/tools/aftercare');
  // Without Plus or a free AI allowance, AI steps become a check-in (not the upgrade screen); others stay.
  assert.equal(firstStep('active', 'treatment', null, false).key, 'checkin');
  assert.equal(firstStep('active', 'talking', null, false).key, 'checkin');
  assert.equal(firstStep('active', 'safety', null, false).key, 'naloxone');
  // Discharge papers are read by AI that only Plus has (a free Coach question doesn't cover it).
  assert.equal(firstStep('treatment', 'treatment', null, true, false).key, 'appointments');
  assert.equal(firstStep('treatment', 'treatment', null, false).key, 'appointments');
  assert.equal(firstStep('recovery', 'relapse').href, '/tools/relapse-plan');
  assert.equal(firstStep('active', 'relapse').ask, 'relapse');
  assert.equal(firstStep('recovery', undefined).key, 'askStart');
  for (const f of ['safety', 'treatment', 'talking', 'money', 'boundaries', 'relapse', 'myself'])
    for (const s of ['active', 'treatment', 'recovery']) assert.ok(firstStep(s, f).href.startsWith('/'), `${s}/${f}`);
});

const links = loadModule('src/lib/links.ts', {});

test('invite and connect links carry a clean code; only code-shaped paths are accepted', () => {
  assert.match(links.inviteLink(' ab12-cd34 '), /\/join\/AB12CD34$/);
  assert.match(links.connectLink('fam7x9q2'), /\/connect\/FAM7X9Q2$/);
  assert.ok(links.inviteLink('X').startsWith('https://'));
  assert.equal(links.codeFromPath('ab12cd34'), 'AB12CD34');
  assert.equal(links.codeFromPath(['ab12cd34']), 'AB12CD34');
  assert.equal(links.codeFromPath('abc'), null);
  assert.equal(links.codeFromPath('<script>alert(1)</script>'), null);
  assert.equal(links.codeFromPath(undefined), null);
});

const careMap = { isLinkLive: (l: { status: string; expiresAt?: string }, now = Date.now()) => l.status === 'active' && (!l.expiresAt || new Date(l.expiresAt).getTime() > now), serverNowMs: (now = Date.now()) => now };
const offers = loadModule('src/lib/serviceOffers.ts', { '@/store/careMap': careMap });

test('service offers: hidden while a practice works with the family; coaching follows a recently ended SOS', () => {
  const now = Date.parse('2026-10-31T12:00:00Z');
  const ago = (days: number) => new Date(now - days * 864e5).toISOString();
  const care = (links: object[]) => ({ links, orgs: [], staff: [], tasks: [], messages: [], sessions: [] });
  assert.equal(offers.offersAllowed(undefined, now), false);
  assert.equal(offers.offersAllowed(care([{ status: 'active', kind: 'ongoing' }]), now), false);
  assert.equal(offers.offersAllowed(care([{ status: 'revoked', kind: 'ongoing', revokedAt: ago(30) }]), now), true);
  assert.equal(offers.offersAllowed(care([{ status: 'active', kind: 'crisis', expiresAt: ago(-0.5) }]), now), true);
  // An open SOS session is not "after SOS"; one that ended 3 days ago is; one from a month ago is not.
  assert.equal(offers.recentSosEnded(care([{ status: 'active', kind: 'crisis', expiresAt: ago(-0.5) }]), now), false);
  assert.equal(offers.recentSosEnded(care([{ status: 'active', kind: 'crisis', expiresAt: ago(3) }]), now), true);
  assert.equal(offers.recentSosEnded(care([{ status: 'revoked', kind: 'crisis', revokedAt: ago(30) }]), now), false);
});

test('service links carry UTM tags so each brand can see which app moment sent the family', () => {
  assert.equal(links.tracked('https://example.com/x', 'meetings'), 'https://example.com/x?utm_source=familybridge&utm_medium=app&utm_campaign=meetings');
  assert.equal(links.tracked('https://example.com/x?a=1#top', 'after_sos'), 'https://example.com/x?a=1&utm_source=familybridge&utm_medium=app&utm_campaign=after_sos#top');
});

const bulk = loadModule('src/lib/bulkInvite.ts', {});

test('bulk invite: says how many families past the limit were left out, repeats not counted', () => {
  const lines = Array.from({ length: 205 }, (_, i) => `Family ${i}`);
  const rows = bulk.parseInviteList([...lines, 'Family 204', 'Family 0'].join('\n'));
  assert.equal(rows.length, 200);
  assert.equal(rows.dropped, 5);
  assert.equal(bulk.parseInviteList('One\nTwo').dropped, 0);
  assert.ok(Array.isArray(rows), 'still a plain list of rows');
});

test('bulk invite: punctuation around a pasted address is not part of it', () => {
  const rows = bulk.parseInviteList('Sam, sam@example.org.\nAna (ana@example.org)\nLee: lee@example.org!\nMo "mo@example.co.uk",\nnot an address a@b..');
  assert.deepEqual(rows.map((r: any) => r.email), ['sam@example.org', 'ana@example.org', 'lee@example.org', 'mo@example.co.uk', null]);
  assert.deepEqual(rows.map((r: any) => r.name), ['Sam', 'Ana', 'Lee:', 'Mo', 'not an address a@b..']);
});

test('bulk invite: one family per line, with or without an email, no blanks or repeats', () => {
  const rows = bulk.parseInviteList('Jordan Lee, Jordan@Example.com\n\n  The Rivera family \nSam <sam@example.org>\nJordan Lee, jordan@example.com\nsolo@example.net');
  assert.deepEqual(rows, [
    { name: 'Jordan Lee', email: 'jordan@example.com' },
    { name: 'The Rivera family', email: null },
    { name: 'Sam', email: 'sam@example.org' },
    { name: 'solo', email: 'solo@example.net' },
  ]);
  assert.equal(bulk.mailtoFor(rows[1], 's', 'b'), null);
  assert.equal(bulk.mailtoFor(rows[2], 'Hi there', 'a&b'), 'mailto:sam%40example.org?subject=Hi%20there&body=a%26b');
});

test('QR code: the connect link encodes to a square grid of dark runs', async () => {
  const { qrRuns } = await import('../src/lib/qr');
  const q = qrRuns('https://app.familybridgeapp.com/connect/AB12CD34');
  assert.ok(q.size >= 21 && (q.size - 17) % 4 === 0);
  assert.equal(q.rows.length, q.size);
  // Finder pattern: the top-left 7 modules of row 0 are dark.
  assert.deepEqual(q.rows[0][0], [0, 7]);
});

import { replyWaits as realReplyWaits } from '../src/lib/signals';
const signals = { median: realMedian, replyWaits: realReplyWaits, medianReplyHours: (t: { at: string; senderStaffId?: string }[]) => (t.length >= 2 ? 2 : null) };
const outcomeDayKeys = loadModule('src/lib/dayKeys.ts', {});
const outcomeDates = { ...outcomeDayKeys, daysBetween: (a: Date, b: Date) => Math.round((outcomeDayKeys.parseDay(outcomeDayKeys.dayKey(b)).getTime() - outcomeDayKeys.parseDay(outcomeDayKeys.dayKey(a)).getTime()) / 864e5) };
const outcomes = loadModule('src/lib/outcomes.ts', {
  '@/lib/serverClock': serverClock, '@/lib/signals': signals, '@/lib/dates': outcomeDates, '@/lib/recoveryDays': loadModule('src/lib/recoveryDays.ts', { '@/lib/dates': outcomeDates }),
});

test('outcomes report: counts this month from shared data, and new, SOS and engaged families', () => {
  const fam = (over: object = {}) => ({ familyName: 'F', recoveryStartDay: '2026-09-01', checkIns: [], meetings: [], drugTests: [], ...over });
  const cases = [
    { link: { id: 'a', familyId: 'a', createdAt: '2026-08-01T00:00:00Z', kind: 'ongoing' }, family: fam({ checkIns: [{ day: '2026-10-03' }, { day: '2026-09-30' }], drugTests: [{ day: '2026-10-05', result: 'negative' }, { day: '2026-10-06', result: 'pending' }] }) },
    { link: { id: 'b', familyId: 'b', createdAt: '2026-10-10T00:00:00Z' }, family: fam({ recoveryStartDay: '', meetings: [{ date: '2026-10-11' }] }) },
    { link: { id: 'c', familyId: 'c', createdAt: '2026-10-20T00:00:00Z', kind: 'crisis' }, family: fam() },
    { link: { id: 'd', familyId: 'd', createdAt: '2026-11-02T00:00:00Z' }, family: fam({ checkIns: [{ day: '2026-10-01' }] }) },
  ];
  const sessions = [
    { familyId: 'a', at: '2026-10-07T15:00:00Z', status: 'attended' },
    { familyId: 'a', at: '2026-10-14T15:00:00Z', status: 'missed' },
    { familyId: 'b', at: '2026-10-21T15:00:00Z', status: 'attended' },
    { familyId: 'a', at: '2026-11-04T15:00:00Z', status: 'attended' },
  ];
  const tasks = [{ familyId: 'a', dueDay: '2026-10-09', doneAt: '2026-10-08T00:00:00Z' }, { familyId: 'b', dueDay: '2026-10-30' }];
  const r = outcomes.outcomesReport({ cases, sessions, tasks, messages: [] }, '2026-10', '2026-11-05');
  assert.equal(r.families, 2); // a and b; c is an SOS session, d connected later
  assert.equal(r.newFamilies, 1);
  assert.equal(r.sosSessions, 1);
  assert.equal(r.engaged, 2);
  assert.equal(r.checkIns, 1);
  assert.equal(r.meetings, 1);
  assert.deepEqual(r.sessions, { attended: 2, missed: 1, rate: 2 / 3 });
  assert.deepEqual(r.tasks, { done: 1, due: 2 });
  assert.deepEqual(r.tests, { total: 1, negative: 1 });
  assert.equal(r.medianDaysSober, 60);
  // The month in progress counts days sober up to today, not to the month's end.
  assert.equal(outcomes.outcomesReport({ cases, sessions, tasks, messages: [] }, '2026-10', '2026-10-15').medianDaysSober, 44);
  // A family whose loved one is still using doesn't count toward days sober (its start day is only sign-up).
  const using = { link: { id: 'e', familyId: 'e', createdAt: '2026-06-01T00:00:00Z' }, family: fam({ stage: 'active', focus: 'treatment', recoveryStartDay: '2026-06-01' }) };
  assert.equal(outcomes.outcomesReport({ cases: [...cases, using], sessions, tasks, messages: [] }, '2026-10', '2026-11-05').medianDaysSober, 60);
  // A family still in "still using" without a focus (skipped in onboarding, or from before it) doesn't count either.
  const noFocus = { link: { id: 'g', familyId: 'g', createdAt: '2026-06-01T00:00:00Z' }, family: fam({ stage: 'active', recoveryStartDay: '2026-08-01' }) };
  assert.equal(outcomes.outcomesReport({ cases: [noFocus], sessions: [], tasks: [], messages: [] }, '2026-10', '2026-11-05').medianDaysSober, null);
  // Days sober follow the saved start day, as the case card does: a family from before stage-first onboarding (stage
  // "still using") with a saved day counts; one whose start day is only the load-day default doesn't, at any stage.
  const one = (family: object, asOf = '2026-10-31') =>
    outcomes.outcomesReport({ cases: [{ link: { id: 'h', familyId: 'h', createdAt: '2026-08-01T00:00:00Z', kind: 'ongoing' }, family: fam(family) }], sessions: [], tasks: [], messages: [] }, '2026-10', asOf).medianDaysSober;
  assert.equal(one({ stage: 'active', recoveryStartDay: '2026-07-01', recoveryStartSaved: '2026-07-01' }), 122);
  assert.equal(one({ stage: 'recovery', recoveryStartDay: '2026-10-31', recoveryStartSaved: null }), null);
  assert.equal(one({ stage: 'recovery', recoveryStartDay: '2026-11-02', recoveryStartSaved: '2026-11-02' }), null);
  assert.equal(one({ stage: 'recovery', recoveryStartDay: '2026-10-31', recoveryStartSaved: '2026-10-31' }), 0);
  assert.equal(outcomes.shiftMonth('2026-01', -1), '2025-12');
  assert.equal(outcomes.monthEnd('2028-02'), '2028-02-29');
});

test('Blueprint Integrity Check: week 1 to 13 from the day the family connected, then done', () => {
  const now = Date.parse('2026-10-31T12:00:00Z');
  assert.equal(outcomes.integrityWeek('2026-10-31T00:00:00Z', now), 1);
  assert.equal(outcomes.integrityWeek('2026-10-17T00:00:00Z', now), 3);
  assert.equal(outcomes.integrityWeek('2026-08-03T00:00:00Z', now), 13);
  assert.equal(outcomes.integrityWeek('2026-07-01T00:00:00Z', now), null);
});

test('round 52: the Integrity Check week counts from the server\'s connect time on the server\'s clock', (t) => {
  t.after(() => serverClock.setClockOffset(0));
  // Connected 6.5 days ago by the server; this phone runs a day fast, so by its clock alone it would be week 2.
  serverClock.setClockOffset(-864e5);
  const connected = new Date(Date.now() - 864e5 - 6.5 * 864e5).toISOString();
  assert.equal(outcomes.integrityWeek(connected), 1);
  // And on a phone a day slow, a family 13.5 weeks in by the server is past week 13.
  serverClock.setClockOffset(864e5);
  assert.equal(outcomes.integrityWeek(new Date(Date.now() + 864e5 - 13.5 * 7 * 864e5).toISOString()), null);
});

test('tools tab: filtered by stage and role, with everything one tap away', async () => {
  const { toolsFor, TOOLS } = await import('../src/data/tools');
  const keys = (r: { shown: { key: string }[] }) => r.shown.map((x) => x.key);
  const active = toolsFor('parent', 'active');
  assert.ok(keys(active).includes('letters') && keys(active).includes('treatment') && !keys(active).includes('aftercare'));
  assert.equal(active.hidden, TOOLS.length - active.shown.length);
  const rec = toolsFor('parent', 'recovery');
  assert.ok(keys(rec).includes('relapse') && keys(rec).includes('treatment') && !keys(rec).includes('letters'));
  assert.ok(!keys(toolsFor('parent', 'treatment')).includes('treatment'));
  // The person in recovery never sees helper tools, even with "Show all tools".
  const me = toolsFor('recovery', 'recovery', true);
  assert.equal(me.hidden, 0);
  assert.ok(!keys(me).includes('outreach') && keys(me).includes('crisis'));
  assert.equal(toolsFor('parent', 'active', true).shown.length, TOOLS.length);
  // ...and always sees their own tools, whatever the stage says (they can't change it).
  const own = toolsFor('recovery', 'active');
  assert.ok(keys(own).includes('tests') && keys(own).includes('medications') && own.hidden === 0);
});

test('round 52: a post after leaving the family, and a write row security refused, get their own wording', () => {
  const f = errors.friendlyError;
  assert.equal(f('you can only post in your own family'), 'common:errors.notInFamily');
  // The same text for a member posting as someone else and a professional no longer on the team: stays "not yours".
  assert.equal(f('you can only post as yourself'), 'common:errors.notYours');
  assert.equal(f('you can only cast your own vote'), 'common:errors.notYours');
  assert.equal(f('only the person who proposed a boundary can change it'), 'common:errors.notYours');
  assert.equal(f('new row violates row-level security policy for table "chat_messages"'), 'common:errors.changedElsewhere');
  // Mappings before it still win; unknown text still gets the fallback.
  assert.equal(f('Network request failed'), 'auth:errors.network');
  assert.equal(f('JWT expired'), 'auth:errors.signInFirst');
  assert.equal(f('permission denied for table x'), 'auth:errors.generic');
  for (const l of ['en', 'es']) {
    const e = JSON.parse(require('node:fs').readFileSync(`src/locales/${l}/common.json`, 'utf8')).errors;
    assert.ok(e.notInFamily && e.changedElsewhere, l);
  }
});

test('round 53: a refused urgent SOS message keeps the call-911 wording', () => {
  const u = errors.urgentSendFailure;
  assert.equal(u('new row violates row-level security policy for table "care_messages"'), 'crisis:sos.sendFailed');
  assert.equal(u('not saved: no care_messages row was changed'), 'crisis:sos.sendFailed');
  assert.equal(u('you can only post in your own family'), 'crisis:sos.sendFailed');
  // Unchanged: the filter's own crisis wording, network and unknown failures.
  assert.equal(u('blocked by the family respect filter'), 'crisis:sos.filtered');
  assert.equal(u('Network request failed'), 'crisis:sos.sendFailed');
  assert.equal(u('boom'), 'crisis:sos.sendFailed');
});

test('round 53: a family with nothing to score yet has no unity score, not 0', () => {
  const dk = loadModule('src/lib/dayKeys.ts', {});
  const scores = loadModule('src/lib/scores.ts', { '@/lib/dates': { ...dk, isThisMonth: () => false, isThisWeek: () => false }, './milestone': loadModule('src/lib/milestone.ts', {}), './recoveryRows': loadModule('src/lib/recoveryRows.ts', {}) });
  const s: any = { members: [], medications: [], doseLogs: [], appointments: [], meetings: [], meetingGoals: {}, boundaries: [], checkIns: [], wins: [] };
  const empty = scores.unityScore(s);
  assert.equal(empty.score, null);
  assert.ok(empty.parts.every((p: any) => p.value === null));
  // One known part scores as before.
  const now = new Date();
  const kept = scores.unityScore({ ...s, appointments: [{ id: 'a', at: new Date(now.getTime() - 864e5).toISOString(), status: 'attended' }] }, now);
  assert.equal(kept.score, 100);
});
