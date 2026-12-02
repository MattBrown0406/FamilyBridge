// A smoother first run (November 24): since the App Store launch about a dozen people made accounts and none finished
// making a family. Starting one now asks three things; Today then shows the family's invite link and asks where things
// are (saved as setup saved it); Tools puts the stage's tools first without hiding any; codes say which code they are;
// errors say what to do next.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadModule } from './helpers/module';

const el = (type: any, props: any) => ({ type, props });
const all = (n: any): any[] => (!n || typeof n !== 'object' ? [] : Array.isArray(n) ? n.flatMap(all) : [n, ...all(n.props?.children)]);
const ui = new Proxy({}, { get: (_o, k) => String(k) });
const tick = () => new Promise((r) => setTimeout(r, 0));

function hooks() {
  const slots: any[] = []; let at = 0; const effects: (() => any)[] = [];
  const react = {
    useState: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = typeof init === 'function' ? init() : init; return [slots[k], (v: any) => (slots[k] = typeof v === 'function' ? v(slots[k]) : v)]; },
    useRef: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = { current: init }; return slots[k]; },
    useEffect: (fn: () => any, deps?: any[]) => { const k = at++; const old = slots[k]; if (!old || !deps || old.deps.some((d: any, i: number) => !Object.is(d, deps[i]))) { slots[k] = { deps }; effects.push(fn); } },
    useCallback: (f: any) => f,
  };
  const run = <T,>(fn: () => T): T => { at = 0; const out = fn(); while (effects.length) effects.shift()!(); return out; };
  return { react, run };
}

/* ---------- 1. Shorter setup ---------- */

function onboarding(opts: { pendingConnect?: string | null; check?: any } = {}) {
  const h = hooks();
  const made: any[] = [];
  const saved: string[] = [];
  const checked: string[] = [];
  const { default: Onboarding } = loadModule('app/onboarding.tsx', { 'react-native-keyboard-controller': { KeyboardAwareScrollView: 'KASV' },
    '@expo/vector-icons': { Ionicons: 'I' }, '@/components/AccountSection': { AccountSection: 'AS' }, react: h.react,
    'react-native': { StyleSheet: { create: (s: any) => s }, Text: 'Text', View: 'View' },
    'react-native-safe-area-context': { SafeAreaView: 'SA' }, 'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) },
    'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' }, '@/components/ui': ui,
    '@/lib/dates': { addDays: (d: Date, n: number) => new Date(d.getTime() + n * 864e5), dayKey: (d: Date = new Date()) => d.toISOString().slice(0, 10) },
    '@/lib/pendingRequest': { takeEndedRequest: async () => null },
    '@/lib/pendingConnect': { clearPendingConnect: async () => { saved.push('cleared'); }, clearPendingInvite: async () => {}, markFreshFamily: async () => {}, readPendingConnect: async () => opts.pendingConnect ?? null, readPendingInvite: async () => null, savePendingConnect: async (c: string) => { saved.push(c); } },
    '@/lib/onboardingForm': loadModule('src/lib/onboardingForm.ts', {}),
    '@/lib/practiceCode': { practiceNameForCode: async () => null, checkPracticeCode: async (c: string) => { checked.push(c); return opts.check ?? { found: true, name: 'Freedom Interventions' }; } },
    '@/store/FamilyStore': { useFamily: () => ({ syncError: null, mode: 'noFamily', createFamily: async (...a: any[]) => { made.push(a); return { error: null, created: true, familyId: 'fam' }; }, joinFamily: async () => null, createOrg: async () => null, joinOrg: async () => null }) },
    '@/theme': { colors: {}, radius: {}, space: () => 0 },
    '@/components/ChoicePressable': { ChoicePressable: 'CP' },
  });
  const render = () => h.run(() => all(Onboarding()));
  const field = (label: string) => render().find((n) => n.type === 'Field' && n.props.label === label);
  const button = (title: string) => render().find((n) => n.type === 'Button' && n.props.title === title);
  return { render, field, button, made, saved, checked };
}

