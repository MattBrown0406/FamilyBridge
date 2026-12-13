// 7.0 Today: ONE next step (src/lib/nextStep.ts), the Coach as the front door (src/lib/coachRoutes.ts), and the screens
// that use them. Crisis always wins; nothing waiting gives a calm step for the stage; every to-do Today makes has a kind.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadModule } from './helpers/module';

const NS = loadModule('src/lib/nextStep.ts', {});
const CR = loadModule('src/lib/coachRoutes.ts', {});

type Facts = Record<string, any>;
const base = (over: Facts = {}): Facts => ({ role: 'parent', stage: 'active', helper: true, canManage: true, todos: [], ...over });
const todo = (kind: string, key = kind, href = `/x/${kind}`) => ({ key, kind, href });
const pick = (f: Facts) => NS.nextStep(f);
const order = (f: Facts) => NS.rankSteps(f).map((s: any) => s.kind);

/* ---------- Priority ---------- */

test('crisis always wins: emergency words beat every to-do, then an overdose-risk window without naloxone, then a huddle', () => {
  const everything = NS.STEP_ORDER.filter((k: string) => !k.startsWith('rest') && !['crisisWords', 'insightSafety', 'overdoseWatch', 'unreadChat', 'meetingSoon', 'firstStep', 'planGap'].includes(k)).map((k: string) => todo(k));
  const all = base({ todos: everything, unreadChat: 3, meetingSoon: true, firstStep: { key: 'naloxone', href: '/tools/naloxone' }, plan: { pact: false, boundaries: 0, relapsePlan: false, trustSteps: 0, moneyRulesSet: false } });
  assert.equal(pick({ ...all, crisisWords: true }).kind, 'crisisWords');
  assert.equal(pick({ ...all, crisisWords: true }).href, '/tools/crisis');
  assert.equal(pick(all).kind, 'overdoseRisk', 'no naloxone at hand');
  assert.equal(pick({ ...all, todos: everything.filter((x: any) => x.kind !== 'overdoseRisk') }).kind, 'huddle');
  assert.ok(NS.isCrisisStep({ kind: 'huddle' }) && NS.isCrisisStep({ kind: 'crisisWords' }) && !NS.isCrisisStep({ kind: 'moneyVote' }));
});

test('an overdose-risk window with usable naloxone is a reminder after the plan (not "Safety first", and it can be put aside)', () => {
  const plan = [todo('pactToSign', 'pact'), todo('boundaryToAgree', 'b1'), todo('alignmentCheck', 'alignment'), todo('lesson', 'lesson')];
  const f = base({ todos: [todo('checkIn', 'checkin'), todo('overdoseRisk', 'tolerance'), ...plan], naloxoneReady: true });
  assert.deepEqual(order(f), ['checkIn', 'pactToSign', 'boundaryToAgree', 'alignmentCheck', 'lesson', 'overdoseWatch']);
  assert.equal(NS.isCrisisStep({ kind: 'overdoseWatch' }), false);
  // Once today's check-in is done, the plan comes next every day, not the naloxone reminder for a month.
  assert.equal(pick({ ...f, todos: f.todos.filter((x: any) => x.kind !== 'checkIn') }).kind, 'pactToSign');
  assert.equal(pick(base({ todos: [todo('overdoseRisk', 'tolerance')], naloxoneReady: true, skip: ['tolerance'] })).kind, 'restPractice', 'put aside');
  // No usable kit: a crisis, first, and it can't be put aside.
  const none = { ...f, naloxoneReady: false };
  assert.equal(pick(none).kind, 'overdoseRisk');
  assert.equal(pick({ ...none, skip: ['tolerance'] }).kind, 'overdoseRisk');
  assert.equal(pick(none).todoKey, 'tolerance', 'the to-do\'s own words (and href) either way');
});

test('a safety warning in a recent Family Insights read is a safety step (helpers only), right after emergency words', () => {
  const f = base({ todos: [todo('overdoseRisk', 'tolerance'), todo('moneyVote', 'r1')], insightSafety: true });
  assert.deepEqual(order(f).slice(0, 2), ['insightSafety', 'overdoseRisk']);
  assert.equal(pick(f).href, '/tools/insights');
  assert.ok(NS.isCrisisStep({ kind: 'insightSafety' }));
  assert.equal(pick({ ...f, crisisWords: true }).kind, 'crisisWords');
  assert.equal(pick({ ...f, skip: ['insightSafety'] }).kind, 'insightSafety', 'never put aside');
  assert.equal(pick({ ...f, helper: false, role: 'recovery' }).kind, 'overdoseRisk', 'not the person in recovery\'s');
});

test('the full order: safety, the loved one asking for help, people waiting, the first step, today, the plan, the rest', () => {
  const kinds = ['invite', 'handoffInfo', 'receiptWaiting', 'refill', 'locationAnswered', 'shift', 'lesson', 'alignmentCheck', 'carrying', 'boundaryToAgree', 'pactToSign', 'careTask', 'kit', 'checkIn', 'doses', 'outreachDay', 'apptToday',
    'careMessage', 'apptCheckIn', 'receiptOwed', 'receiptToLook', 'moneyVote', 'handoff', 'joinRequest', 'someoneStruggling', 'locationAsked', 'helpWindow', 'huddle', 'overdoseRisk'];
  const f = base({ todos: kinds.map((k) => todo(k)), crisisWords: true, insightSafety: true, unreadChat: 2, meetingSoon: true, firstStep: { key: 'askStart', href: '/(tabs)/coach' }, plan: { pact: false, boundaries: 0, relapsePlan: false, trustSteps: 0, moneyRulesSet: true } });
  assert.deepEqual(order(f), [
    'crisisWords', 'insightSafety', 'overdoseRisk', 'huddle',
    'helpWindow',
    'locationAsked', 'someoneStruggling', 'joinRequest', 'handoff', 'moneyVote', 'receiptToLook', 'receiptOwed', 'apptCheckIn', 'unreadChat', 'careMessage',
    'firstStep',
    'apptToday', 'meetingSoon', 'outreachDay', 'doses', 'checkIn', 'kit', 'careTask',
    'pactToSign', 'boundaryToAgree', 'carrying', 'alignmentCheck', 'planGap', 'lesson',
    'shift', 'locationAnswered', 'refill', 'receiptWaiting', 'handoffInfo', 'invite',
  ]);
});

