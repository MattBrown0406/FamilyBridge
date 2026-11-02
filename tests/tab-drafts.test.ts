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
    '@/lib/freeAi': { useFreeAi: () => ({ left: 0 }) },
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