test('Start our family asks three things: family name, your name, your role', async () => {
  const m = onboarding();
  m.render().filter((n) => n.type === 'CP')[0].props.onPress();
  const fields = m.render().filter((n) => n.type === 'Field').map((n) => n.props.label);
  // 7.0: their own words about what's happening come first (optional), then the same three answers.
  assert.deepEqual(fields, ['ownWords', 'onboarding.familyName', 'onboarding.firstName']);
  assert.equal(m.render().filter((n) => n.type === 'Chips').length, 1, 'the role, and no "what\'s hardest" chips');
  assert.equal(m.render().some((n) => n.props?.children === 'onboarding.stage.question'), false, 'no stage question');
  // The practice code and the relationship are one tap away.
  m.button('onboarding.haveCode').props.onPress();
  assert.ok(m.field('onboarding.providerCode'));
  m.button('onboarding.addRelation').props.onPress();
  assert.ok(m.field('onboarding.relation'));
  assert.ok(m.render().some((n) => n.props?.children === 'onboarding.createNext'), 'says what comes next');
});

test('a helper\'s family is made as "still using" with no day count; the button needs only the three answers', async () => {
  const m = onboarding();
  m.render().filter((n) => n.type === 'CP')[0].props.onPress();
  assert.equal(m.button('onboarding.createSubmit').props.disabled, true);
  m.field('onboarding.familyName').props.onChangeText('The Lees');
  m.field('onboarding.firstName').props.onChangeText('Ana');
  assert.equal(m.button('onboarding.createSubmit').props.disabled, false);
  await m.button('onboarding.createSubmit').props.onPress();
  assert.equal(m.made.length, 1);
  const [familyName, you, start, stage] = m.made[0];
  assert.equal(familyName, 'The Lees');
  assert.equal(you.role, 'parent');
  assert.equal(start, undefined, 'no start day');
  // 7.0: "Someone I love is drinking or using" (the first answer) says where things are and what's hardest.
  assert.deepEqual(stage, { stage: 'active', focus: 'treatment' }, 'without a stage the store would start the count today');
  assert.deepEqual(m.saved, ['cleared'], 'no code typed: nothing kept');
});

test('the person in recovery still gives only their start day, and no stage is sent', async () => {
  const m = onboarding();
  m.render().filter((n) => n.type === 'CP')[0].props.onPress();
  m.render().filter((n) => n.type === 'Chips')[0].props.onChange('recovery');
  m.field('onboarding.familyName').props.onChangeText('The Lees');
  m.field('onboarding.firstName').props.onChangeText('Sam');
  assert.ok(m.field('onboarding.days'), 'their days field stays');
  assert.equal(m.button('onboarding.haveCode'), undefined, 'the connect step is a helper\'s');
  m.field('onboarding.days').props.onChangeText('10');
  await m.button('onboarding.createSubmit').props.onPress();
  const [, , start, stage] = m.made[0];
  assert.equal(start, new Date(Date.now() - 10 * 864e5).toISOString().slice(0, 10));
  assert.equal(stage, undefined);
});

test('a practice code from a connect link shows open and filled in, and is kept for after setup', async () => {
  const m = onboarding({ pendingConnect: 'FREE1234' });
  m.render();
  await tick();
  m.render();
  await tick();
  assert.equal(m.field('onboarding.providerCode')?.props.value, 'FREE1234', 'open, on Start our family');
  assert.equal(m.button('onboarding.haveCode'), undefined);
  m.field('onboarding.familyName').props.onChangeText('The Lees');
  m.field('onboarding.firstName').props.onChangeText('Ana');
  await m.button('onboarding.createSubmit').props.onPress();
  assert.deepEqual(m.saved, ['FREE1234']);
});

/* ---------- 1 (audit round 1). The practice code is checked before the family is made ---------- */

async function startWithCode(check: any, code = 'AB12CD34') {
  const m = onboarding({ check });
  m.render().filter((n) => n.type === 'CP')[0].props.onPress();
  m.field('onboarding.familyName').props.onChangeText('The Lees');
  m.field('onboarding.firstName').props.onChangeText('Ana');
  m.button('onboarding.haveCode').props.onPress();
  m.field('onboarding.providerCode').props.onChangeText(code.toLowerCase());
  await m.button('onboarding.createSubmit').props.onPress();
  return m;
}
const says = (nodes: any[], s: string) => nodes.some((n) => n.props?.children === s);

