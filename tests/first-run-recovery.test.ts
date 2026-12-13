// 7.0 first run ("useful for one person first") and reasons for the person in recovery to join: "What's happening?"
// starts the family from the answer, Today opens with words and a plan for one person, and the person in recovery has
// their own progress (days, check-ins, wins, trust earned back, fair money).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadModule } from './helpers/module';

const el = (type: any, props: any) => ({ type, props });
const all = (n: any): any[] => (!n || typeof n !== 'object' ? [] : Array.isArray(n) ? n.flatMap(all) : [n, ...all(n.props?.children)]);
const ui = new Proxy({}, { get: (_o, k) => String(k) });
const tick = () => new Promise((r) => setTimeout(r, 0));

function memoryStorage(init: Record<string, string> = {}) {
  const disk = new Map(Object.entries(init));
  return { disk, mod: { __esModule: true, default: { getItem: async (k: string) => disk.get(k) ?? null, setItem: async (k: string, v: string) => { disk.set(k, v); }, removeItem: async (k: string) => { disk.delete(k); } } } };
}

/* ---------- src/lib/firstRun.ts ---------- */

test('each answer starts the family as it says: the stage when the answer gives it, else "still using" and Today asks', () => {
  const FR = loadModule('src/lib/firstRun.ts', { '@react-native-async-storage/async-storage': memoryStorage().mod });
  assert.deepEqual(FR.familyStart('using'), { stage: 'active', focus: 'treatment' });
  assert.deepEqual(FR.familyStart('treatment'), { stage: 'treatment', focus: 'treatment' });
  assert.deepEqual(FR.familyStart('recovery'), { stage: 'recovery', focus: 'relapse' });
  for (const s of ['scary', 'money', 'myself', null]) assert.deepEqual(FR.familyStart(s), { stage: 'active' }, String(s));
  assert.equal(FR.SITUATION_START.scary.focus, 'safety');
  assert.equal(FR.SITUATION_START.money.focus, 'money');
  assert.equal(FR.SITUATION_START.myself.focus, 'myself');
  assert.equal(FR.SITUATION_START.inRecovery.role, 'recovery');
  assert.equal(FR.asksDaysFor('treatment') && FR.asksDaysFor('recovery') && !FR.asksDaysFor('using') && !FR.asksDaysFor(null), true);
});

test('the first-run answer is kept for the family it was made for only, cut to what the Coach takes, and goes on "Got it"', async () => {
  const st = memoryStorage();
  const FR = loadModule('src/lib/firstRun.ts', { '@react-native-async-storage/async-storage': st.mod });
  await FR.saveFirstRun({ familyId: 'fam', uid: 'ana', situation: 'money', text: 'x'.repeat(2000), at: '2026-11-30T10:00:00Z' });
  const r = await FR.readFirstRun('fam', 'ana');
  assert.equal(r.situation, 'money');
  assert.equal(r.text.length, FR.OWN_WORDS_MAX);
  assert.equal(r.asked, false);
  assert.equal(await FR.readFirstRun('other', 'ana'), null, 'another family on this phone');
  assert.equal(await FR.readFirstRun(undefined, 'ana'), null);
  await FR.markFirstRunAsked('fam', 'ana');
  assert.equal((await FR.readFirstRun('fam', 'ana')).asked, true);
  st.disk.set('fb.firstRun', JSON.stringify({ familyId: 'fam', uid: 'ana', situation: 'not-a-thing', text: '' }));
  assert.equal(await FR.readFirstRun('fam', 'ana'), null, 'an answer this build doesn\'t know');
  st.disk.set('fb.firstRun', '{oops');
  assert.equal(await FR.readFirstRun('fam', 'ana'), null);
  await FR.saveFirstRun({ familyId: 'fam', uid: 'ana', situation: 'using', text: '', at: '' });
  await FR.clearFirstRun();
  assert.equal(await FR.readFirstRun('fam', 'ana'), null);
  const now = Date.parse('2026-11-30T12:00:00Z');
  assert.equal(FR.typedWithinADay('2026-11-30T10:00:00Z', now), true);
  assert.equal(FR.typedWithinADay('2026-11-29T11:00:00Z', now), false);
  assert.equal(FR.typedWithinADay('', now), false);
  // Usage counts (track B) come from the store and the screens' routes and rows, not from here.
  assert.equal(FR.milestone, undefined);
});

