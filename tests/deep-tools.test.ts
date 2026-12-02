// December 2: the family-tools deep dive (every screen under app/tools, with its data path).
//  1. Radar: a hard date more than two weeks away vanished after saving and could never be removed; past one-off dates
//     went on counting toward the 30 a family keeps; the same date could be saved twice.
//  2. Our progress: a history read made before the stage's save landed showed the wrong treatment line.
//  4. A registered lab kit could never be removed (five of them lock the family out of registering).
//  5. The sample family's Meeting Tracker asked for the phone's real location.
//  6. A mistaken warning sign, hard moment or ask could not be taken back by whoever logged it.
//  7. The Alignment Check's map didn't refresh for the other helpers.
//  9. The relapse plan was saved whole: two people adding a line seconds apart kept only the last save.
// 10. Delete account didn't say the person's uploaded documents and signed releases go with it.
//  a. Lists read with no order: a card jumped to the end after an update.
//  b. Money: the lock follows the person, the app's lock card followed the member row.
//  c. Money: a check call that failed left the receipt "checking" with no word to the parents.
// (8, the treatment plan's stale draft, is in pact-stale.test.ts with the screen's other cases.)
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { loadModule, loadOutcomes7 } from './helpers/module';

const dayKeys = loadModule('src/lib/dayKeys.ts', {});
const daysBetween = (a: Date, b: Date) => Math.round((dayKeys.parseDay(dayKeys.dayKey(b)).getTime() - dayKeys.parseDay(dayKeys.dayKey(a)).getTime()) / 864e5);
const dates = { ...dayKeys, daysBetween };
const S = loadModule('src/lib/safety.ts', { '@/lib/dates': dates, '@/lib/recoveryDays': loadModule('src/lib/recoveryDays.ts', { '@/lib/dates': dates }) });
const json = (path: string) => JSON.parse(readFileSync(path, 'utf8'));
const src = (path: string) => readFileSync(path, 'utf8');

// Wednesday, December 2, 2026, noon local time.
const NOW = new Date(2026, 11, 2, 12);
const day = (offset: number) => dayKeys.dayKey(dayKeys.addDays(NOW, offset));
const date = (id: string, d: string, label: string, yearly = false) => ({ id, day: d, label, yearly });

/* ---------- 1. Radar: hard dates ---------- */

test('radar dates: every saved date still to come is listed, however far away, soonest first', () => {
  const riskDates = [date('far', '2027-03-14', 'Anniversary'), date('near', day(5), 'Court'), date('bday', '1990-06-01', 'Birthday', true), date('old', day(-3), 'Was last week'), date('bad', 'soon', 'Not a date')];
  const saved = S.savedRiskDates({ riskDates }, NOW);
  assert.deepEqual(saved.map((d: any) => d.id), ['near', 'far', 'bday']);
  assert.deepEqual(saved.map((d: any) => d.day), [day(5), '2027-03-14', '2027-06-01']);
  // The cards still show only the next two weeks; the rest is what the screen lists under them.
  const cards = S.riskWindows({ riskDates, members: [], moments: [], stage: 'active' }, NOW).filter((w: any) => w.kind === 'custom');
  assert.deepEqual(cards.map((w: any) => [w.id, w.daysAway]), [['near', 5]]);
  assert.deepEqual(saved.filter((d: any) => d.daysAway > 14).map((d: any) => d.id), ['far', 'bday']);
});

test('radar dates: a yearly date today counts as today, and one that passed this year is next year\'s', () => {
  const saved = S.savedRiskDates({ riskDates: [date('today', `2001-${day(0).slice(5)}`, 'Today', true), date('gone', `2001-${day(-1).slice(5)}`, 'Yesterday', true)] }, NOW);
  assert.deepEqual(saved.map((d: any) => [d.id, d.daysAway]), [['today', 0], ['gone', 364]]);
});

test('radar dates: adding drops past one-off dates, so they stop counting toward the most a family keeps', () => {
  const past = Array.from({ length: 29 }, (_, i) => date(`p${i}`, day(-(i + 1)), `Old ${i}`));
  const kept = date('k', day(40), 'Still to come');
  const add = date('new', day(60), 'New one');
  const r = S.addRiskDate([...past, kept], add, NOW);
  assert.equal(r.result, 'added');
  assert.deepEqual(r.dates.map((d: any) => d.id), ['k', 'new']);
  // Thirty live dates is full; thirty with past ones among them is not.
  const live = Array.from({ length: S.MAX_RISK_DATES }, (_, i) => date(`l${i}`, day(i + 1), `Live ${i}`));
  assert.equal(S.addRiskDate(live, add, NOW).result, 'full');
  assert.equal(S.addRiskDate(live, add, NOW).dates.length, S.MAX_RISK_DATES);
  assert.equal(S.addRiskDate([...live.slice(1), past[0]], add, NOW).result, 'added');
  assert.equal(S.liveRiskDates([...past, kept], NOW).length, 1);
});