test('a code no practice has (a relative\'s family invite code, a typo): no family is made, and it says why', async () => {
  const m = await startWithCode({ found: false });
  assert.deepEqual(m.checked, ['AB12CD34']);
  assert.equal(m.made.length, 0, 'no second family');
  assert.deepEqual(m.saved, [], 'nothing kept for the connect step');
  assert.ok(says(m.render(), 'onboarding.codeNotPractice'));
  assert.equal(m.button('onboarding.createSubmit').props.disabled, false, 'they can fix it and try again');
  // Editing the code clears the message.
  m.field('onboarding.providerCode').props.onChangeText('AB12CD35');
  assert.equal(says(m.render(), 'onboarding.codeNotPractice'), false);
});

test('one tap moves that code to Join my family, in the family invite code field', async () => {
  const m = await startWithCode({ found: false });
  m.button('onboarding.codeToJoin').props.onPress();
  const nodes = m.render();
  assert.equal(m.field('onboarding.inviteCode')?.props.value, 'AB12CD34');
  assert.equal(m.field('onboarding.familyName'), undefined, 'now on Join my family');
  assert.ok(says(nodes, 'onboarding.codeMovedToJoin'));
  assert.equal(m.made.length, 0);
  // Back on Start our family the code is gone from the practice box and the note goes.
  m.render().filter((n) => n.type === 'CP')[0].props.onPress();
  assert.equal(m.field('onboarding.providerCode'), undefined);
  assert.equal(says(m.render(), 'onboarding.codeMovedToJoin'), false);
});

test('a practice\'s code: it says whose, the family is made and the code kept for connecting', async () => {
  const m = await startWithCode({ found: true, name: 'Freedom Interventions' });
  assert.equal(m.made.length, 1);
  assert.deepEqual(m.saved, ['AB12CD34']);
  assert.ok(says(m.render(), 'onboarding.codeConnectsTo'));
});

test('the lookup can\'t be made (offline): the family is still made and the code kept, as before', async () => {
  const m = await startWithCode('failed');
  assert.equal(m.made.length, 1);
  assert.deepEqual(m.saved, ['AB12CD34']);
  assert.equal(says(m.render(), 'onboarding.codeNotPractice'), false);
});

test('no code typed: nothing is looked up', async () => {
  const m = onboarding();
  m.render().filter((n) => n.type === 'CP')[0].props.onPress();
  m.field('onboarding.familyName').props.onChangeText('The Lees');
  m.field('onboarding.firstName').props.onChangeText('Ana');
  await m.button('onboarding.createSubmit').props.onPress();
  assert.deepEqual(m.checked, []);
  assert.equal(m.made.length, 1);
});

test('checkPracticeCode tells "no practice has it" apart from "couldn\'t ask"', async () => {
  const lib = (rpc: any, sb = true) => loadModule('src/lib/practiceCode.ts', { '@/lib/supabase': { supabase: sb ? { rpc } : null } });
  assert.deepEqual(await lib(async () => ({ data: [{ name: ' Harbor ' }], error: null })).checkPracticeCode(' ab12-cd34 '), { found: true, name: 'Harbor' });
  assert.deepEqual(await lib(async () => ({ data: [], error: null })).checkPracticeCode('AB12CD34'), { found: false });
  assert.equal(await lib(async () => ({ data: null, error: { message: 'Network request failed' } })).checkPracticeCode('AB12CD34'), 'failed');
  assert.equal(await lib(async () => { throw new Error('offline'); }).checkPracticeCode('AB12CD34'), 'failed');
  assert.equal(await lib(null, false).checkPracticeCode('AB12CD34'), 'failed', 'no backend');
  // The older helper still answers a name or null.
  assert.equal(await lib(async () => ({ data: [{ name: 'Harbor' }], error: null })).practiceNameForCode('AB12CD34'), 'Harbor');
  assert.equal(await lib(async () => ({ data: [], error: null })).practiceNameForCode('AB12CD34'), null);
  for (const lang of ['en', 'es']) {
    const o = JSON.parse(readFileSync(`src/locales/${lang}/auth.json`, 'utf8')).onboarding;
    for (const k of ['codeConnectsTo', 'codeNotPractice', 'codeToJoin', 'codeMovedToJoin']) assert.ok(o[k], `${lang} ${k}`);
    assert.match(o.codeConnectsTo, /\{\{practice\}\}/);
  }
});

/* ---------- 1 (cont.). Where things are, asked on Today ---------- */