test('pending approvals and money come before today\'s check-in; the oldest of a kind keeps Today\'s order', () => {
  const f = base({ todos: [todo('checkIn', 'checkin'), todo('moneyVote', 'r1'), todo('moneyVote', 'r2'), todo('joinRequest', 'join-p')] });
  assert.deepEqual(NS.rankSteps(f).map((s: any) => s.key), ['join-p', 'r1', 'r2', 'checkin']);
  assert.equal(pick(f).todoKey, 'join-p', 'a to-do step points at its to-do (its title and words show)');
});

test('unread family messages are a person waiting; an upcoming meeting is today\'s; neither for a professional\'s meeting', () => {
  assert.equal(pick(base({ todos: [todo('checkIn', 'checkin')], unreadChat: 4 })).kind, 'unreadChat');
  assert.equal(pick(base({ todos: [todo('checkIn', 'checkin')], unreadChat: 4 })).count, 4);
  assert.equal(pick(base({ todos: [todo('receiptOwed', 'my-receipt')], unreadChat: 4 })).kind, 'receiptOwed');
  assert.equal(pick(base({ todos: [todo('checkIn', 'checkin')], meetingSoon: true })).kind, 'meetingSoon');
  assert.equal(pick(base({ role: 'professional', helper: false, meetingSoon: true })).kind, 'restPractice');
  assert.equal(pick(base({ unreadChat: 0 })).kind, 'restPractice');
});

test('a new family\'s first step beats today\'s check-in and the invite, but not someone waiting', () => {
  const first = { key: 'askTreatment', href: '/(tabs)/coach' };
  const s = pick(base({ todos: [todo('checkIn', 'checkin'), todo('invite')], firstStep: first }));
  assert.equal(s.kind, 'firstStep');
  assert.equal(s.key, 'first-askTreatment');
  assert.equal(pick(base({ todos: [todo('moneyVote', 'r1')], firstStep: first })).kind, 'moneyVote');
});

test('the plan: the first part not written yet for the stage, helpers only; money rules only for a parent or partner', () => {
  const none = { pact: false, boundaries: 0, relapsePlan: false, trustSteps: 0, moneyRulesSet: false };
  assert.equal(NS.planGap('active', none, true), 'pact');
  assert.equal(NS.planGap('active', { ...none, pact: true }, true), 'boundaries');
  assert.equal(NS.planGap('active', { ...none, pact: true, boundaries: 1 }, true), 'money');
  assert.equal(NS.planGap('active', { ...none, pact: true, boundaries: 1 }, false), null);
  assert.equal(NS.planGap('treatment', none, true), 'boundaries');
  assert.equal(NS.planGap('treatment', { ...none, boundaries: 2 }, true), 'relapse');
  assert.equal(NS.planGap('recovery', none, true), 'relapse');
  assert.equal(NS.planGap('recovery', { ...none, relapsePlan: true }, true), 'trust');
  const step = pick(base({ stage: 'recovery', plan: { ...none, relapsePlan: true } }));
  assert.deepEqual([step.kind, step.section, step.href, step.key], ['planGap', 'trust', '/tools/trust', 'plan-trust']);
  assert.equal(pick(base({ role: 'recovery', helper: false, plan: none })).kind, 'restProgress', 'the person in recovery is never handed a plan section to write');
  assert.equal(pick(base({ plan: { pact: true, boundaries: 1, relapsePlan: true, trustSteps: 1, moneyRulesSet: true } })).kind, 'restPractice');
});

test('nothing waiting: a calm step for the stage, and the person in recovery\'s own progress', () => {
  assert.deepEqual([pick(base()).kind, pick(base()).href], ['restPractice', '/tools/rehearse']);
  assert.deepEqual([pick(base({ stage: 'treatment' })).kind, pick(base({ stage: 'treatment' })).href], ['restLetter', '/tools/letters']);
  assert.deepEqual([pick(base({ stage: 'recovery' })).kind, pick(base({ stage: 'recovery' })).href], ['restWin', '/tools/wins']);
  const mine = pick(base({ role: 'recovery', helper: false, stage: 'recovery' }));
  assert.deepEqual([mine.kind, mine.href], ['restProgress', '/tools/my-progress']);
});

test('"Not now" puts a step aside (the next one shows); with everything aside, the calm step', () => {
  const f = base({ todos: [todo('moneyVote', 'r1'), todo('checkIn', 'checkin')] });
  assert.equal(pick({ ...f, skip: ['r1'] }).kind, 'checkIn');
  assert.equal(pick({ ...f, skip: ['r1', 'checkin'] }).kind, 'restPractice');
  assert.equal(pick(f).kind, 'moneyVote', 'not skipped: first again');
});

test('a safety step can never be put aside: a new (or the same) emergency always comes first, whatever was put aside', () => {
  const f = base({ todos: [todo('moneyVote', 'r1'), todo('overdoseRisk', 'tolerance'), todo('huddle', 'huddle')], crisisWords: true });
  const skip = ['crisisWords', 'tolerance', 'huddle', 'r1'];
  assert.deepEqual(NS.rankSteps({ ...f, skip }).map((x: any) => x.kind), ['crisisWords', 'overdoseRisk', 'huddle']);
  assert.equal(pick({ ...f, skip, crisisWords: false }).kind, 'overdoseRisk');
  assert.equal(pick({ ...f, skip, crisisWords: false, todos: [todo('huddle', 'huddle'), todo('moneyVote', 'r1')] }).kind, 'huddle');
  // The card offers no "Not now" for one.
  assert.match(readFileSync('src/components/today/NextStepCard.tsx', 'utf8'), /\{crisis \? null : <Button small kind="ghost" title=\{t\('notNow'\)\} onPress=\{onSkip\} \/>\}/);
});

