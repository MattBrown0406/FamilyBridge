import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadModule } from './helpers/module';

// A one-component React double: state survives between calls of the hook, as it does between renders.
function hookHarness() {
  const cells: any[] = [];
  let at = 0;
  const useState = (init: any) => {
    const i = at++;
    if (!(i in cells)) cells[i] = init;
    return [cells[i], (next: any) => { cells[i] = typeof next === 'function' ? next(cells[i]) : next; }];
  };
  return { react: { useState }, render: <T,>(hook: () => T) => { at = 0; return hook(); } };
}

test('a draft stays through a tab switch, per key, and says when something is typed', () => {
  const h = hookHarness();
  const { useTabDrafts } = loadModule('src/lib/tabDrafts.ts', { react: h.react });
  const render = () => h.render<any>(useTabDrafts);
  assert.equal(render().dirty, false);
  render().draft('messages:a')[1]('Dear team');
  render().draft('note:a')[1]('   ');
  const r = render();
  assert.equal(r.draft('messages:a')[0], 'Dear team', 'still there when its tab comes back');
  assert.equal(r.draft('tasks:a')[0], '', 'another tab starts empty');
  assert.equal(r.dirty, true);
  r.draft('messages:a')[1]((now: string) => `${now}!`);
  assert.equal(render().draft('messages:a')[0], 'Dear team!', 'takes an updater, as a refused send puts text back');
  render().draft('messages:a')[1]('');
  assert.equal(render().dirty, false, 'spaces alone are nothing to lose');
});

function firstStepCard(key: string, canManage: boolean) {
  const el = (type: any, props: any) => ({ type, props });
  const { FirstStepCard } = loadModule('src/components/FirstStepCard.tsx', {
    '@expo/vector-icons': { Ionicons: 'I' },
    'expo-router': { router: {}, useFocusEffect: () => {} },
    react: { useCallback: (f: any) => f, useState: (init: any) => [init, () => {}] },
    'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) },
    'react-native': { Text: 'Text', View: 'View' },
    'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' },
    '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }),
    '@/components/PlusUpsell': { usePlus: () => true },
    '@/lib/firstStep': { firstStep: () => ({ key, icon: 'i', href: '/' }) },
    '@/lib/freeAi': { useFreeAi: () => ({ checkUsedUp: async () => false, left: 0 }) },
    '@/lib/scores': { canManageFamily: () => canManage },
    '@/lib/pendingConnect': { clearFreshFamily: async () => {}, clearPendingConnect: async () => {}, readFreshFamily: async () => null, readPendingConnect: async () => null },
    '@/store/FamilyStore': { useFamily: () => ({ state: { familyId: 'f', members: [], focus: 'money', stage: 'active' }, update: () => {}, mode: 'synced', me: { id: 'm' } }) },
    '@/theme': { colors: {}, space: () => 0 },
    '@/types': { FAMILY_FOCUSES: ['money'] },
  });
  return FirstStepCard({ helper: true });
}

test('the money rules step is only for someone who can set them', () => {
  assert.notEqual(firstStepCard('money', true), null, 'a parent or partner');
  assert.equal(firstStepCard('money', false), null, 'a sibling sees nothing, and so can\'t clear it for the parent');
  assert.notEqual(firstStepCard('boundaries', false), null, 'other steps are anyone\'s');
});