test('radar dates: the same date is not saved twice, and a one-off day already past is not saved at all', () => {
  const have = [date('a', '2027-03-14', 'Anniversary'), date('b', '1990-06-01', 'Birthday', true)];
  assert.equal(S.addRiskDate(have, date('x', '2027-03-14', '  ANNIVERSARY '), NOW).result, 'duplicate');
  assert.equal(S.addRiskDate(have, date('x', '2027-03-14', 'Anniversary'), NOW).dates.length, 2);
  // A yearly date is the same on any year; a one-off on another day, or with other words, is another date.
  assert.equal(S.addRiskDate(have, date('x', '2026-06-01', 'birthday', true), NOW).result, 'duplicate');
  assert.equal(S.addRiskDate(have, date('x', '2027-03-15', 'Anniversary'), NOW).result, 'added');
  assert.equal(S.addRiskDate(have, date('x', '2027-03-14', 'Anniversary', true), NOW).result, 'added');
  assert.equal(S.addRiskDate(have, date('x', day(-1), 'Yesterday'), NOW).result, 'past');
  assert.equal(S.addRiskDate(have, date('x', day(-1), 'Yesterday', true), NOW).result, 'added', 'a yearly one comes round again');
  assert.equal(S.addRiskDate(have, date('x', day(0), 'Today'), NOW).result, 'added');
});

test('radar dates: removing one takes the past one-off dates with it', () => {
  const dates = [date('a', day(30), 'A'), date('old', day(-9), 'Old'), date('b', day(90), 'B')];
  assert.deepEqual(S.removeRiskDate(dates, 'a', NOW).map((d: any) => d.id), ['b']);
});

test('radar screen: lists the later dates with remove, and says why a date was not added (en and es)', () => {
  const screen = src('app/tools/radar.tsx');
  assert.match(screen, /const later = !self \|\| state\.radarShared \? savedRiskDates\(state\)\.filter\(\(d\) => d\.daysAway > HORIZON\) : \[\]/);
  assert.match(screen, /riskDates: removeRiskDate\(s\.riskDates, d\.id\)/);
  assert.match(screen, /const \{ result \} = addRiskDate\(state\.riskDates, add\);\s*if \(result !== 'added'\) return setDateNote\(result\);/);
  assert.doesNotMatch(screen, /state\.riskDates\.length >= 30/);
  for (const lang of ['en', 'es']) {
    const radar = json(`src/locales/${lang}/safety.json`).radar;
    for (const k of ['dateDuplicate', 'datePast', 'datesFull', 'savedDates', 'savedDateYearly', 'removeMine', 'removeMineConfirm']) assert.ok(radar[k], `${lang} radar.${k}`);
    assert.match(radar.datesFull, /\{\{max\}\}/);
    assert.match(radar.savedDateYearly, /\{\{day\}\}/);
  }
});

/* ---------- 6. Remove mine ---------- */

test('remove mine: only this person\'s own notes of that sign, in the week the radar counts', () => {
  const at = (days: number) => new Date(NOW.getTime() - days * 864e5).toISOString();
  const observations = [
    { id: '1', memberId: 'mom', sign: 'Skipping meetings', note: '', selfReport: false, createdAt: at(1) },
    { id: '2', memberId: 'mom', sign: ' skipping MEETINGS ', note: '', selfReport: false, createdAt: at(2) },
    { id: '3', memberId: 'dad', sign: 'Skipping meetings', note: '', selfReport: false, createdAt: at(1) },
    { id: '4', memberId: 'mom', sign: 'Not sleeping', note: '', selfReport: false, createdAt: at(1) },
    { id: '5', memberId: 'mom', sign: 'Skipping meetings', note: '', selfReport: false, createdAt: at(9) },
  ];
  assert.deepEqual(S.ownObservationIds({ observations }, 'mom', 'Skipping meetings', NOW), ['1', '2']);
  assert.deepEqual(S.ownObservationIds({ observations }, 'sis', 'Skipping meetings', NOW), []);
});