test('the person in recovery: their receipt to send comes before their check-in', () => {
  const f = base({ role: 'recovery', helper: false, stage: 'recovery', todos: [todo('checkIn', 'checkin'), todo('receiptOwed', 'my-receipt'), todo('pactToSign', 'pact')] });
  assert.deepEqual(order(f), ['receiptOwed', 'checkIn', 'pactToSign']);
});

/* ---------- Today tags every to-do; the words exist ---------- */

test('every to-do Today makes has a kind the next step knows, and every step has its words in both languages', () => {
  const today = readFileSync('app/(tabs)/index.tsx', 'utf8');
  const pushes = today.match(/todos\.push\(\{[^\n]*\}\);/g) ?? [];
  assert.ok(pushes.length >= 20, 'the to-dos');
  for (const p of pushes) {
    const kinds = [...p.matchAll(/kind: (?:act \? )?'(\w+)'(?: : '(\w+)')?/g)].flatMap((m) => [m[1], m[2]]).filter(Boolean);
    assert.ok(kinds.length, `no kind: ${p.slice(0, 80)}`);
    for (const k of kinds) assert.ok(NS.STEP_ORDER.includes(k), k);
  }
  for (const lang of ['en', 'es']) {
    const j = JSON.parse(readFileSync(`src/locales/${lang}/nextStep.json`, 'utf8'));
    for (const k of NS.STEP_ORDER) assert.equal(typeof j.why[k], 'string', `${lang} why.${k}`);
    for (const k of ['crisisWords', 'meetingSoon', 'restPractice', 'restLetter', 'restWin', 'restProgress']) assert.equal(typeof j.steps[k].title, 'string', `${lang} ${k}`);
    for (const k of ['title_one', 'title_other']) assert.match(j.steps.unreadChat[k], /\{\{count\}\}/);
    for (const k of ['pact', 'boundaries', 'money', 'relapse', 'trust']) assert.equal(typeof j.steps.planGap[k].title, 'string', `${lang} plan ${k}`);
    for (const k of Object.keys(CR.COACH_ROUTE_HREF)) assert.equal(typeof j.routes[k], 'string', `${lang} route ${k}`);
  }
});

test('Today is one next step, not a dashboard; what it showed before is still reachable where it moved', () => {
  const today = readFileSync('app/(tabs)/index.tsx', 'utf8');
  const at = (x: string) => today.indexOf(x);
  assert.ok(at('<TodayFocus') > 0 && at('<TellMeCard') > at('<TodayFocus') && at('<TellMeCard') < at('</TodayFocus>'));
  assert.ok(at('<FirstRunCard />') < at('<TodayFocus'), 'the first-run plan above it');
  assert.ok(at('<InviteNextCard />') > at('</TodayFocus>'), 'inviting the family is an offer after the next step, not a gate');
  assert.match(today, /\{me\.role === 'recovery' \? <MyProgressCard \/> : <WhatsGoingOnCard \/>\}/, "D1's card; the person in recovery's own progress in its place");
  for (const kept of ['<ChatReleasePrompt />', '<IntakePrompt />', '<AuthorizationPrompt />', '<FamilyPlanEnded', '<StartDetailsCard', '<CoachingAfterSosOffer />']) assert.ok(at(kept) > 0, kept);
  // No consult offer from an Insights read (7.0 reads carry no readiness window; an older read's window is a rating).
  assert.equal(at('<ConsultOffer'), -1);
  assert.doesNotMatch(readFileSync('app/(tabs)/coach.tsx', 'utf8'), /Readiness window/);
  // The dashboard parts left Today ...
  for (const gone of ['<LinearGradient', "t('unity.title')", "t('latestWin.title')", "t('quick.title')", "t('money.title')", '<CareTeamCard', '<HandoffReview', 'WhatsGoingOnPlaceholder', "'window.headline", 'messengers.you']) assert.equal(at(gone), -1, gone);
  // ... to What's going on (days, latest win, unity score) ...
  assert.match(readFileSync('app/whats-going-on.tsx', 'utf8'), /<FamilyGlance \/>/);
  const glance = readFileSync('src/components/today/FamilyGlance.tsx', 'utf8');
  for (const k of ['<LinearGradient', "t('latestWin.title')", "t('unity.title')"]) assert.ok(glance.includes(k), k);
  // ... Life (money: the suggested-rules wording came along) and the next step's own rows (care team, handoffs).
  assert.match(readFileSync('src/components/hubs/MoneyCard.tsx', 'utf8'), /today:money\.ofSuggested/);
  const care = readFileSync('src/components/today/useCareTodos.ts', 'utf8');
  for (const k of ["kind: decides ? 'handoff' : 'handoffInfo'", "kind: 'careMessage'", "kind: 'careTask'"]) assert.ok(care.includes(k), k);
  // The old quick actions: meetings, wins and money are Life tools; "I was asked" is on Plan; a pause is in the chat.
  const hubs = readFileSync('src/lib/hubs.ts', 'utf8');
  for (const k of ["meetings: 'life'", "wins: 'life'", "finances: 'life'", "ask: 'plan'"]) assert.ok(hubs.includes(k), k);
  assert.match(readFileSync('app/(tabs)/chat.tsx', 'utf8'), /pauseOpen/);
  // The to-dos list ("For you today") is the next step plus "Also today" now, with Right now at its top for helpers.
  const focus = readFileSync('src/components/today/TodayFocus.tsx', 'utf8');
  assert.match(focus, /router\.push\('\/tools\/right-now'\)/);
  assert.match(focus, /const others = rankSteps\(\{ \.\.\.facts, skip: \[\] \}\)\.filter\(\(s\) => s\.key !== step\.key\)/, 'a step put aside stays in the list');
});

/* ---------- The Coach as the front door ---------- */