test('every answer has its words, its plan and its own title in both languages, with no mention of a loved one dying', () => {
  const FR = loadModule('src/lib/firstRun.ts', { '@react-native-async-storage/async-storage': memoryStorage().mod });
  for (const lang of ['en', 'es']) {
    const j = JSON.parse(readFileSync(`src/locales/${lang}/firstRun.json`, 'utf8'));
    for (const s of FR.SITUATIONS) {
      for (const k of ['title', 'sub']) assert.equal(typeof j.situations[s][k], 'string', `${lang} ${s}.${k}`);
      for (const k of ['words', 's1', 's2', 's3']) assert.equal(typeof j.plan.situations[s][k], 'string', `${lang} plan ${s}.${k}`);
    }
    assert.match(j.plan.askPrompt, /\{\{situation\}\}[\s\S]*\{\{text\}\}/);
    assert.match(j.defaultFamilyName, /\{\{name\}\}/);
    const text = JSON.stringify(j) + readFileSync(`src/locales/${lang}/nextStep.json`, 'utf8') + readFileSync(`src/locales/${lang}/recovery.json`, 'utf8');
    assert.doesNotMatch(text, /\b(?:die|dies|died|dying|death|funeral|grief|bereave)\b|muri[oó]|muerte|fallec|duelo/i);
    assert.doesNotMatch(text, /doctor (?:reviews|checks)|un médico revisa/i);
  }
  // Spanish: tú, and the reader's feminine forms.
  const es = readFileSync('src/locales/es/firstRun.json', 'utf8');
  assert.match(es, /agotada/);
  assert.match(es, /cuando estés lista/i);
  assert.doesNotMatch(es, /\busted\b/i);
});

/* ---------- Onboarding: "What's happening?" ---------- */

function onboarding(opts: { crisis?: (s: string) => boolean; storage?: ReturnType<typeof memoryStorage> } = {}) {
  const slots: any[] = []; let at = 0; const effects: (() => any)[] = [];
  const react = {
    useState: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = typeof init === 'function' ? init() : init; return [slots[k], (v: any) => (slots[k] = typeof v === 'function' ? v(slots[k]) : v)]; },
    useRef: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = { current: init }; return slots[k]; },
    useEffect: (fn: () => any, deps?: any[]) => { const k = at++; const old = slots[k]; if (!old || !deps || old.deps.some((d: any, i: number) => !Object.is(d, deps[i]))) { slots[k] = { deps }; effects.push(fn); } },
  };
  const made: any[] = [];
  const fresh: any[] = [];
  const storage = opts.storage ?? memoryStorage();
  const { default: Onboarding } = loadModule('app/onboarding.tsx', { 'react-native-keyboard-controller': { KeyboardAwareScrollView: 'KASV' },
    '@expo/vector-icons': { Ionicons: 'I' }, '@/components/AccountSection': { AccountSection: 'AS' }, react,
    'react-native': { StyleSheet: { create: (s: any) => s }, Text: 'Text', View: 'View' },
    'react-native-safe-area-context': { SafeAreaView: 'SA' }, 'react-i18next': { useTranslation: (ns?: string) => ({ t: (k: string, o?: any) => (o?.name ? `${ns ?? ''}:${k}:${o.name}` : k) }) },
    'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' }, '@/components/ui': ui,
    '@/lib/dates': { addDays: (d: Date, n: number) => new Date(d.getTime() + n * 864e5), dayKey: (d: Date = new Date()) => d.toISOString().slice(0, 10) },
    '@/lib/pendingRequest': { takeEndedRequest: async () => null },
    '@/lib/pendingConnect': { clearPendingConnect: async () => {}, clearPendingInvite: async () => {}, markFreshFamily: async (id: string, f: any) => { fresh.push([id, f]); }, readPendingConnect: async () => null, readPendingInvite: async () => null, savePendingConnect: async () => {} },
    '@/lib/onboardingForm': loadModule('src/lib/onboardingForm.ts', {}),
    '@/lib/coach': { looksLikeCrisis: opts.crisis ?? (() => false) },
    '@/lib/firstRun': loadModule('src/lib/firstRun.ts', { '@react-native-async-storage/async-storage': storage.mod }),
    '@/store/FamilyStore': { useFamily: () => ({ syncError: null, mode: 'noFamily', session: { user: { id: 'ana' } }, createFamily: async (...a: any[]) => { made.push(a); return { error: null, created: true, familyId: 'fam' }; }, joinFamily: async () => null, createOrg: async () => null, joinOrg: async () => null }) },
    '@/theme': { colors: {}, radius: {}, space: () => 0 },
    '@/components/ChoicePressable': { ChoicePressable: 'CP' },
    '@/components/safety/EmergencyFooter': { EmergencyFooter: 'EmergencyFooter' },
  });
  const render = () => { at = 0; const out = all(Onboarding()); while (effects.length) effects.shift()!(); return out; };
  const choose = (id: string) => render().find((n) => n.type === 'CP' && n.props.testID === id).props.onPress();
  const field = (label: string) => render().find((n) => n.type === 'Field' && n.props.label === label);
  const button = (title: string) => render().find((n) => n.type === 'Button' && n.props.title === title);
  return { render, choose, field, button, made, fresh, storage };
}