test('remove mine: offered on the person\'s own warning sign, hard moment and ask, behind a confirm (en and es)', () => {
  const radar = src('app/tools/radar.tsx');
  assert.match(radar, /g\.observers\.includes\(me\.id\) \? \(\s*<ConfirmButton title=\{t\('radar\.removeMine'\)\} message=\{t\('radar\.removeMineConfirm'\)\}/);
  assert.match(radar, /observations: s\.observations\.filter\(\(o\) => !\(o\.memberId === me\.id && ids\.includes\(o\.id\)\)\)/);
  const now = src('app/tools/right-now.tsx');
  assert.match(now, /m\.memberId === me\.id \? \(\s*<ConfirmButton title=\{t\('rightNow\.removeMine'\)\} message=\{t\('rightNow\.removeMineConfirm'\)\}/);
  assert.match(now, /moments: s\.moments\.filter\(\(x\) => !\(x\.id === id && x\.memberId === me\.id\)\)/);
  const ask = src('app/tools/ask.tsx');
  assert.match(ask, /a\.memberId === me\.id \? \(\s*<ConfirmButton title=\{t\('ask\.removeMine'\)\} message=\{t\('ask\.removeMineConfirm'\)\}/);
  assert.match(ask, /asks: s\.asks\.filter\(\(x\) => !\(x\.id === id && x\.memberId === me\.id\)\)/);
  for (const lang of ['en', 'es']) {
    assert.ok(json(`src/locales/${lang}/safety.json`).rightNow.removeMine && json(`src/locales/${lang}/safety.json`).rightNow.removeMineConfirm, lang);
    assert.ok(json(`src/locales/${lang}/together.json`).ask.removeMine && json(`src/locales/${lang}/together.json`).ask.removeMineConfirm, lang);
  }
  // The server lets each person delete their own (the three tables' delete policies).
  const sql = src('supabase/migrations/20261014000000_family_safety.sql') + src('supabase/migrations/20261013000000_together.sql');
  for (const policy of ['moments_delete', 'observations_delete', 'asks_delete']) assert.match(sql, new RegExp(`create policy ${policy} on [a-z_.]+ for delete\\s+using \\(member_id = public\\.my_member_id\\(family_id\\)\\)`));
});

/* ---------- 2. Our progress ---------- */

test('our progress: a history read from before the stage\'s save is known as behind, and read again', () => {
  const o = loadOutcomes7();
  const change = (to: string, at: string, extra: Record<string, unknown> = {}) => ({ familyId: 'f', from: null, to, at, atStart: false, beforeRecords: false, ...extra });
  const before = [change('active', '2026-11-01T00:00:00Z', { beforeRecords: true })];
  assert.equal(o.lastRecordedStage(before), 'active');
  // The screen already says "in treatment"; the history still ends at "active": this read came in before the save.
  assert.equal(o.stageHistoryBehind('treatment', before), true);
  assert.equal(o.treatmentStarted('treatment', before).status, 'before', 'what the stale read would have shown');
  const after = [...before, { ...change('treatment', '2026-12-02T18:00:00Z'), from: 'active' }];
  assert.equal(o.stageHistoryBehind('treatment', after), false);
  assert.equal(o.treatmentStarted('treatment', after).status, 'started');
  // Nothing to go by (not read, or no rows): not "behind", so nothing is read in a loop.
  assert.equal(o.stageHistoryBehind('treatment', null), false);
  assert.equal(o.stageHistoryBehind('treatment', []), false);
  assert.equal(o.lastRecordedStage([after[1], before[0]]), 'treatment', 'the newest row, whatever the order read');
  assert.ok(o.STAGE_REREAD_MS.length >= 2 && o.STAGE_REREAD_MS.every((ms: number) => ms > 0));
  const card = src('src/components/outcomes/FamilyOutcomes.tsx');
  assert.match(card, /useFocusEffect\(useCallback\(\(\) => \{\s*if \(opened\.current\) setAgain\(\(n\) => n \+ 1\);/);
  assert.match(card, /stageHistoryBehind\(state\.stage, changes\) && tried < STAGE_REREAD_MS\.length/);
  assert.match(card, /const loading = reading \|\| behind;/);
  assert.match(src('src/components/outcomes/useStageChanges.ts'), /\}, \[ids, enabled, key, again\]\);/);
});

/* ---------- 4. Lab kits ---------- */

test('lab kits: a registered kit can be removed by whoever registered it, or by an approver once that person is gone', () => {
  const T = loadModule('src/lib/drugTests.ts', { '@/theme': { colors: {} } });
  const members = [{ id: 'mom', userId: 'u1' }, { id: 'sis', userId: 'u2' }, { id: 'gone', left: true }, { id: 'placeholder' }];
  const kit = (status: string, registeredBy?: string) => ({ status, registeredBy });
  assert.equal(T.kitRemovable(kit('registered', 'sis'), 'sis', members, false), true);
  assert.equal(T.kitRemovable(kit('registered', 'sis'), 'mom', members, true), false, 'a current member\'s kit is theirs');
  assert.equal(T.kitRemovable(kit('registered', 'gone'), 'mom', members, true), true);
  assert.equal(T.kitRemovable(kit('registered', 'gone'), 'sis', members, false), false);
  assert.equal(T.kitRemovable(kit('registered'), 'mom', members, true), true, 'the registrant\'s row was deleted');
  assert.equal(T.kitRemovable(kit('registered', 'deleted-row'), 'mom', members, true), true);
  assert.equal(T.kitRemovable(kit('registered', 'placeholder'), 'mom', members, true), false, 'no account but still in the family');
  for (const status of ['collected', 'received', 'resulted', 'rejected']) assert.equal(T.kitRemovable(kit(status, 'sis'), 'sis', members, true), false, status);
  const screen = src('app/tools/drug-tests.tsx');
  assert.match(screen, /from\('lab_kits'\)\.delete\(\)\.eq\('id', k\.id\)\.eq\('status', 'registered'\)\.select\('id'\)/);
  assert.match(screen, /<ConfirmButton icon="trash-outline" title=\{t\('kits\.remove'\)\} message=\{t\('kits\.removeConfirm'\)\}/);
  for (const lang of ['en', 'es']) for (const k of ['remove', 'removeConfirm', 'removeFailed']) assert.ok(json(`src/locales/${lang}/tests.json`).kits[k], `${lang} kits.${k}`);
  // As the policy allows (the registrant; an approver when the registrant is gone; only while 'registered').
  assert.match(src('supabase/migrations/20261101000000_whole_app_audit.sql'), /create policy kits_delete on public\.lab_kits for delete\s+using \(\(status = 'registered' and registered_by = public\.my_member_id\(family_id\)\)/);
});

/* ---------- 5, 7, 10 ---------- */

test('the sample family never asks for the phone\'s real location in the Meeting Tracker', () => {
  const screen = src('app/tools/meetings.tsx');
  assert.equal(screen.match(/capturePlace\(\{ sample: mode === 'demo' \}\)/g)?.length, 2);
  assert.doesNotMatch(screen, /capturePlace\(\)/);
});

test('the Alignment Check\'s screens read the family when they open (the others\' answers come no other way)', () => {
  for (const path of ['app/tools/alignment.tsx', 'app/tools/alignment-check.tsx']) {
    assert.match(src(path), /useFocusEffect\(useCallback\(\(\) => \{\s*void poll\(\);\s*\}, \[poll\]\)\);/, path);
  }
});

test('delete account says the person\'s uploaded documents and signed releases go with it (en and es)', () => {
  assert.match(json('src/locales/en/account.json').delete.what, /documents you uploaded.*releases you signed/);
  assert.match(json('src/locales/es/account.json').delete.what, /documentos que subiste.*autorizaciones que firmaste/);
});

/* ---------- 9. Relapse plan ---------- */

const merge = loadModule('src/data/features/relapse.ts', {}).mergeRelapsePlan;
const plan = (signs: string[], at?: string, steps: { who: string; action: string }[] = [], wont: string[] = []) => ({ warningSigns: signs, steps, whatWeWillNotDo: wont, ...(at ? { updatedAt: at } : {}) });

test('relapse plan merge: both people\'s added lines stay; a removed line stays removed; the result is newer than both', () => {
  const base = plan(['Isolating', 'Skipping meetings'], '2026-12-02T10:00:00.000Z', [{ who: 'Mom', action: 'Call the sponsor' }], ['Give cash']);
  const mine = plan(['Isolating', 'Skipping meetings', 'Not sleeping'], '2026-12-02T10:05:00.000Z', [{ who: 'Mom', action: 'Call the sponsor' }, { who: 'Dad', action: 'Drive to a meeting' }], []);
  const theirs = plan(['Skipping meetings', 'Old friends'], '2026-12-02T10:04:59.000Z', [{ who: 'Mom', action: 'Call the sponsor' }, { who: 'Sis', action: 'Stay over' }], ['Give cash', 'Argue at night']);
  const out = merge(base, mine, theirs, Date.parse('2026-12-02T10:05:01.000Z'));
  // Theirs first (they removed "Isolating"), then what this edit added.
  assert.deepEqual(out.warningSigns, ['Skipping meetings', 'Old friends', 'Not sleeping']);
  assert.deepEqual(out.steps, [{ who: 'Mom', action: 'Call the sponsor' }, { who: 'Sis', action: 'Stay over' }, { who: 'Dad', action: 'Drive to a meeting' }]);
  // This edit removed "Give cash"; their new line stays.
  assert.deepEqual(out.whatWeWillNotDo, ['Argue at night']);
  assert.ok(out.updatedAt > mine.updatedAt! && out.updatedAt > theirs.updatedAt!);
  // The same line added by both is there once; a clock behind still gives a newer time.
  assert.deepEqual(merge(base, plan([...base.warningSigns, 'Lying']), plan([...base.warningSigns, 'Lying']), 0).warningSigns, ['Isolating', 'Skipping meetings', 'Lying']);
  assert.ok(merge(base, mine, theirs, 0).updatedAt > mine.updatedAt!);
  // A plan with parts missing (a family from before, a test's blank) merges as empty lists.
  assert.deepEqual(merge({} as any, plan(['A']), {} as any, 5).warningSigns, ['A']);
});

const sync = loadModule('src/store/sync.ts', { '@/lib/dates': { dayKey: () => '2026-12-02' }, '@/store/careMap': {} });
const LISTS = ['financeRequests', 'meetings', 'appointments', 'medications', 'doseLogs', 'chat', 'boundaries', 'goals', 'agenda', 'wins', 'checkIns', 'careTeam', 'drugTests', 'letters', 'conversations', 'alignment', 'asks', 'pacts', 'signatures', 'scripts', 'treatmentPlans', 'trustSteps', 'progress', 'familyMeetings', 'moments', 'outreach', 'observations', 'naloxoneKits', 'training', 'locationSharing', 'locationRequests', 'locationCheckins', 'documents', 'releases'];
const fullState = (x: any) => ({ familyName: 'F', meetingGoals: {}, outreachRotation: {}, riskDates: [], care: null, radarShared: false, ...Object.fromEntries(LISTS.map((k) => [k, []])), members: [], financeRules: {}, familyId: 'fam', ...x });
/** A families row with the relapse plan, behind the filters pushDiff sends (and a log of them). */
function planServer(row: { relapse_plan: any; name?: string } | null) {
  const log: string[] = [];
  const matches = (filters: [string, string, unknown][]) => !!row && filters.every(([op, col, v]) => {
    if (col === 'id') return v === 'fam';
    if (col === 'relapse_plan->>updatedAt') return op === 'is' ? row.relapse_plan?.updatedAt === undefined : row.relapse_plan?.updatedAt === v;
    throw new Error(`unexpected filter ${col}`);
  });
  const builder = (kind: 'update' | 'select', patch?: any) => {
    const filters: [string, string, unknown][] = [];
    const b: any = {
      eq: (col: string, v: unknown) => (filters.push(['eq', col, v]), b),
      is: (col: string, v: unknown) => (filters.push(['is', col, v]), b),
      select: async () => {
        log.push(`${kind} ${Object.keys(patch ?? {}).join(',')} ${filters.map(([op, c, v]) => `${c}=${op}.${v}`).join('&')}`);
        if (!matches(filters)) return { data: [], error: null };
        Object.assign(row!, structuredClone(patch));
        return { data: [{ id: 'fam' }], error: null };
      },
      maybeSingle: async () => (log.push('read'), { data: matches(filters) ? structuredClone(row) : null, error: null }),
    };
    return b;
  };
  const sb = { from: (t: string) => { assert.equal(t, 'families'); return { update: (patch: any) => builder('update', patch), select: () => builder('select') }; } };
  return { sb, log, row };
}

test('relapse plan save: sent by itself, matching the plan it was edited from', async () => {
  const base = plan(['Isolating'], '2026-12-02T10:00:00.000Z');
  const mine = plan(['Isolating', 'Not sleeping'], '2026-12-02T10:05:00.000Z');
  const s = planServer({ relapse_plan: structuredClone(base), name: 'F' });
  const r = await sync.pushDiff(s.sb, fullState({ relapsePlan: base }), fullState({ relapsePlan: mine, familyName: 'G' }));
  assert.deepEqual(r.errors, []);
  assert.equal(r.sent, 2, 'the name and the plan are two requests: a stale plan never holds the rest back');
  assert.deepEqual(s.log, ['update name id=eq.fam', 'update relapse_plan id=eq.fam&relapse_plan->>updatedAt=eq.2026-12-02T10:00:00.000Z']);
  assert.deepEqual(s.row!.relapse_plan, mine);
  assert.equal(s.row!.name, 'G');
  // A plan nobody has edited yet has no updatedAt to match: the save matches that.
  const fresh = planServer({ relapse_plan: plan([]) });
  await sync.pushDiff(fresh.sb, fullState({ relapsePlan: plan([]) }), fullState({ relapsePlan: mine }));
  assert.deepEqual(fresh.log, ['update relapse_plan id=eq.fam&relapse_plan->>updatedAt=is.null']);
  assert.deepEqual(fresh.row!.relapse_plan, mine);
});

test('relapse plan save: from an older copy it is made again on the plan there now, so both lines stay', async () => {
  const base = plan(['Isolating'], '2026-12-02T10:00:00.000Z');
  const mine = plan(['Isolating', 'Not sleeping'], '2026-12-02T10:05:00.000Z');
  const theirs = plan(['Isolating', 'Old friends'], '2026-12-02T10:04:58.000Z');
  const s = planServer({ relapse_plan: structuredClone(theirs) });
  const r = await sync.pushDiff(s.sb, fullState({ relapsePlan: base }), fullState({ relapsePlan: mine }));
  assert.deepEqual(r.errors, []);
  assert.deepEqual(s.log.map((l) => l.split(' ')[0]), ['update', 'read', 'update']);
  assert.match(s.log[2], /relapse_plan->>updatedAt=eq\.2026-12-02T10:04:58\.000Z$/);
  assert.deepEqual(s.row!.relapse_plan.warningSigns, ['Isolating', 'Old friends', 'Not sleeping']);
  // Newer than both copies: this phone's next edit (still built on its own copy) is merged again, not written over it.
  assert.ok(s.row!.relapse_plan.updatedAt > mine.updatedAt! && s.row!.relapse_plan.updatedAt > theirs.updatedAt!);
  const next = plan([...mine.warningSigns, 'Lying'], '2026-12-02T10:06:00.000Z');
  const again = await sync.pushDiff(s.sb, fullState({ relapsePlan: mine }), fullState({ relapsePlan: next }));
  assert.deepEqual(again.errors, []);
  assert.deepEqual(s.row!.relapse_plan.warningSigns, ['Isolating', 'Old friends', 'Not sleeping', 'Lying']);
});

test('relapse plan save: already there (a kept edit sent again) counts as saved; a family that can\'t be read does not', async () => {
  const base = plan(['Isolating'], '2026-12-02T10:00:00.000Z');
  const mine = plan(['Isolating', 'Not sleeping'], '2026-12-02T10:05:00.000Z');
  const landed = planServer({ relapse_plan: structuredClone(mine) });
  const r = await sync.pushDiff(landed.sb, fullState({ relapsePlan: base }), fullState({ relapsePlan: mine }), { retry: true });
  assert.deepEqual(r.errors, []);
  assert.deepEqual(landed.log.map((l) => l.split(' ')[0]), ['update', 'read']);
  // Removed from the family (row security hides the row): not saved, as any family edit then is.
  const gone = planServer(null);
  const refused = await sync.pushDiff(gone.sb, fullState({ relapsePlan: base }), fullState({ relapsePlan: mine }));
  assert.deepEqual(refused.errors, ['not saved: no families row was changed']);
});

/* ---------- a. Lists in the order they were made ---------- */

test('lists read with no order are put in the order they were made, so an updated row keeps its place', () => {
  // As the database hands them back after "b" was updated: it moved to the end.
  const rows = [{ id: 'a', created_at: '2026-11-01T10:00:00+00:00' }, { id: 'c', created_at: '2026-11-03T10:00:00+00:00' }, { id: 'b', created_at: '2026-11-02T10:00:00+00:00' }];
  assert.deepEqual(sync.inSavedOrder(rows).map((r: any) => r.id), ['a', 'b', 'c']);
  // The same instant: by id, so two reads always agree.
  assert.deepEqual(sync.inSavedOrder([{ id: 'z', created_at: '2026-11-01T10:00:00+00:00' }, { id: 'y', created_at: '2026-11-01T10:00:00+00:00' }]).map((r: any) => r.id), ['y', 'z']);
  // A table with no created_at (goals, the agenda, care contacts) keeps the server's order, as before.
  const plain = [{ id: 'b' }, { id: 'a' }];
  assert.equal(sync.inSavedOrder(plain), plain);
  const mixed = [{ id: 'b', created_at: '2026-11-02T10:00:00+00:00' }, { id: 'a' }];
  assert.equal(sync.inSavedOrder(mixed), mixed);
  assert.match(src('src/store/sync.ts'), /collections\[k\] = inSavedOrder\(\(res\.data \?\? \[\]\) as Row\[\]\)\.map\(/);
});

/* ---------- b. Money: the lock follows the person ---------- */

test('money lock: the server\'s answer shows a lock from before someone joined again, and only then', () => {
  const mt = loadModule('src/lib/moneyTypes.ts', { '../../supabase/functions/_shared/moneyTypes': loadModule('supabase/functions/_shared/moneyTypes.ts', {}) });
  const owed = { id: 'r1', requesterId: 'ray-old', status: 'approved', receiptOwed: true, amount: 20, category: 'transport' };
  const requests = [owed, { id: 'r2', requesterId: 'ray-new', status: 'pending' }];
  const locks = [{ memberId: 'ray-new', requestId: 'r1', senderOnly: false }];
  // The phone's own rules find nothing for his new row (the request is on the old one)…
  assert.equal(mt.myMoneyLock(requests, 'ray-new', [{ id: 'ray-new', userId: 'u3' }, { id: 'ray-old' }], ['mom'], {}), undefined);
  // …the server ties the two together.
  assert.equal(mt.earlierRowLock(requests, 'ray-new', locks), owed);
  assert.equal(mt.earlierRowLock(requests, 'mom', locks), undefined);
  // No answer (an older server, no signal): the phone's rules stand alone.
  assert.equal(mt.earlierRowLock(requests, 'ray-new', null), undefined);
  // A lock on their own current row is the phone's to show (it says what to do); one since accepted or unlocked is over.
  assert.equal(mt.earlierRowLock([{ ...owed, requesterId: 'ray-new' }], 'ray-new', locks), undefined);
  assert.equal(mt.earlierRowLock([{ ...owed, receiptWaivedAt: 'x' }], 'ray-new', locks), undefined);
  assert.equal(mt.earlierRowLock([{ ...owed, receiptAcceptedAt: 'x' }], 'ray-new', locks), undefined);
  assert.equal(mt.earlierRowLock([], 'ray-new', locks), undefined, 'a request this phone doesn\'t hold');
  // Someone else logging a request for him is stopped by it too: it is owed on a request of his own.
  assert.equal(mt.earlierRowLock(requests, 'ray-new', locks, false), owed);
});

test('money lock: a receipt owed on what someone logged for a member with no account stops them sending, not a parent logging for them', () => {
  const mt = loadModule('src/lib/moneyTypes.ts', { '../../supabase/functions/_shared/moneyTypes': loadModule('supabase/functions/_shared/moneyTypes.ts', {}) });
  // Ray logged this for Grandpa (no account) before he was removed and joined again: the request names his old row as
  // its sender, so only the server can tie it to him, and it says the lock is on what he sends (sender_only).
  const forGrandpa = { id: 'g1', requesterId: 'grandpa', loggedBy: 'ray-old', status: 'approved', receiptOwed: true, amount: 20, category: 'transport' };
  const locks = [{ memberId: 'ray-new', requestId: 'g1', senderOnly: true }];
  // Can Ray ask (his own request, or one he logs for someone)? No: the lock card and his own Send show it.
  assert.equal(mt.earlierRowLock([forGrandpa], 'ray-new', locks), forGrandpa);
  assert.equal(mt.earlierRowLock([forGrandpa], 'ray-new', locks, true), forGrandpa);
  // Can a parent log a request for Ray? Yes, as the database's insert check (it holds a logged request against its
  // sender only): nothing stops Send.
  assert.equal(mt.earlierRowLock([forGrandpa], 'ray-new', locks, false), undefined);
  // The Money screen asks it that way: for whoever the request is for, as sender only when that is the person sending.
  const screen = src('app/tools/finances.tsx');
  assert.match(screen, /const earlier = \(memberId: string, asSender = true\) => \(receiptsOn\(rules\) \? earlierRowLock\(state\.financeRequests, memberId, serverLocks, asSender\) : undefined\);/);
  assert.match(screen, /const theirs = earlier\(requester, requester === me\.id\);/);
  assert.match(screen, /const mine = !iApproveMoney \? earlier\(me\.id\) : undefined;/);
  // The lock card ("who can't ask again yet") still shows it: Ray can't ask.
  assert.match(screen, /return r \? \{ m, r, early: false \} : \{ m, r: earlier\(m\.id\), early: true \};/);
});

test('money lock: the Money screen asks the server who is locked, and says only a parent can clear an earlier one', async () => {
  const screen = src('app/tools/finances.tsx');
  assert.match(screen, /void loadMoneyLocks\(state\.familyId\)\.then\(\(locks\) => \{ if \(live\) setServerLocks\(locks\); \}\);/);
  assert.match(screen, /if \(who\) return mine \? t\('lock\.mineEarlier', o\) : t\('lock\.rejoinOwed', \{ \.\.\.o, name: member\(who\)\?\.name \?\? o\.name \}\);/);
  assert.match(screen, /return r \? \{ m, r, early: false \} : \{ m, r: earlier\(m\.id\), early: true \};/);
  for (const lang of ['en', 'es']) {
    const lock = json(`src/locales/${lang}/finances.json`).lock;
    for (const k of ['mineEarlier', 'rejoinOwed']) for (const v of ['amount', 'type', 'date']) assert.match(lock[k], new RegExp(`\\{\\{${v}\\}\\}`), `${lang} ${k} ${v}`);
  }
  // The loader: rows as the function returns them; no answer when it isn't there.
  const rows = [{ member_id: 'm1', request_id: 'r1', sender_only: false }, { member_id: 5, request_id: 'r2' }, { member_id: 'm3', request_id: 'r3', sender_only: true }, { member_id: 'm4', request_id: 'r4' }];
  const load = (rpc: any) => loadModule('src/lib/moneyLocks.ts', { '@/lib/supabase': { supabase: { rpc } } }).loadMoneyLocks;
  const asked: any[] = [];
  assert.deepEqual(await load(async (name: string, args: any) => (asked.push([name, args]), { data: rows, error: null }))('fam'),
    [{ memberId: 'm1', requestId: 'r1', senderOnly: false }, { memberId: 'm3', requestId: 'r3', senderOnly: true }, { memberId: 'm4', requestId: 'r4', senderOnly: false }]);
  assert.deepEqual(asked, [['money_locks', { p_family: 'fam' }]]);
  assert.equal(await load(async () => ({ data: null, error: { code: 'PGRST202', message: 'no such function' } }))('fam'), null);
  assert.equal(await load(async () => { throw new Error('offline'); })('fam'), null);
  assert.equal(await load(async () => ({ data: rows, error: null }))(undefined), null);
  assert.equal(await loadModule('src/lib/moneyLocks.ts', { '@/lib/supabase': { supabase: null } }).loadMoneyLocks('fam'), null);
  // The function: as the insert check decides it, for the caller, and for everyone when a parent or partner asks.
  const sql = src('supabase/migrations/20261202000400_tools_fixes.sql');
  assert.match(sql, /drop function if exists public\.money_locks\(uuid\);\s+create or replace function public\.money_locks\(p_family uuid\)\s+returns table \(member_id uuid, request_id uuid, sender_only boolean\)\s+language sql stable security definer set search_path = public/);
  // Both halves of the insert check, and which one it is.
  assert.match(sql, /select m\.id, coalesce\(o\.own, o\.sent\), o\.own is null/);
  assert.match(sql, /select money_receipt_owing\(p_family, m\.id\) as own,\s+case when not exists \(select 1 from family_approver_ids\(p_family\) a\(id\) where a\.id = m\.id\)\s+then money_receipt_owing\(p_family, m\.id, true\) end as sent\) o/);
  assert.match(sql, /and \(m\.id = my_member_id\(p_family\) or is_family_approver\(p_family\)\)/);
  assert.match(sql, /revoke all on function public\.money_locks\(uuid\) from public, anon;\s+grant execute on function public\.money_locks\(uuid\) to authenticated;/);
  assert.match(src('supabase/tests/permissions/matrix.sql'), /\('money_locks\(p_family uuid\)', 'authenticated'\)/);
});

/* ---------- c. Money: a check call that failed ---------- */

test('a check whose call failed is asked for again, twice at most; one already asked or still saving is not', async () => {
  const outcomes: boolean[] = [];
  const asked: string[] = [];
  const receipts = loadModule('src/lib/receipts.ts', {
    'expo-image-picker': { UIImagePickerPreferredAssetRepresentationMode: { Compatible: 'c' } }, 'react-native': { Platform: { OS: 'ios' } }, '@/lib/webImagePick': {},
    '@/lib/supabase': { supabase: { functions: { invoke: async (_n: string, o: any) => (asked.push(o.body.requestId), outcomes.shift() ? { error: null } : { error: { message: 'failed to fetch' } }) } } },
  });
  const waits: number[] = [];
  const sleep = async (ms: number) => { waits.push(ms); };
  outcomes.push(false, true);
  assert.equal(await receipts.checkWithRetry('r1', 'receipt', 'p', [10, 20], sleep), true);
  assert.deepEqual([asked, waits], [['r1', 'r1'], [10]]);
  // Asked already: nothing more, and no waiting.
  assert.equal(await receipts.checkWithRetry('r1', 'receipt', 'p', [10, 20], sleep), false);
  assert.deepEqual([asked.length, waits], [2, [10]]);
  // Still failing after both waits: given up (the Money screen asks again when it next opens).
  outcomes.push(false, false, false);
  assert.equal(await receipts.checkWithRetry('r2', 'receipt', 'p', [10, 20], sleep), false);
  assert.deepEqual([asked.slice(2), waits], [['r2', 'r2', 'r2'], [10, 10, 20]]);
  outcomes.push(true);
  assert.equal(await receipts.checkOnce('r2', 'receipt', 'p'), true, 'and can be asked again later');
  // Its save still on its way: not asked, not waited for.
  receipts.markSaving('r3', true);
  assert.equal(await receipts.checkWithRetry('r3', 'proof', 'p', [10, 20], sleep), false);
  assert.equal(asked.includes('r3'), false);
  for (const path of ['app/tools/finances.tsx', 'src/components/ReceiptAttach.tsx']) assert.doesNotMatch(src(path), /checkOnce\(/, path);
});