const routes = (question: string, answer = '', over: Record<string, any> = {}) => CR.coachRoutes({ question, answer, role: 'parent', stage: 'active', crisis: false, ...over }).map((r: any) => r.id);

test('coachRoutes: the question points to the tools, in English and Spanish, without accents or capitals mattering', () => {
  assert.deepEqual(routes('He keeps asking me for money for rent'), ['money']);
  assert.deepEqual(routes('Me pide dinero para la renta otra vez'), ['money']);
  assert.ok(routes('How do I talk to him about going to rehab?').includes('talkPlan'));
  assert.ok(routes('How do I talk to him about going to rehab?').includes('findProfessional'));
  assert.deepEqual(routes('She texted me at 2am asking for a ride. How do I reply to her message?').slice(0, 1), ['replyCheck']);
  assert.ok(routes('Quiero poner límites claros en la casa').includes('boundaries'));
  assert.ok(routes('Creo que tuvo una recaída').includes('relapsePlan'));
  assert.ok(routes('I am so exhausted and alone in this').includes('support'));
  assert.ok(routes('He said yes, he agreed to go to treatment!').includes('treatmentPlan'));
  assert.ok(routes('Where can I find an Al-Anon meeting?').includes('meetings'));
});

test('coachRoutes: "parent" isn\'t rent, "limited" isn\'t... a word start is needed; nothing matched: one tool for the stage', () => {
  assert.equal(routes('My parent is worried').includes('money'), false);
  assert.deepEqual(routes('I just feel lost'), ['talkPlan']);
  assert.deepEqual(routes('I just feel lost', '', { stage: 'treatment' }), ['letters']);
  assert.deepEqual(routes('I just feel lost', '', { stage: 'recovery' }), ['relapsePlan']);
  assert.deepEqual(routes('I just feel lost', '', { role: 'recovery' }), ['checkIn']);
});

test('coachRoutes: crisis first and never crowded out; the question counts more than the answer; three at most', () => {
  const r = routes('He is asking for money and wants to talk about boundaries and rehab and trust', 'Consider an Al-Anon meeting.', { crisis: true });
  assert.equal(r[0], 'crisis');
  assert.equal(r.length, 3);
  assert.deepEqual(routes('Something happened', 'You might set a boundary and look at money rules.').sort(), ['boundaries', 'money']);
  assert.equal(routes('money please', 'boundaries matter')[0], 'money', 'the question first');
  assert.equal(CR.coachRoutes({ question: 'x', answer: '', role: 'parent', crisis: true }).find((x: any) => x.id === 'crisis').href, '/tools/crisis');
});

test('coachRoutes: the person in recovery never gets a helper\'s tool; the server\'s own suggestions go first when it sends them', () => {
  const r = routes('How do I talk to them about the money and practice what to say?', '', { role: 'recovery' });
  assert.ok(!r.includes('talkPlan') && !r.includes('rehearse'));
  assert.ok(r.includes('money'));
  assert.deepEqual(routes('money', '', { suggested: ['naloxone', 'nonsense', 'money'] }), ['naloxone', 'money']);
  assert.deepEqual(routes('money', '', { suggested: ['letters'], role: 'recovery' }), ['money'], 'a helper\'s tool suggested is still left out');
  for (const [, href] of Object.entries(CR.COACH_ROUTE_HREF)) assert.ok(require('node:fs').existsSync(`app${String(href).replace('/(tabs)', '/(tabs)')}.tsx`), String(href));
});

test('the Coach screen shows the tools under its latest answer; Today\'s box sends through the one-time token and crisis help first', () => {
  const coach = readFileSync('app/(tabs)/coach.tsx', 'utf8');
  assert.match(coach, /\{lastAnswer && lastQuestion && !busy \? <CoachNextTools question=\{lastQuestion\.text\} crisis=\{!!lastQuestion\.crisis\} answer=\{lastAnswer\.text\}/);
  const tools = readFileSync('src/components/today/CoachNextTools.tsx', 'utf8');
  assert.match(tools, /crisis: crisis \|\| looksLikeCrisis\(question\)/);
  const tell = readFileSync('src/components/today/TellMeCard.tsx', 'utf8');
  assert.match(tell, /params: \{ send: armAutoSend\(clip\(q, TALK_QUESTION_MAX\)\) \}/);
  assert.ok(tell.indexOf("if (looksLikeCrisis(q)) router.push('/tools/crisis')") > tell.indexOf('armAutoSend('), 'crisis help opens on top of the conversation');
});

/* ---------- Today's "Tell me what happened" box, mounted ---------- */

test('Tell me what happened: nothing typed sends nothing; words go to the Coach by token; emergency words open crisis help too', () => {
  const pushed: any[] = [];
  const armed: string[] = [];
  const slots: any[] = []; let at = 0;
  const react = { useState: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = init; return [slots[k], (v: any) => { slots[k] = v; }]; } };
  const el = (type: any, props: any) => ({ type, props });
  const { TellMeCard } = loadModule('src/components/today/TellMeCard.tsx', {
    '@expo/vector-icons': { Ionicons: 'I' }, 'expo-router': { router: { push: (h: any) => pushed.push(h) } }, react,
    'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) },
    'react-native': { Pressable: 'Pressable', StyleSheet: { create: (s: any) => s }, Text: 'Text', TextInput: 'TextInput', View: 'View' },
    'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' }, '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }),
    '@/lib/coach': { looksLikeCrisis: (s: string) => /overdos/i.test(s) }, '@/lib/limits': { clip: (s: string) => s },
    '@/lib/talk': { armAutoSend: (q: string) => { armed.push(q); return `tok${armed.length}`; }, TALK_QUESTION_MAX: 3000 },
    '@/theme': { colors: {}, radius: {}, space: (n: number) => n },
  });
  const all = (n: any): any[] => (!n || typeof n !== 'object' ? [] : Array.isArray(n) ? n.flatMap(all) : [n, ...all(n.props?.children)]);
  const render = () => { at = 0; return all(TellMeCard({ recovery: false })); };
  const send = () => render().find((n) => n.type === 'Pressable').props;
  assert.equal(send().disabled, true);
  render().find((n) => n.type === 'TextInput').props.onChangeText('He yelled at me again');
  send().onPress();
  assert.deepEqual(armed, ['He yelled at me again']);
  assert.deepEqual(pushed, [{ pathname: '/(tabs)/coach', params: { send: 'tok1' } }], 'only the token travels');
  assert.equal(render().find((n) => n.type === 'TextInput').props.value, '', 'the box empties');
  render().find((n) => n.type === 'TextInput').props.onChangeText('I think she overdosed');
  send().onPress();
  assert.deepEqual(pushed.slice(1), [{ pathname: '/(tabs)/coach', params: { send: 'tok2' } }, '/tools/crisis']);
});