const dates = { addDays: (d: Date, n: number) => new Date(d.getTime() + n * 864e5), dayKey: (d: Date = new Date()) => d.toISOString().slice(0, 10), daysBetween: () => 0, parseDay: (s: string) => new Date(s) };
const recoveryDays = loadModule('src/lib/recoveryDays.ts', { '@/lib/dates': dates });

function details(over: { state?: any; mode?: string; fresh?: string | null; done?: boolean; refuse?: string | null } = {}) {
  const h = hooks();
  let state: any = { familyId: 'fam', stage: 'active', members: [], ...over.state };
  const marks: any[] = [];
  const mod = loadModule('src/components/StartDetailsCard.tsx', {
    '@expo/vector-icons': { Ionicons: 'I' }, 'expo-router': { useFocusEffect: (fn: () => void) => fn() }, react: h.react,
    'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) }, 'react-native': { Text: 'Text', View: 'View' },
    'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' }, '@/components/ui': ui, '@/components/ChoicePressable': { ChoicePressable: 'CP' },
    '@/lib/dates': dates, '@/lib/errors': { friendlyError: (m: string) => `friendly:${m}` },
    '@/lib/onboardingForm': loadModule('src/lib/onboardingForm.ts', {}),
    '@/lib/pendingConnect': {
      markFreshFamily: async (id: string, f: any) => { marks.push(['fresh', id, f]); }, markStartDetailsDone: async (id: string) => { marks.push(['done', id]); },
      readFreshFamily: async () => (over.fresh === undefined ? '' : over.fresh), startDetailsDone: async () => !!over.done,
    },
    '@/lib/recoveryDays': recoveryDays,
    '@/store/FamilyStore': { useFamily: () => ({ state, mode: over.mode ?? 'synced', save: async (fn: any) => { if (over.refuse) return over.refuse; state = fn(state); return null; } }) },
    '@/theme': { colors: {}, radius: {}, space: () => 0 },
    '@/types': { FAMILY_STAGES: ['active', 'treatment', 'recovery'], FAMILY_FOCUSES: ['safety', 'treatment', 'talking', 'money', 'boundaries', 'relapse', 'myself'] },
  });
  return { mod, h, marks, state: () => state };
}

test('Today asks where things are only of the helper who just started this family here, until answered', async () => {
  const pending = async (over: Parameters<typeof details>[0], helper = true) => {
    const d = details(over);
    d.h.run(() => d.mod.useStartDetails(helper));
    await tick();
    return d.h.run(() => d.mod.useStartDetails(helper)).pending;
  };
  assert.equal(await pending({}), true, 'just made here');
  assert.equal(await pending({ fresh: null }), false, 'not made on this phone');
  assert.equal(await pending({ done: true }), false, 'answered or put off');
  assert.equal(await pending({}, false), false, 'not a family helper');
  assert.equal(await pending({ mode: 'demo' }), false);
  assert.equal(await pending({ state: { stage: 'treatment' } }), false, 'set in Family Members meanwhile');
  assert.equal(await pending({ state: { focus: 'money' } }), false);
});

test('the card saves stage, days and focus as setup did, keeps the focus on the phone, and finishes', async () => {
  const d = details();
  let done = 0;
  const render = () => d.h.run(() => all(d.mod.StartDetailsCard({ onDone: () => { done++; } })));
  const save = () => render().find((n) => n.type === 'Button' && n.props.title === 'startDetails.save');
  assert.equal(save().props.disabled, true, 'a stage first');
  render().filter((n) => n.type === 'CP')[1].props.onPress(); // In treatment
  render().find((n) => n.type === 'Field').props.onChangeText('12');
  render().find((n) => n.type === 'Chips').props.onChange('money');
  await save().props.onPress();
  const s = d.state();
  const day = new Date(Date.now() - 12 * 864e5).toISOString().slice(0, 10);
  assert.equal(s.stage, 'treatment');
  assert.equal(s.recoveryStartSaved, day);
  assert.equal(s.recoveryStartDay, day);
  assert.equal(s.focus, 'money');
  assert.deepEqual(d.marks, [['fresh', 'fam', 'money']]);
  assert.equal(done, 1);
});

