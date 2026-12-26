// The "just created here" first-step mark is kept with its family's id: after a removal and a join of another family on
// the same device, that family isn't shown the old family's first step. An older mark with no family id isn't fresh.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadModule } from './helpers/module';

const disk = new Map<string, string>();
const AsyncStorage = {
  getItem: async (k: string) => disk.get(k) ?? null,
  setItem: async (k: string, v: string) => { disk.set(k, v); },
  removeItem: async (k: string) => { disk.delete(k); },
  multiRemove: async (ks: string[]) => { ks.forEach((k) => disk.delete(k)); },
};
const pc = loadModule('src/lib/pendingConnect.ts', { '@react-native-async-storage/async-storage': { __esModule: true, default: AsyncStorage } });

test('the mark answers only for the family it was made for', async () => {
  disk.clear();
  await pc.markFreshFamily('famA', 'staying');
  assert.equal(await pc.readFreshFamily('famA'), 'staying');
  assert.equal(await pc.readFreshFamily('famB'), null, 'another family');
  assert.equal(await pc.readFreshFamily(undefined), null, 'no family');
  await pc.markFreshFamily('famA', null);
  assert.equal(await pc.readFreshFamily('famA'), '', 'made here, no focus picked');
  await pc.clearFreshFamily();
  assert.equal(await pc.readFreshFamily('famA'), null);
});

test('an older mark without a family id is not fresh', async () => {
  for (const old of ['1', 'staying', 'safety']) {
    disk.clear();
    disk.set('fb.freshFamily', old);
    assert.equal(await pc.readFreshFamily('famA'), null, old);
  }
});

test('Today\'s first-step card reads the mark for the family on screen', async () => {
  const asked: any[] = [];
  const allowances: string[] = [];
  const state = { familyId: 'famB', members: [], focus: 'talking' };
  const el = (type: any, props: any) => ({ type, props });
  const { FirstStepCard } = loadModule('src/components/FirstStepCard.tsx', {
    '@expo/vector-icons': { Ionicons: 'I' },
    'expo-router': { router: {}, useFocusEffect: (fn: () => void) => fn() },
    react: { useCallback: (f: any) => f, useState: (init: any) => [init, () => {}] },
    'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) },
    'react-native': { Text: 'Text', View: 'View' },
    'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' },
    '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }),
    '@/components/PlusUpsell': { usePlus: () => false },
    '@/lib/firstStep': { firstStep: () => ({ key: 'k', icon: 'i', href: '/' }) },
    '@/lib/freeAi': { useFreeAi: (kind: string) => { allowances.push(kind); return { left: 0 }; } },
    '@/lib/scores': { canManageFamily: () => true },
    '@/lib/pendingConnect': { clearFreshFamily: async () => {}, clearPendingConnect: async () => {}, readFreshFamily: async (id: any) => { asked.push(id); return null; }, readPendingConnect: async () => null },
    '@/store/FamilyStore': { useFamily: () => ({ state, update: () => {}, mode: 'synced', me: { id: 'm' } }) },
    '@/theme': { colors: {}, space: () => 0 },
    '@/types': { FAMILY_FOCUSES: ['staying', 'safety'] },
  });
  FirstStepCard({ helper: true });
  assert.deepEqual(asked, ['famB']);
  state.focus = 'treatment';
  FirstStepCard({ helper: true });
  assert.deepEqual(allowances, ['outreach', 'coach'], 'each first step checks its own free allowance');
});