/* ---------- Today's focus, mounted ---------- */

function focus(over: { state?: any; me?: any; first?: any; seen?: string | null; crisis?: RegExp; care?: any[]; off?: string[]; aside?: string[] } = {}) {
  const slots: any[] = []; let at = 0;
  const aside: string[] = [];
  const react = { useState: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = init; return [slots[k], (v: any) => { slots[k] = typeof v === 'function' ? v(slots[k]) : v; }]; }, useCallback: (f: any) => f };
  const pushed: any[] = [];
  const el = (type: any, props: any) => ({ type, props });
  const state = {
    familyId: 'fam', stage: 'active', members: [], chat: [], coach: [], naloxoneKits: [], pacts: [{ id: 'p' }], boundaries: [{ id: 'b' }],
    relapsePlan: { warningSigns: [], steps: [] }, trustSteps: [], financeRules: { monthlyCap: 400, noCash: true, requireReceipt: true, approvalsNeeded: 2 }, ...over.state,
  };
  const me = over.me ?? { id: 'mom', name: 'Ana', role: 'parent' };
  const { TodayFocus } = loadModule('src/components/today/TodayFocus.tsx', {
    '@expo/vector-icons': { Ionicons: 'I' }, 'expo-router': { router: { push: (h: any) => pushed.push(h) }, useFocusEffect: (fn: () => any) => fn() }, react,
    'react-i18next': { useTranslation: () => ({ t: (k: string, o?: any) => (o?.count !== undefined ? `${k}:${o.count}` : k) }) },
    'react-native': { Pressable: 'Pressable', StyleSheet: { create: (s: any) => s }, Text: 'Text', View: 'View' },
    'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' }, '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }),
    '@/components/FirstStepCard': { useFirstStep: () => over.first ?? null }, '@/components/today/NextStepCard': { NextStepCard: 'NextStepCard' },
    '@/components/today/useCareTodos': { useCareTodos: () => over.care ?? [] }, '@/lib/dayKeys': loadModule('src/lib/dayKeys.ts', {}),
    '@/lib/featureSwitches': { useFeature: (k: string) => !(over.off ?? []).includes(k) },
    '@/lib/stepAside': { readAside: async () => over.aside ?? [], putAside: async (_f: string, _d: string, k: string) => { aside.push(k); return [k]; } },
    '@/lib/chatSeen': { readChatSeen: async () => (over.seen === undefined ? null : over.seen), unreadCount: loadModule('src/lib/chatSeen.ts', { '@react-native-async-storage/async-storage': { default: {} } }).unreadCount },
    '@/lib/coach': { looksLikeCrisis: (s: string) => (over.crisis ?? /overdos/i).test(s) }, '@/lib/financeRules': loadModule('src/lib/financeRules.ts', {}),
    '@/lib/firstRun': { readFirstRun: async () => null, typedWithinADay: (at: string, now: number) => now - Date.parse(at) < 864e5 },
    '@/lib/safety': { kitStatus: () => 'ok' }, '@/lib/scores': { canManageFamily: () => true },
    '@/store/FamilyStore': { useFamily: () => ({ state, me, mode: 'synced' }) }, '@/theme': { colors: {}, radius: {}, space: (n: number) => n },
  });
  const all = (n: any): any[] => (!n || typeof n !== 'object' ? [] : Array.isArray(n) ? n.flatMap(all) : [n, ...all(n.props?.children)]);
  const render = (todos: any[] = [], helper = me.role !== 'recovery') => { at = 0; return all(TodayFocus({ todos, helper, hold: false, children: el('Between', {}) })); };
  const card = (todos: any[] = [], helper?: boolean) => render(todos, helper).find((n) => n.type === 'NextStepCard').props;
  const also = (todos: any[] = [], helper?: boolean) => render(todos, helper).filter((n) => n.type === 'Pressable' && n.props.accessibilityHint !== undefined).map((n) => all(n).find((x) => x.type === 'Text').props.children);
  return { render, card, also, pushed, aside, state };
}
const td = (key: string, kind: string, title = key) => ({ key, kind, icon: 'i', color: 'c', title, sub: `${title} sub`, href: `/tools/${key}` });

test('Today\'s focus: the one next step with the to-do\'s own words; the rest as "Also today"; "Not now" moves to the next', () => {
  const m = focus();
  const todos = [td('checkin', 'checkIn', 'Daily check-in'), td('r1', 'moneyVote', 'Sam asked for $40')];
  const c = m.card(todos);
  assert.equal(c.step.kind, 'moneyVote');
  assert.deepEqual([c.view.title, c.view.sub], ['Sam asked for $40', 'Sam asked for $40 sub']);
  assert.deepEqual(m.also(todos), ['Daily check-in']);
  c.onStart();
  assert.deepEqual(m.pushed, ['/tools/r1']);
  c.onSkip();
  assert.equal(m.card(todos).step.kind, 'checkIn');
  assert.deepEqual(m.also(todos), ['Sam asked for $40'], 'put aside, still listed');
  const rendered = m.render(todos);
  assert.ok(rendered.findIndex((n) => n.type === 'NextStepCard') < rendered.findIndex((n) => n.type === 'Between'), 'the Coach\'s front door right under it');
});