test('the card: an impossible day count and a refused save say so and stay; "Not now" just finishes', async () => {
  const d = details({ refuse: 'only parents or partners' });
  let done = 0;
  const render = () => d.h.run(() => all(d.mod.StartDetailsCard({ onDone: () => { done++; } })));
  const texts = () => render().map((n) => n.props?.children).filter((c) => typeof c === 'string');
  render().filter((n) => n.type === 'CP')[2].props.onPress(); // Early recovery
  render().find((n) => n.type === 'Field').props.onChangeText('1e12');
  await render().find((n) => n.props?.title === 'startDetails.save').props.onPress();
  assert.ok(texts().includes('onboarding.daysInvalid'));
  render().find((n) => n.type === 'Field').props.onChangeText('');
  await render().find((n) => n.props?.title === 'startDetails.save').props.onPress();
  assert.ok(texts().includes('friendly:only parents or partners'));
  assert.equal(done, 0);
  render().find((n) => n.props?.title === 'startDetails.later').props.onPress();
  assert.equal(done, 1);
});

test('withStartDetails: still using saves no day; moving on with no days starts the count today', () => {
  const { withStartDetails } = details().mod;
  const base: any = { stage: 'active', recoveryStartDay: '2026-01-01', recoveryStartSaved: null };
  const today = new Date().toISOString().slice(0, 10);
  assert.deepEqual(withStartDetails(base, 'active', '2026-01-05', null), base, 'still using: unchanged');
  const moved = withStartDetails(base, 'recovery', undefined, null);
  assert.equal(moved.stage, 'recovery');
  assert.equal(moved.recoveryStartSaved, today);
  assert.equal(moved.recoveryStartDay, today);
  assert.equal(moved.focus, undefined, 'no focus picked: none saved');
});

test('the family\'s own first step waits while Today asks where things are; a practice code does not', () => {
  const card = (code: string | null, hold: boolean) => {
    const { FirstStepCard } = loadModule('src/components/FirstStepCard.tsx', {
      '@expo/vector-icons': { Ionicons: 'I' }, 'expo-router': { router: {}, useFocusEffect: () => {} },
      // FirstStepCard's two states, in order: the saved practice code, and this family's "just made here" mark ('' = no focus).
      react: { useCallback: (f: any) => f, useState: (() => { let n = 0; return () => [n++ % 2 === 0 ? code : '', () => {}]; })() },
      'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) }, 'react-native': { Text: 'Text', View: 'View' },
      'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' }, '@/components/ui': ui, '@/components/PlusUpsell': { usePlus: () => true },
      '@/lib/firstStep': { firstStep: (_s: any, _f: any, c: any) => ({ key: c ? 'connect' : 'askStart', icon: 'i', href: '/' }) },
      '@/lib/freeAi': { useFreeAi: () => ({ left: 1 }) }, '@/lib/scores': { canManageFamily: () => true },
      '@/lib/pendingConnect': { clearFreshFamily: async () => {}, clearPendingConnect: async () => {}, readFreshFamily: async () => '', readPendingConnect: async () => code },
      '@/store/FamilyStore': { useFamily: () => ({ state: { familyId: 'f', members: [], stage: 'active' }, update: () => {}, mode: 'synced', me: { id: 'm' } }) },
      '@/theme': { colors: {}, space: () => 0 }, '@/types': { FAMILY_FOCUSES: [] },
    });
    return FirstStepCard({ helper: true, hold });
  };
  assert.notEqual(card(null, false), null, 'just made here: the first step shows');
  assert.equal(card(null, true), null, 'it waits while Today asks where things are');
  assert.notEqual(card('FREE1234', true), null, 'connecting comes first either way');
});

/* ---------- 2. Invite step right after ---------- */

function invite(over: { members?: any[]; pending?: any[]; mode?: string; dismissed?: boolean; role?: string; result?: string } = {}) {
  const h = hooks();
  const shared: string[] = []; const put: string[] = [];
  const me = { id: 'me', role: over.role ?? 'parent', userId: 'u1' };
  const state = { familyId: 'fam', inviteCode: 'ABCD1234', members: over.members ?? [me], pendingMembers: over.pending ?? [] };
  const { InviteNextCard } = loadModule('src/components/InviteNextCard.tsx', {
    react: h.react, 'react-i18next': { useTranslation: () => ({ t: (k: string, o?: any) => (o?.link ? `${k}|${o.code}|${o.link}` : k) }) },
    'react-native': { Text: 'Text' }, 'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' }, '@/components/ui': ui,
    '@/lib/links': { inviteLink: (c: string) => `https://familybridgeapp.com/join/${c}` },
    '@/lib/pendingConnect': { inviteCardDismissed: async () => !!over.dismissed, dismissInviteCard: async (id: string) => { put.push(id); } },
    '@/lib/shareText': { shareText: async (m: string) => { shared.push(m); return over.result ?? 'shared'; } },
    '@/store/FamilyStore': { useFamily: () => ({ state, me, mode: over.mode ?? 'synced' }) },
    '@/theme': { colors: {}, space: () => 0 },
  });
  const render = async () => { h.run(() => InviteNextCard()); await tick(); return all(h.run(() => InviteNextCard())); };
  return { render, shared, put, h, InviteNextCard };
}