test('"What\'s happening?" comes first: a helper\'s answers, the person in recovery\'s own, then a family\'s code, then professionals', () => {
  const m = onboarding();
  const ids = m.render().filter((n) => n.type === 'CP').map((n) => n.props.testID);
  assert.deepEqual(ids, ['situation-using', 'situation-scary', 'situation-money', 'situation-treatment', 'situation-recovery', 'situation-myself', 'situation-inRecovery', 'path-join', 'path-practice', 'path-staff']);
  assert.ok(m.render().some((n) => n.props?.children === 'title'), 'the "What\'s happening?" title');
  assert.equal(m.field('ownWords'), undefined, 'nothing asked before an answer');
});

test('an answer starts the family with its stage and focus, a default family name, and keeps their words for Today', async () => {
  const m = onboarding();
  m.choose('situation-recovery');
  m.field('ownWords').props.onChangeText('  He came home Friday and I keep checking his room.  ');
  m.field('onboarding.firstName').props.onChangeText('Ana');
  assert.equal(m.button('onboarding.createSubmit').props.disabled, false, 'no family name needed');
  assert.ok(m.field('onboarding.daysTreatment'), 'the days since they stopped, for an answer that says they have');
  m.field('onboarding.daysTreatment').props.onChangeText('20');
  await m.button('onboarding.createSubmit').props.onPress();
  const [familyName, you, start, stage] = m.made[0];
  assert.equal(familyName, 'firstRun:defaultFamilyName:Ana');
  assert.equal(you.role, 'parent');
  assert.equal(start, new Date(Date.now() - 20 * 864e5).toISOString().slice(0, 10));
  assert.deepEqual(stage, { stage: 'recovery', focus: 'relapse' });
  assert.deepEqual(m.fresh, [['fam', null]], 'the focus is saved with the family');
  await tick();
  const saved = JSON.parse(m.storage.disk.get('fb.firstRun')!);
  assert.equal(saved.uid, 'ana', 'kept with the account that typed it');
  assert.equal(saved.familyId, 'fam');
  assert.equal(saved.situation, 'recovery');
  assert.equal(saved.text, 'He came home Friday and I keep checking his room.');
});

test('an answer without a stage ("support for myself"): "still using", and what\'s hardest kept on the phone for the first step', async () => {
  const m = onboarding();
  m.choose('situation-myself');
  m.field('onboarding.firstName').props.onChangeText('Ana');
  m.field('onboarding.familyName').props.onChangeText('The Lees');
  assert.equal(m.field('onboarding.daysTreatment'), undefined);
  await m.button('onboarding.createSubmit').props.onPress();
  assert.equal(m.made[0][0], 'The Lees');
  assert.deepEqual(m.made[0][3], { stage: 'active' });
  assert.deepEqual(m.fresh, [['fam', 'myself']]);
});