test('Today\'s focus: words that look like an emergency, typed to the Coach today, make crisis help the one step', () => {
  const now = new Date().toISOString();
  const m = focus({ state: { coach: [{ id: 'q', from: 'me', text: 'I think he overdosed', at: now }, { id: 'a', from: 'coach', text: 'Call 911', at: now }] } });
  const c = m.card([td('r1', 'moneyVote')]);
  assert.equal(c.step.kind, 'crisisWords');
  assert.equal(c.view.title, 'steps.crisisWords.title');
  const old = focus({ state: { coach: [{ id: 'q', from: 'me', text: 'I think he overdosed', at: '2020-01-01T00:00:00Z' }] } });
  assert.equal(old.card([td('r1', 'moneyVote')]).step.kind, 'moneyVote', 'not from days ago');
  const theirs = focus({ state: { coach: [{ id: 'a', from: 'coach', text: 'If someone overdosed, call 911', at: now }] } });
  assert.equal(theirs.card([]).step.kind, 'restPractice', 'the Coach\'s own words don\'t count');
});

test('Today\'s focus: a new family\'s first step, unread family messages and the plan step come from facts, not to-dos', async () => {
  let started = 0; let done = 0;
  const first = { step: { key: 'askTreatment', icon: 'sparkles', href: '/(tabs)/coach', ask: 'getHelp' }, start: () => { started++; }, done: () => { done++; } };
  const m = focus({ first });
  const c = m.card([td('checkin', 'checkIn')]);
  assert.equal(c.step.kind, 'firstStep');
  assert.equal(c.view.title, 'firstStep.steps.askTreatment.title');
  c.onStart(); c.onSkip();
  assert.deepEqual([started, done, m.pushed.length], [1, 1, 0], 'its own start (the Coach with the question) and "Not now" (put away for good)');
  const chat = focus({ seen: '2026-11-01T00:00:00Z', state: { chat: [{ id: 'c1', memberId: 'dad', text: 'hi', at: '2026-11-02T00:00:00Z' }, { id: 'c2', memberId: 'mom', text: 'me', at: '2026-11-03T00:00:00Z' }] } });
  chat.render();
  await new Promise((r) => setTimeout(r, 0));
  const u = chat.card([td('checkin', 'checkIn')]);
  assert.deepEqual([u.step.kind, u.view.title], ['unreadChat', 'steps.unreadChat.title:1']);
  const plan = focus({ state: { pacts: [], boundaries: [] } });
  assert.deepEqual([plan.card([]).step.kind, plan.card([]).step.section], ['planGap', 'pact']);
  const mine = focus({ me: { id: 'sam', name: 'Sam', role: 'recovery' }, state: { pacts: [], boundaries: [], stage: 'recovery' } });
  assert.equal(mine.card([], false).step.kind, 'restProgress', 'the person in recovery: their own progress, never a plan section to write');
  assert.equal(mine.render([], false).some((n) => n.type === 'Pressable' && JSON.stringify(n.props.onPress).includes('right-now')), false);
});

test('coachRoutes: short words match whole words only ("urgent" is no urge, "cashier" no cash, "billing" no bill)', () => {
  assert.deepEqual(routes('Just checking in', 'If this is urgent, tap SOS.'), ['talkPlan']);
  assert.equal(routes('She works as a cashier and handles billing').includes('money'), false);
  assert.ok(routes('He has urges at night', '', { role: 'recovery' }).includes('checkIn'));
  assert.ok(routes('Should I pay his bills?').includes('money'));
});

test('Today\'s focus: "Not now" lasts the rest of the day (kept on the phone), and what was put aside earlier today stays aside', async () => {
  const m = focus();
  const todos = [td('r1', 'moneyVote', 'Sam asked for $40'), td('checkin', 'checkIn', 'Daily check-in')];
  m.card(todos).onSkip();
  assert.deepEqual(m.aside, ['r1']);
  const later = focus({ aside: ['r1'] });
  later.render(todos);
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(later.card(todos).step.kind, 'checkIn');
  assert.deepEqual(later.also(todos), ['Sam asked for $40'], 'still listed');
});

test('Today\'s focus: the care team\'s handoff, message and tasks are steps too; switch one_next_step off lists everything as before', () => {
  const care = [td('handoff-h1', 'handoff', 'Harbor recommends Pathways'), td('care-msg-1', 'careMessage', 'New from Rachel')];
  const m = focus({ care });
  assert.equal(m.card([td('checkin', 'checkIn')]).step.kind, 'handoff');
  assert.deepEqual(m.also([td('checkin', 'checkIn')]), ['New from Rachel', 'checkin']);
  const off = focus({ off: ['one_next_step'] });
  const nodes = off.render([td('r1', 'moneyVote', 'Sam asked for $40'), td('checkin', 'checkIn', 'Daily check-in')]);
  assert.equal(nodes.some((n) => n.type === 'NextStepCard'), false);
  assert.deepEqual(off.also([td('r1', 'moneyVote', 'Sam asked for $40'), td('checkin', 'checkIn', 'Daily check-in')]), ['Sam asked for $40', 'Daily check-in']);
});