test('right after the family is made, Today shows the family invite link and code first, with a share button', async () => {
  const m = invite();
  const nodes = await m.render();
  const texts = nodes.map((n) => n.props?.children).filter((c) => typeof c === 'string');
  assert.ok(texts.includes('next.label') && texts.includes('inviteCode') && texts.includes('ABCD1234'));
  assert.ok(texts.includes('https://familybridgeapp.com/join/ABCD1234'));
  await nodes.find((n) => n.props?.title === 'shareInvite').props.onPress();
  await tick();
  assert.deepEqual(m.shared, ['shareMessageLink|ABCD1234|https://familybridgeapp.com/join/ABCD1234']);
  nodes.find((n) => n.props?.title === 'next.later').props.onPress();
  assert.deepEqual(m.put, ['fam']);
  assert.deepEqual(all(m.h.run(() => m.InviteNextCard())), [], 'put away');
});

test('the invite card: gone once someone else joined or asked, after "Not now", in the demo, and for professionals', async () => {
  const other = { id: 'o', role: 'sibling', userId: 'u2' };
  const me = { id: 'me', role: 'parent', userId: 'u1' };
  assert.deepEqual(await invite({ members: [me, other] }).render(), []);
  assert.deepEqual(await invite({ pending: [other] }).render(), []);
  assert.deepEqual(await invite({ dismissed: true }).render(), []);
  assert.deepEqual(await invite({ mode: 'demo' }).render(), []);
  assert.deepEqual(await invite({ role: 'professional' }).render(), []);
  // Someone without an account (added without a phone) or who left doesn't count as joined.
  assert.notDeepEqual(await invite({ members: [me, { id: 'k', role: 'child' }, { ...other, left: true }] }).render(), []);
  // The person in recovery who started the family gets it too.
  assert.notDeepEqual(await invite({ role: 'recovery' }).render(), []);
});

test('the web without a share sheet: the copy is confirmed or its failure said on the card', async () => {
  for (const [result, shown] of [['copied', 'copiedTitle'], ['failed', 'copyFailed']] as const) {
    const m = invite({ result });
    await (await m.render()).find((n) => n.props?.title === 'shareInvite').props.onPress();
    await tick();
    const after = all(m.h.run(() => m.InviteNextCard()));
    assert.ok(after.some((n) => n.props?.children === shown || (Array.isArray(n.props?.children) && n.props.children.includes(shown))), result);
  }
});

/* ---------- 4. Tools by stage ---------- */