test('"I\'m the one in recovery" picks their role; picking a helper\'s answer after it goes back to a helper', async () => {
  const m = onboarding();
  m.choose('situation-inRecovery');
  assert.equal(m.render().filter((n) => n.type === 'Chips')[0].props.value, 'recovery');
  assert.ok(m.field('onboarding.days'), 'their own days');
  m.choose('situation-using');
  assert.equal(m.render().filter((n) => n.type === 'Chips')[0].props.value, 'parent');
  // And the role chips can say it too.
  m.render().filter((n) => n.type === 'Chips')[0].props.onChange('recovery');
  m.field('onboarding.firstName').props.onChangeText('Sam');
  await m.button('onboarding.createSubmit').props.onPress();
  assert.equal(m.made[0][3], undefined, 'no stage from the person in recovery');
  assert.deepEqual(m.fresh, [], 'their family isn\'t marked for a helper\'s first step');
  await tick();
  assert.equal(JSON.parse(m.storage.disk.get('fb.firstRun')!).situation, 'inRecovery');
});

test('danger first: "something scary" or emergency words show the emergency numbers before anything else is asked', () => {
  const m = onboarding({ crisis: (s) => /not breathing/.test(s) });
  m.choose('situation-using');
  const footers = () => m.render().filter((n) => n.type === 'EmergencyFooter').length;
  const before = footers();
  assert.equal(before, 1, 'only the footer every setup screen has');
  m.field('ownWords').props.onChangeText('he is not breathing');
  assert.equal(footers(), before + 1, 'emergency help shows in the card');
  m.field('ownWords').props.onChangeText('he is fine now');
  assert.equal(footers(), before);
  m.choose('situation-scary');
  assert.equal(footers(), before + 1);
  assert.ok(m.render().some((n) => n.props?.children === 'dangerNow'));
});

test('joining with a code as the person in recovery says what\'s in it for them', () => {
  const m = onboarding();
  m.choose('path-join');
  assert.equal(m.render().some((n) => n.props?.children === 'join.title'), false, 'not before a role is picked');
  m.render().filter((n) => n.type === 'Chips')[0].props.onChange('recovery');
  const texts = m.render().map((n) => n.props?.children);
  for (const k of ['join.title', 'join.days', 'join.trust', 'join.money']) assert.ok(texts.includes(k), k);
  m.render().filter((n) => n.type === 'Chips')[0].props.onChange('spouse');
  assert.equal(m.render().some((n) => n.props?.children === 'join.title'), false);
});

/* ---------- Today's first-run card ---------- */

function firstRunCard(run: any, opts: { plus?: boolean; left?: number | null; crisis?: boolean } = {}) {
  const slots: any[] = []; let at = 0;
  const react = { useState: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = init; return [slots[k], (v: any) => { slots[k] = v; }]; }, useCallback: (f: any) => f };
  const pushed: any[] = [];
  const armed: string[] = [];
  const st = memoryStorage(run ? { 'fb.firstRun': JSON.stringify(run) } : {});
  const FR = loadModule('src/lib/firstRun.ts', { '@react-native-async-storage/async-storage': st.mod });
  const { FirstRunCard } = loadModule('src/components/today/FirstRunCard.tsx', {
    '@expo/vector-icons': { Ionicons: 'I' }, 'expo-router': { router: { push: (h: any) => pushed.push(h) }, useFocusEffect: (fn: () => any) => fn() }, react,
    'react-i18next': { useTranslation: () => ({ t: (k: string, o?: any) => (o?.text ? `${k}|${o.situation}|${o.text}` : k) }) },
    'react-native': { Text: 'Text', View: 'View' }, 'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' }, '@/components/ui': ui,
    '@/components/PlusUpsell': { usePlus: () => !!opts.plus }, '@/lib/freeAi': { useFreeAi: () => ({ left: opts.left === undefined ? 2 : opts.left }) },
    '@/lib/coach': { looksLikeCrisis: () => !!opts.crisis }, '@/lib/firstRun': FR, '@/lib/limits': { clip: (s: string) => s },
    '@/lib/talk': { armAutoSend: (q: string) => { armed.push(q); return 'tok'; }, TALK_QUESTION_MAX: 3000 },
    '@/store/FamilyStore': { useFamily: () => ({ state: { familyId: 'fam' }, me: { id: 'm', userId: 'ana' }, mode: 'synced' }) },
    '@/theme': { colors: {}, radius: {}, space: () => 0 },
  });
  const render = () => { at = 0; return all(FirstRunCard()); };
  return { render, pushed, armed, st };
}