test('the care team\'s rows: a handoff a parent decides (news for anyone else), the newest message, and open tasks', () => {
  const rows = (opts: { manage: boolean; news?: any; handoffs?: any[] }) => loadModule('src/components/today/useCareTodos.ts', {
    'react-i18next': { useTranslation: () => ({ t: (k: string, o?: any) => (o ? `${k}${JSON.stringify(o)}` : k) }) },
    '@/components/care/CareTeamCard': { careNews: () => opts.news ?? { links: [], myTasks: [], fresh: undefined } },
    '@/lib/handoffs': { familyPendingHandoffs: () => opts.handoffs ?? [] }, '@/lib/orgName': { orgName: (o: any) => o?.name ?? 'Practice' },
    '@/lib/scores': { canManageFamily: () => opts.manage },
    '@/store/FamilyStore': { useFamily: () => ({ state: { members: [], care: {} }, me: { id: 'me', role: 'parent' }, mode: 'synced' }) },
    '@/store/useCare': { useCare: () => ({ care: { orgs: [{ id: 'A', name: 'Harbor' }], staff: [{ id: 's1', name: 'Rachel' }] }, canToggleTask: () => true }) },
    '@/theme': { colors: {} },
  }).useCareTodos();
  const h = { id: 'h1', kind: 'handoff', fromOrgName: 'Harbor', toOrgName: 'Pathways' };
  assert.deepEqual(rows({ manage: true, handoffs: [h] }).map((r: any) => [r.key, r.kind, r.href]), [['handoff-h1', 'handoff', '/tools/professionals']]);
  assert.equal(rows({ manage: false, handoffs: [h] })[0].kind, 'handoffInfo');
  const news = { links: [{ orgId: 'A' }], myTasks: [{ id: 't', orgId: 'A', title: 'Go to Al-Anon' }], fresh: { id: 'm1', orgId: 'A', senderStaffId: 's1', text: 'How did it go?' } };
  const r = rows({ manage: true, news });
  assert.deepEqual(r.map((x: any) => x.kind), ['careMessage', 'careTask']);
  assert.equal(r[0].title, 'steps.careMessage.title{"name":"Rachel"}');
  assert.equal(r[0].sub, 'How did it go?');
  assert.deepEqual(r[1].href, { pathname: '/tools/professional/[orgId]', params: { orgId: 'A', tab: 'tasks' } });
});

test('"Not now" storage: today\'s keys for this family only; a new day or another family starts clean', async () => {
  const disk = new Map<string, string>();
  const SA = loadModule('src/lib/stepAside.ts', { '@react-native-async-storage/async-storage': { __esModule: true, default: { getItem: async (k: string) => disk.get(k) ?? null, setItem: async (k: string, v: string) => { disk.set(k, v); } } } });
  assert.deepEqual(await SA.putAside('fam', '2026-12-01', 'r1'), ['r1']);
  assert.deepEqual(await SA.putAside('fam', '2026-12-01', 'checkin'), ['r1', 'checkin']);
  assert.deepEqual(await SA.readAside('fam', '2026-12-01'), ['r1', 'checkin']);
  assert.deepEqual(await SA.readAside('fam', '2026-12-02'), [], 'a new day');
  assert.deepEqual(await SA.readAside('other', '2026-12-01'), []);
  assert.deepEqual(await SA.readAside(undefined, '2026-12-01'), []);
  disk.set('fb.nextStepAside', '{nope');
  assert.deepEqual(await SA.readAside('fam', '2026-12-01'), []);
});

test('the AI crisis check sits behind the word check in the Coach and the family chat, behind its own switch', () => {
  const coach = readFileSync('app/(tabs)/coach.tsx', 'utf8');
  assert.match(coach, /const words = looksLikeCrisis\(body\);\n\s*if \(words\) setCrisis\(true\);[\s\S]*const aiVerdict = words \? Promise\.resolve\(false\) : Promise\.resolve\(aiCrisis\(body, \(\) => onAiCrisis\(body, fid\)\)\)/);
  const chat = readFileSync('app/(tabs)/chat.tsx', 'utf8');
  assert.match(chat, /\} else aiCrisis\(body, \(\) => setCrisis\(true\)\);/);
  assert.match(readFileSync('src/lib/crisisCheck.ts', 'utf8'), /useAiCrisisSwitch = \(\): boolean => useFeature\('ai_crisis_check'\)/);
  const sw = loadModule('src/lib/featureSwitches.ts', { '@react-native-async-storage/async-storage': { default: { getItem: async () => null, setItem: async () => {} } }, react: { useSyncExternalStore: () => true }, '@/lib/supabase': { supabase: null } });
  assert.equal(sw.SWITCH_DEFAULTS.ai_crisis_check, true);
  assert.equal(sw.PROTECTED.has('ai_crisis_check'), false, 'Matt can turn it off; the word check stays either way');
  for (const lang of ['en', 'es']) assert.equal(typeof JSON.parse(readFileSync(`src/locales/${lang}/switches.json`, 'utf8')).admin.keys.ai_crisis_check, 'string');
  // The Today box and the tool buttons follow coach_front_door.
  assert.match(readFileSync('src/components/today/TellMeCard.tsx', 'utf8'), /const on = useFeature\('coach_front_door'\);[\s\S]*if \(!on\) return null;/);
  assert.match(readFileSync('src/components/today/CoachNextTools.tsx', 'utf8'), /if \(!on \|\| !routes\.length\) return null;/);
});

test('Today\'s focus: a to-do whose href is an object (a lesson, a practice page with its tab) opens as itself, as the step and in the list', () => {
  const lesson = td('lesson', 'lesson', 'This week\'s lesson');
  lesson.href = { pathname: '/tools/lesson/[key]', params: { key: 'a3' } } as any;
  const tasks = td('care-tasks', 'careTask', '2 tasks');
  tasks.href = { pathname: '/tools/professional/[orgId]', params: { orgId: 'A', tab: 'tasks' } } as any;
  const m = focus();
  m.card([lesson, tasks]).onStart();
  assert.deepEqual(m.pushed, [{ pathname: '/tools/professional/[orgId]', params: { orgId: 'A', tab: 'tasks' } }]);
  const row = m.render([lesson, tasks]).find((n) => n.type === 'Pressable' && n.props.accessibilityHint === 'This week\'s lesson sub');
  row.props.onPress();
  assert.deepEqual(m.pushed[1], { pathname: '/tools/lesson/[key]', params: { key: 'a3' } });
  assert.ok(!JSON.stringify(m.pushed).includes('[object Object]'));
  // With the one next step switched off, the list opens it as itself too.
  const off = focus({ off: ['one_next_step'] });
  off.render([lesson]).find((n) => n.type === 'Pressable' && n.props.accessibilityHint === 'This week\'s lesson sub').props.onPress();
  assert.deepEqual(off.pushed, [{ pathname: '/tools/lesson/[key]', params: { key: 'a3' } }]);
});