test('guidance typed on the Plan tab comes back after another tab, and a saved one leaves nothing kept', async () => {
  let keptText = '';
  const kept: any = () => [keptText, (v: string) => { keptText = v; }];
  const open = () => {
    // A fresh mount each time, as the Plan tab is when it's picked again.
    const h = hookHarness();
    const el = (type: any, props: any) => ({ type, props });
    const { GuidanceCard } = loadModule('src/components/pro/GuidanceCard.tsx', {
      '@expo/vector-icons': { Ionicons: 'I' }, react: { ...h.react, useEffect: () => {}, useRef: (current: any) => ({ current }) }, 'react/jsx-runtime': { jsx: el, jsxs: el },
      'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) }, 'react-native': { TextInput: 'TextInput' },
      '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }), '@/lib/guidanceDraft': { GUIDANCE_MAX: 2000 }, '@/theme': { colors: {}, radius: {}, space: () => 0 },
    });
    let outcome = 'saved';
    const render = () => h.render<any>(() => GuidanceCard({ guidance: 'saved words', kept: kept(), save: async () => outcome }));
    const all = (n: any): any[] => (!n || typeof n !== 'object' ? [] : Array.isArray(n) ? n.flatMap(all) : [n, ...all(n.props?.children)]);
    const box = () => all(render()).find((n) => n.type === 'TextInput').props;
    const save = () => all(render()).find((n) => n.props?.title === 'common:actions.save' || n.props?.title === 'saved').props.onPress();
    return { box, save, refuse: () => { outcome = 'refused'; } };
  };
  const first = open();
  assert.equal(first.box().value, 'saved words');
  first.box().onChangeText('new words');
  assert.equal(keptText, 'new words', 'counts as unsaved');
  const back = open();
  assert.equal(back.box().value, 'new words', 'back from another tab');
  back.refuse();
  await back.save();
  assert.equal(keptText, 'new words', 'a refused save stays unsaved');
  const again = open();
  await again.save();
  assert.equal(keptText, '', 'saved: nothing left to lose');
  again.box().onChangeText('saved words');
  assert.equal(keptText, '', 'typing back the saved words is no change');
});

test('a teammate\'s guidance arriving mid-typing is shown, and can be taken instead', () => {
  const cells: any[] = [];
  let at = 0;
  const useState = (init: any) => { const i = at++; if (!(i in cells)) cells[i] = init; return [cells[i], (n: any) => { cells[i] = typeof n === 'function' ? n(cells[i]) : n; }]; };
  const refs: any[] = [];
  const useRef = (current: any) => { const i = at++; return (refs[i] ??= { current }); };
  let lastDep: any;
  const useEffect = (fn: () => void, deps: any[]) => { if (deps[0] !== lastDep) { lastDep = deps[0]; fn(); } };
  const el = (type: any, props: any) => ({ type, props });
  const { GuidanceCard } = loadModule('src/components/pro/GuidanceCard.tsx', {
    '@expo/vector-icons': { Ionicons: 'I' }, react: { useState, useRef, useEffect }, 'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' },
    'react-i18next': { useTranslation: () => ({ t: (k: string, o?: any) => (o?.text ? `${k}:${o.text}` : k) }) }, 'react-native': { TextInput: 'TextInput' },
    '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }), '@/lib/guidanceDraft': { GUIDANCE_MAX: 2000 }, '@/theme': { colors: {}, radius: {}, space: () => 0 },
  });
  const all = (n: any): any[] => (!n || typeof n !== 'object' ? [] : Array.isArray(n) ? n.flatMap(all) : [n, ...all(n.props?.children)]);
  const render = (guidance: string) => { at = 0; return all(GuidanceCard({ guidance, save: async () => 'saved' })); };
  const box = (g: string) => render(g).find((n) => n.type === 'TextInput').props;
  const notice = (g: string) => render(g).some((n) => typeof n.props?.children === 'string' && n.props.children.startsWith('guidanceChanged'));

  box('old').onChangeText('mine');
  render('teammate');
  assert.equal(box('teammate').value, 'mine', 'what\'s typed stays');
  assert.ok(notice('teammate'), 'and they\'re told saving replaces theirs');
  render('teammate').find((n) => n.props?.title === 'guidanceUseTheirs').props.onPress();
  assert.equal(box('teammate').value, 'teammate');
  assert.equal(notice('teammate'), false);

  // Not typing: it just follows, with nothing to say.
  render('later');
  assert.equal(box('later').value, 'later');
  assert.equal(notice('later'), false);
});