test('Today\'s first card: words and three steps for the answer, the Coach for their own words, the family as an offer', async () => {
  const m = firstRunCard({ familyId: 'fam', uid: 'ana', situation: 'money', text: 'He wants $500 for rent', at: new Date().toISOString() });
  m.render();
  await tick();
  const texts = () => m.render().map((n) => n.props?.children).flat().filter((c) => typeof c === 'string');
  for (const k of ['plan.label', 'plan.situations.money.words', 'plan.situations.money.s1', 'plan.situations.money.s2', 'plan.situations.money.s3', 'plan.alone']) assert.ok(texts().includes(k), k);
  assert.equal(texts().includes('plan.danger'), false);
  const ask = m.render().find((n) => n.type === 'Button' && n.props.title === 'plan.ask');
  assert.ok(ask, 'their own words can go to the Coach');
  assert.ok(m.render().find((n) => n.type === 'Button' && n.props.title === 'plan.inviteButton'), 'inviting the family is offered');
  ask.props.onPress();
  assert.deepEqual(m.armed, ['plan.askPrompt|situations.money.title|He wants $500 for rent']);
  assert.deepEqual(m.pushed, [{ pathname: '/(tabs)/coach', params: { send: 'tok' } }]);
  assert.ok(texts().includes('plan.asked'), 'says where the answer is, once it was sent');
  await tick();
  m.render().find((n) => n.type === 'Button' && n.props.title === 'plan.done').props.onPress();
  assert.deepEqual(m.render(), [], '"Got it": gone');
  await tick();
  assert.equal(m.st.disk.has('fb.firstRun'), false);
});

test('the first card never leads to a paywall, shows danger first, and isn\'t there without an answer from this phone', async () => {
  const none = firstRunCard({ familyId: 'fam', uid: 'ana', situation: 'using', text: 'He drinks every night', at: '' }, { left: 0 });
  none.render(); await tick();
  assert.equal(none.render().some((n) => n.props?.title === 'plan.ask'), false, 'no free question left: no Coach button');
  const plus = firstRunCard({ familyId: 'fam', uid: 'ana', situation: 'using', text: 'He drinks every night', at: '' }, { left: 0, plus: true });
  plus.render(); await tick();
  assert.ok(plus.render().some((n) => n.props?.title === 'plan.ask'));
  const scary = firstRunCard({ familyId: 'fam', uid: 'ana', situation: 'scary', text: '', at: '' });
  scary.render(); await tick();
  assert.ok(scary.render().some((n) => n.props?.title === 'plan.dangerButton'));
  assert.equal(scary.render().some((n) => n.props?.title === 'plan.ask'), false, 'no words typed: nothing to send');
  const words = firstRunCard({ familyId: 'fam', uid: 'ana', situation: 'using', text: 'she took all her pills', at: '' }, { crisis: true });
  words.render(); await tick();
  assert.ok(words.render().some((n) => n.props?.title === 'plan.dangerButton'));
  const other = firstRunCard({ familyId: 'another', uid: 'ana', situation: 'using', text: '', at: '' });
  other.render(); await tick();
  assert.deepEqual(other.render(), []);
});

/* ---------- The person in recovery's own progress ---------- */

const RP = loadModule('src/lib/recoveryProgress.ts', {
  '@/lib/dayKeys': loadModule('src/lib/dayKeys.ts', {}), '@/lib/financeRules': loadModule('src/lib/financeRules.ts', {}), '@/lib/moneyTypes': loadModule('src/lib/moneyTypes.ts', {}),
});

test('check-in streak: days in a row up to today, or up to yesterday while today\'s isn\'t in; only their own', () => {
  const c = (day: string, memberId = 'sam') => ({ memberId, day });
  const rows = [c('2026-11-30'), c('2026-11-29'), c('2026-11-28'), c('2026-11-26'), c('2026-11-30', 'mom')];
  assert.equal(RP.checkInStreak(rows, 'sam', '2026-11-30'), 3);
  assert.equal(RP.checkInStreak(rows.slice(1), 'sam', '2026-11-30'), 2, 'today not in yet: the streak still stands');
  assert.equal(RP.checkInStreak(rows, 'sam', '2026-12-02'), 0);
  assert.equal(RP.checkInStreak(rows, 'mom', '2026-11-30'), 1);
  assert.equal(RP.checkInStreak([c('2026-03-01'), c('2026-02-28')], 'sam', '2026-03-01'), 2, 'across a month end');
});