test('Tools puts the stage\'s tools first and never drops one', async () => {
  const { orderForStage, toolsFor, TOOLS, STAGE_FIRST, STAGE_FIRST_COUNT } = await import('../src/data/tools');
  const keys = (l: { key: string }[]) => l.map((x) => x.key);
  for (const role of ['parent', 'recovery']) {
    for (const stage of ['active', 'treatment', 'recovery'] as const) {
      for (const showAll of [false, true]) {
        const { shown } = toolsFor(role, stage, showAll);
        const { first, rest } = orderForStage(shown, stage);
        assert.deepEqual([...keys(first), ...keys(rest)].sort(), keys(shown).sort(), `${role} ${stage}: same tools, reordered`);
        assert.ok(first.length <= STAGE_FIRST_COUNT);
        // In the stage's order, and only its tools.
        const order = STAGE_FIRST[stage].filter((k) => keys(shown).includes(k));
        assert.deepEqual(keys(first), order.slice(0, STAGE_FIRST_COUNT));
      }
    }
  }
  assert.deepEqual(keys(orderForStage(toolsFor('parent', 'active').shown, 'active').first), ['ask', 'rightNow', 'alignment', 'rehearse']);
  assert.deepEqual(keys(orderForStage(toolsFor('parent', 'treatment').shown, 'treatment').first), ['program', 'meeting', 'aftercare', 'professionals']);
  assert.deepEqual(keys(orderForStage(toolsFor('parent', 'recovery').shown, 'recovery').first), ['trust', 'relapse', 'checkin', 'radar']);
  // The person in recovery never gets a family helper's tool moved up.
  assert.ok(!keys(orderForStage(toolsFor('recovery', 'active').shown, 'active').first).includes('rightNow'));
  // No stage: the usual order, nothing at the top.
  assert.deepEqual(orderForStage(TOOLS, undefined), { first: [], rest: TOOLS });
  // Within a group the rest keep their usual order after the stage's tools.
  const rest = keys(orderForStage(toolsFor('parent', 'recovery', true).shown, 'recovery').rest);
  assert.ok(rest.indexOf('meetings') < rest.indexOf('finances'), 'a stage tool first in its group');
  assert.ok(rest.indexOf('finances') < rest.indexOf('finder'), 'others as listed');
  // Every key the stages name is a real tool.
  for (const list of Object.values(STAGE_FIRST)) for (const k of list) assert.ok(TOOLS.some((x) => x.key === k), k);
});