test('Today\'s focus: "Not now" on a safety step does nothing; a step put aside in one family isn\'t aside in another', () => {
  const now = new Date().toISOString();
  const m = focus({ state: { coach: [{ id: 'q', from: 'me', text: 'I think he overdosed', at: now }] } });
  const c = m.card([td('r1', 'moneyVote')]);
  assert.equal(c.step.kind, 'crisisWords');
  c.onSkip();
  assert.deepEqual(m.aside, [], 'nothing kept');
  assert.equal(m.card([td('r1', 'moneyVote')]).step.kind, 'crisisWords');
  // Family A: put the money vote aside. The same screen then shows family B: its own steps, nothing aside.
  const two = focus({ state: { familyId: 'A' } });
  const todos = [td('r1', 'moneyVote', 'Vote'), td('checkin', 'checkIn', 'Check in')];
  two.card(todos).onSkip();
  assert.equal(two.card(todos).step.kind, 'checkIn');
  two.state.familyId = 'B';
  assert.equal(two.card(todos).step.kind, 'moneyVote', 'not aside in family B');
  two.state.familyId = 'A';
  assert.equal(two.card(todos).step.kind, 'checkIn', 'still aside back in family A');
});

test('the person in recovery never gets the find-a-professional button (its questionnaire is about a loved one)', () => {
  assert.equal(routes('Do I need a therapist or an interventionist?', '', { role: 'recovery' }).includes('findProfessional'), false);
  assert.ok(routes('Do I need a therapist or an interventionist?').includes('findProfessional'));
});

test('Our progress offers the Alignment Check only to a family helper (not a professional member, not the person in recovery)', () => {
  assert.match(readFileSync('src/components/outcomes/FamilyOutcomes.tsx', 'utf8'), /const helper = isFamilyHelper\(me\.role\);/);
  assert.match(readFileSync('src/data/tools.ts', 'utf8'), /export const isFamilyHelper = \(role: string\) => role !== 'recovery' && role !== 'professional';/);
});

test('Today\'s focus: a recent Insights read with a safety warning (Family Insights on) shows it as the safety step, with its words', () => {
  const recent = new Date(Date.now() - 2 * 864e5).toISOString();
  const read = (createdAt: string, safety: string | null) => [{ createdAt, data: { safety, headline: 'h' } }];
  const on = focus({ state: { insightsEnabled: true, insights: read(recent, 'If he is talking about not wanting to live, call or text 988.') } });
  const c = on.card([td('r1', 'moneyVote')]);
  assert.equal(c.step.kind, 'insightSafety');
  assert.equal(c.view.sub, 'If he is talking about not wanting to live, call or text 988.');
  c.onStart();
  assert.deepEqual(on.pushed, ['/tools/insights']);
  const old = focus({ state: { insightsEnabled: true, insights: read(new Date(Date.now() - 8 * 864e5).toISOString(), 'x') } });
  assert.equal(old.card([td('r1', 'moneyVote')]).step.kind, 'moneyVote', 'older than a week');
  assert.equal(focus({ state: { insightsEnabled: false, insights: read(recent, 'x') } }).card([td('r1', 'moneyVote')]).step.kind, 'moneyVote', 'Insights off');
  assert.equal(focus({ state: { insightsEnabled: true, insights: read(recent, null) } }).card([td('r1', 'moneyVote')]).step.kind, 'moneyVote', 'no warning');
  // The Insights screen shows the warning first, before anything else.
  const ins = readFileSync('app/tools/insights.tsx', 'utf8');
  const body = ins.slice(ins.indexOf('<Screen>\n      <Stack.Screen'));
  assert.ok(body.indexOf('{d?.safety ? (') < body.indexOf('<Intro') && body.indexOf('{d?.safety ? (') < body.indexOf('<ShiftsCard />'));
});

test('Today\'s focus: a question the AI crisis check called an emergency (marked on the message) is the safety step too', () => {
  const now = new Date().toISOString();
  const m = focus({ state: { coach: [{ id: 'q', from: 'me', text: 'She said goodbye and turned her phone off', at: now, crisis: true }] }, crisis: /never matches/ });
  assert.equal(m.card([td('r1', 'moneyVote')]).step.kind, 'crisisWords');
  const old = focus({ state: { coach: [{ id: 'q', from: 'me', text: 'x', at: '2020-01-01T00:00:00Z', crisis: true }] }, crisis: /never matches/ });
  assert.equal(old.card([td('r1', 'moneyVote')]).step.kind, 'moneyVote', 'not from days ago');
  // The buttons under the answer: crisis help first when the question is marked.
  assert.match(readFileSync('src/components/today/CoachNextTools.tsx', 'utf8'), /crisis: crisis \|\| looksLikeCrisis\(question\)/);
});

test('Not now expires on a new day even if Today never unmounts', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 11, 1, 23, 59) });
  const m = focus();
  const todos = [td('checkin', 'checkIn')];
  m.card(todos).onSkip();
  assert.notEqual(m.card(todos).step.kind, 'checkIn');
  t.mock.timers.tick(120_000);
  assert.equal(m.card(todos).step.kind, 'checkIn');
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(m.card(todos).step.kind, 'checkIn');
});

test('two quick Not now taps are both remembered on reopening', async () => {
  const disk = new Map<string, string>();
  const storage = { getItem: async (k: string) => disk.get(k) ?? null, setItem: async (k: string, v: string) => { disk.set(k, v); } };
  const sa = loadModule('src/lib/stepAside.ts', { '@react-native-async-storage/async-storage': storage });
  await Promise.all(['a', 'b'].map((key) => sa.putAside('f', '2026-12-12', key)));
  assert.deepEqual(await sa.readAside('f', '2026-12-12'), ['a', 'b']);
});