test('wins and meetings: their own, with the family\'s cheers and the latest first', () => {
  const w = (id: string, at: string, cheers: string[], memberId = 'sam') => ({ id, memberId, text: id, at, cheers });
  const wins = RP.myWins([w('a', '2026-11-01', ['mom']), w('b', '2026-11-20', ['mom', 'dad']), w('c', '2026-11-25', [], 'mom')], 'sam');
  assert.deepEqual([wins.count, wins.cheers, wins.latest.id], [2, 3, 'b']);
  assert.deepEqual(RP.myWins([], 'sam'), { count: 0, cheers: 0, latest: undefined });
  const m = (date: string, memberId = 'sam') => ({ memberId, date });
  assert.equal(RP.meetingsThisWeek([m('2026-11-30'), m('2026-11-24'), m('2026-11-23'), m('2026-11-29', 'mom')], 'sam', '2026-11-30'), 2);
});

test('trust earned back: the steps earned, and the next one being worked on with its days, from a saved start day only', () => {
  const s = (id: string, status: string, days?: number, createdAt = '2026-11-01') => ({ id, title: id, requirement: `req ${id}`, days, status, agreements: {}, createdAt, earnedAt: status === 'earned' ? createdAt : undefined });
  const steps = [s('keys', 'working', 60), s('phone', 'earned'), s('curfew', 'working', 30, '2026-11-05'), s('trip', 'paused', 10)];
  const t = RP.trustSummary(steps, 12);
  assert.equal(t.total, 4);
  assert.deepEqual(t.earned.map((x: any) => x.id), ['phone']);
  assert.equal(t.next.step.id, 'curfew', 'the nearest one being worked on (a paused one waits)');
  assert.equal(t.next.daysLeft, 18);
  assert.equal(Math.round(t.next.progress * 100), 40);
  assert.equal(RP.trustSummary(steps, null).next.daysLeft, 30, 'no start day saved: nothing counted');
  assert.equal(RP.trustSummary([s('trip', 'paused', 10)], 3).next.paused, true);
  assert.equal(RP.trustSummary([s('phone', 'earned')], 3).next, undefined, 'all earned');
  assert.deepEqual(RP.trustSummary([], 3), { total: 0, earned: [] });
  assert.equal(RP.trustSummary([s('talk', 'working')], 3).next.progress, null, 'not counted in days');
});

test('fair money: the agreed rules, and exactly what lets them ask again', () => {
  const rules = { monthlyCap: 600, noCash: true, requireReceipt: true, approvalsNeeded: 2 };
  const r = (over: any) => ({ id: 'r', requesterId: 'sam', amount: 80, purpose: 'p', category: 'groceries', payTo: 'vendor', status: 'approved', votes: {}, receiptConfirmed: false, createdAt: '2026-11-20T00:00:00Z', decidedAt: '2026-11-21T00:00:00Z', ...over });
  assert.equal(RP.moneySummary([], rules, 'sam').unlock.kind, 'canAsk');
  assert.equal(RP.moneySummary([], rules, 'sam').suggested, true, 'the starting rules are a suggestion until changed');
  assert.equal(RP.moneySummary([], { ...rules, proofForBills: false }, 'sam').suggested, false);
  assert.equal(RP.moneySummary([], { ...rules, monthlyCap: 400 }, 'sam').suggested, false);
  assert.equal(RP.moneySummary([r({ status: 'pending' })], rules, 'sam').unlock.kind, 'waitDecision');
  const owed = RP.moneySummary([r({ receiptOwed: true })], rules, 'sam');
  assert.equal(owed.unlock.kind, 'sendReceipt');
  assert.equal(owed.unlock.request.amount, 80);
  assert.equal(RP.moneySummary([r({ receiptOwed: true, receiptPath: 'f/r.jpg', receiptSource: 'library', receiptCheck: { verdict: 'looks_ok', reasons: [], path: 'f/r.jpg' } })], rules, 'sam').unlock.kind, 'waitReceiptLook');
  const done = RP.moneySummary([r({ id: 'a', receiptOwed: true, receiptPath: 'p', receiptAcceptedAt: '2026-11-22' }), r({ id: 'b', status: 'pending' }), r({ id: 'c', requesterId: 'mom', status: 'pending' })], rules, 'sam');
  assert.deepEqual([done.unlock.kind, done.pending, done.approved, done.receiptsAccepted], ['waitDecision', 1, 1, 1]);
  assert.equal(RP.moneySummary([r({ receiptOwed: true })], { ...rules, requireReceipt: false }, 'sam').unlock.kind, 'canAsk', 'receipts turned off: nothing holds them up');
});