test('round 3: "Start with these" only for a stage the family chose, and only for family helpers', async () => {
  const { chosenStage, toolsView, toolsFor, TOOLS } = await import('../src/data/tools');
  const keys = (l: { key: string }[]) => l.map((x) => x.key);
  // The starting "still using" isn't a choice (families from before stage-first setup, "Not now" on Today).
  assert.equal(chosenStage({ stage: 'active' }), undefined);
  assert.equal(chosenStage({ stage: 'active', focus: null }), undefined);
  assert.equal(chosenStage({ stage: 'active', focus: 'money' }), 'active');
  assert.equal(chosenStage({ stage: 'treatment' }), 'treatment');
  // No chosen stage: no section, the usual order.
  const none = toolsView('parent', undefined);
  assert.deepEqual(none.first, []);
  assert.deepEqual(keys(none.rest), keys(TOOLS));
  assert.equal(none.filters, false);
  // A helper with a chosen stage gets the section.
  assert.deepEqual(keys(toolsView('spouse', 'recovery').first), ['trust', 'relapse', 'checkin', 'radar']);
  // The person in recovery and a professional: no section (it says "change it in Family Members", which they can't),
  // their usual order, no stage filter, and no family-helper tools.
  for (const role of ['recovery', 'professional']) {
    for (const stage of [undefined, 'active', 'treatment', 'recovery'] as const) {
      const v = toolsView(role, stage);
      assert.deepEqual(v.first, [], `${role} ${stage}`);
      assert.equal(v.filters, false, `${role} ${stage}`);
      assert.deepEqual(keys(v.rest), keys(TOOLS.filter((x) => !x.helpersOnly)), `${role} ${stage}`);
    }
  }
  for (const k of ['ask', 'rightNow', 'alignment', 'program', 'rehearse', 'outreach']) {
    assert.ok(!keys(toolsFor('professional', 'active', true).shown).includes(k), k);
  }
  // Every tool a view leaves out of the list is one "Show all tools" brings back.
  const v = toolsView('parent', 'active');
  assert.equal(v.first.length + v.rest.length + v.hidden, TOOLS.length);
  // 7.0: the Tools tab became the hubs (Plan, Talk, Life); each orders by the chosen stage, not state.stage.
  for (const file of ['app/(tabs)/plan.tsx', 'app/(tabs)/talk.tsx', 'app/(tabs)/life.tsx']) {
    const tab = readFileSync(file, 'utf8');
    assert.match(tab, /chosenStage\(state\)/, `${file} orders by the chosen stage, not state.stage`);
    assert.doesNotMatch(tab, /(planSections|talkFlow|lifeView)\(me\.role, state\.stage/);
  }
});

test('round 3: practice share messages tell a relative whose family already started to join it instead', () => {
  for (const lang of ['en', 'es']) {
    const pro = read(lang, 'pro');
    const join = lang === 'en' ? /ask them for your family invite code and choose Join my family instead/ : /pídele el código de invitación familiar y elige Unirme a mi familia/;
    for (const k of ['connectShare', 'connectSharePaid', 'connectFamilies.message', 'connectFamilies.messagePaid']) {
      assert.match(at(pro, k), join, `${lang} ${k}`);
      assert.ok(at(pro, k).includes('{{code}}'), `${lang} ${k}`);
    }
    // Short enough for a text message.
    assert.ok(at(pro, 'connectShare').length < 400, lang);
  }
});

/* ---------- 3 + 5. Code labels and errors that say what to do ---------- */

const read = (lang: string, ns: string) => JSON.parse(readFileSync(`src/locales/${lang}/${ns}.json`, 'utf8'));
const at = (o: any, path: string) => path.split('.').reduce((x, k) => x?.[k], o);

test('every code is named for what it is, in English and Spanish', () => {
  for (const lang of ['en', 'es']) {
    const auth = read(lang, 'auth'); const pro = read(lang, 'pro'); const care = read(lang, 'careTeam'); const fam = read(lang, 'family');
    const invite = lang === 'en' ? /family invite code/i : /código de invitación familiar/i;
    const practice = lang === 'en' ? /practice code/i : /código de la consulta/i;
    const staff = lang === 'en' ? /team only/i : /solo para tu equipo/i;
    assert.match(at(auth, 'onboarding.inviteCode'), invite, lang);
    assert.match(at(fam, 'inviteCode'), invite, lang);
    assert.match(at(fam, 'shareMessageLink'), invite, lang);
    assert.match(at(auth, 'onboarding.providerCode'), practice, lang);
    assert.match(at(care, 'connect.placeholder'), practice, lang);
    assert.match(at(pro, 'connectCodeLabel'), practice, lang);
    assert.match(at(pro, 'staffCodeLabel'), staff, lang);
    // Professionals are told the code is for a family starting out, under the setup screen's practice-code choice (7.0:
    // they pick what's happening, then "Have a code from a professional?").
    const choice = at(auth, 'onboarding.haveCode');
    for (const k of ['connectCodeBody', 'connectCodeBodyPaid', 'connectShare', 'connectSharePaid', 'connectFamilies.message', 'connectFamilies.messagePaid']) {
      assert.ok(at(pro, k).includes(choice), `${lang} ${k}`);
    }
  }
});

test('the errors on the way in say what to do next, and the catch-all points to support', () => {
  for (const lang of ['en', 'es']) {
    const auth = read(lang, 'auth');
    assert.match(auth.errors.generic, /familybridgeapp\.com\/support/, lang);
    for (const k of ['exists', 'badEmail', 'loadFailed', 'alreadyInFamily', 'alreadyOnTeam', 'noAccounts', 'signInFirst']) {
      assert.notEqual(read('en', 'auth').errors[k], read('es', 'auth').errors[k], k);
    }
  }
  const en = read('en', 'auth').errors;
  assert.match(en.exists, /Sign in/);
  assert.match(en.loadFailed, /try again/);
  assert.match(read('en', 'careTeam').connect.notFound, /Check the letters/);
  assert.match(read('en', 'pro').onboarding.invalidStaffCode, /Check it with your practice owner/);
  assert.match(read('en', 'common').errors.parentsOnly, /Ask one of them/);
});

test('every new string is in both languages', () => {
  const keysOf = (o: any, p = ''): string[] => Object.entries(o).flatMap(([k, v]) => (v && typeof v === 'object' ? keysOf(v, `${p}${k}.`) : [`${p}${k}`]));
  const paths: [string, string][] = [
    ['auth', 'onboarding.haveCode'], ['auth', 'onboarding.addRelation'], ['auth', 'onboarding.createNext'], ['auth', 'onboarding.createNextRecovery'],
    ['auth', 'startDetails'], ['family', 'next'], ['tools', 'first'],
  ];
  for (const [ns, p] of paths) {
    const en = at(read('en', ns), p); const es = at(read('es', ns), p);
    assert.ok(en && es, `${ns}:${p}`);
    if (typeof en === 'object') assert.deepEqual(keysOf(es).sort(), keysOf(en).sort(), `${ns}:${p}`);
  }
  // Spanish addresses the reader as tú.
  assert.doesNotMatch(JSON.stringify(at(read('es', 'auth'), 'startDetails')) + JSON.stringify(at(read('es', 'family'), 'next')), /\busted\b/i);
});