test('My progress is the person in recovery\'s own; Today shows its card to them and the route exists; strings in both languages', () => {
  assert.match(readFileSync('src/components/recovery/MyProgress.tsx', 'utf8'), /if \(!p\.mine\) return <Intro icon="information-circle">\{t\('page\.notYours'\)\}<\/Intro>;/);
  assert.match(readFileSync('src/components/recovery/MyProgressCard.tsx', 'utf8'), /if \(!p\.mine\) return null;/);
  assert.match(readFileSync('app/tools/my-progress.tsx', 'utf8'), /<MyProgress \/>/);
  assert.match(readFileSync('app/(tabs)/index.tsx', 'utf8'), /\{me\.role === 'recovery' \? <MyProgressCard \/> : <WhatsGoingOnCard \/>\}/);
  const dig = (o: any, p: string) => p.split('.').reduce((x, k) => x?.[k], o);
  const en = JSON.parse(readFileSync('src/locales/en/recovery.json', 'utf8'));
  const es = JSON.parse(readFileSync('src/locales/es/recovery.json', 'utf8'));
  const keys = (o: any, pre = ''): string[] => Object.entries(o).flatMap(([k, v]) => (typeof v === 'object' ? keys(v, `${pre}${k}.`) : [`${pre}${k}`]));
  assert.deepEqual(keys(es).sort(), keys(en).sort());
  const vars = (s: string) => (s.match(/\{\{\w+\}\}/g) ?? []).sort().join();
  for (const k of keys(en)) assert.equal(vars(dig(es, k)), vars(dig(en, k)), k);
  for (const k of ['canAsk', 'waitDecision', 'sendReceipt', 'waitReceiptLook']) assert.equal(typeof en.page.money.unlock[k], 'string');
  // Dignity: no shame words, no motives.
  assert.doesNotMatch(JSON.stringify(en), /\b(?:addict|manipulat|lie|lying|liar|clean|dirty|failure|failed|enabler)\b/i);
});

test('the invite for the person in recovery says what\'s in it for them, from Family Members, while they have no account', () => {
  const fam = readFileSync('app/tools/family.tsx', 'utf8');
  assert.match(fam, /t\('recovery:invite\.message', \{ code: inviteCode, link: inviteLink\(inviteCode \?\? ''\) \}\)/);
  assert.match(fam, /me\.role !== 'recovery' && me\.role !== 'professional' && !recoveryOnApp \?/);
  for (const lang of ['en', 'es']) {
    const j = JSON.parse(readFileSync(`src/locales/${lang}/recovery.json`, 'utf8'));
    assert.match(j.invite.message, /\{\{link\}\}[\s\S]*\{\{code\}\}/);
  }
});

test('every new namespace is registered, and English and Spanish have the same keys and placeholders', () => {
  const idx = readFileSync('src/i18n/index.ts', 'utf8');
  const keys = (o: any, pre = ''): string[] => Object.entries(o).flatMap(([k, v]) => (typeof v === 'object' ? keys(v, `${pre}${k}.`) : [`${pre}${k}`]));
  const dig = (o: any, p: string) => p.split('.').reduce((x, k) => x?.[k], o);
  for (const ns of ['nextStep', 'firstRun', 'recovery']) {
    assert.match(idx, new RegExp(`'${ns}'`));
    assert.match(idx, new RegExp(`${ns}: en_${ns}`));
    assert.match(idx, new RegExp(`${ns}: es_${ns}`));
    const en = JSON.parse(readFileSync(`src/locales/en/${ns}.json`, 'utf8'));
    const es = JSON.parse(readFileSync(`src/locales/es/${ns}.json`, 'utf8'));
    assert.deepEqual(keys(es).sort(), keys(en).sort(), ns);
    const vars = (s: string) => (s.match(/\{\{\w+\}\}/g) ?? []).sort().join();
    for (const k of keys(en)) assert.equal(vars(dig(es, k)), vars(dig(en, k)), `${ns}:${k}`);
  }
});
