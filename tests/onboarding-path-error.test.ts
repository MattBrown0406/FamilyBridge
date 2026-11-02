// Onboarding: an error from one path (a wrong invite code) isn't left showing after picking another path.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadModule } from './helpers/module';

test('onboarding: switching path clears the last path\'s error', async () => {
  const slots: any[] = []; let at = 0;
  const react = {
    useState: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = typeof init === 'function' ? init() : init; return [slots[k], (v: any) => (slots[k] = typeof v === 'function' ? v(slots[k]) : v)]; },
    useEffect: () => { at++; },
    useRef: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = { current: init }; return slots[k]; },
  };
  const el = (type: any, props: any) => ({ type, props });
  const { default: Onboarding } = loadModule('app/onboarding.tsx', { 'react-native-keyboard-controller': { KeyboardAwareScrollView: 'KASV' },
    '@expo/vector-icons': { Ionicons: 'I' }, '@/components/AccountSection': { AccountSection: 'AS' }, react,
    'react-native': { ScrollView: 'SV', StyleSheet: { create: (s: any) => s }, Text: 'Text', View: 'View' },
    'react-native-safe-area-context': { SafeAreaView: 'SA' }, 'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) },
    'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' }, '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }),
    '@/lib/dates': { addDays: (d: Date) => d, dayKey: () => '2026-11-01' },
    '@/lib/links': { cleanCode: (c: string) => c.trim().toUpperCase().replace(/[^A-Z0-9]/g, '') },
    '@/lib/pendingConnect': { clearPendingConnect: async () => {}, clearPendingInvite: async () => {}, markFreshFamily: async () => {}, readPendingConnect: async () => null, readPendingInvite: async () => null, savePendingConnect: async () => {}, tagPendingConnect: async () => {} },
    '@/lib/onboardingForm': { asksStage: () => false, createReady: () => true, MAX_DAYS: 36500, parseDays: () => undefined, stageFor: () => null },
    '@/store/FamilyStore': { useFamily: () => ({ syncError: null, joinFamily: async () => 'That invite code didn’t work', createFamily: async () => null, createOrg: async () => null, joinOrg: async () => null }) },
    '@/theme': { colors: {}, radius: {}, space: () => 0 }, '@/types': { FAMILY_FOCUSES: [], FAMILY_STAGES: [] },
    '@/components/ChoicePressable': { ChoicePressable: 'CP' },
  });
  const all = (n: any): any[] => (!n || typeof n !== 'object' ? [] : Array.isArray(n) ? n.flatMap(all) : [n, ...all(n.props?.children)]);
  const render = () => { at = 0; return all(Onboarding()); };
  const radio = () => render().filter((n) => n.type === 'CP');
  const shows = (s: string) => render().some((n) => n.props?.children === s);
  radio()[1].props.onPress(); // Join my family
  render().find((n) => n.props?.label === 'onboarding.inviteCode').props.onChangeText('WRONG1');
  render().find((n) => n.props?.label === 'onboarding.firstName').props.onChangeText('Ana');
  await render().find((n) => n.props?.title === 'onboarding.joinSubmit').props.onPress();
  assert.ok(shows('That invite code didn’t work'), 'the wrong code says so');
  radio()[0].props.onPress(); // Start a family instead
  assert.equal(shows('That invite code didn’t work'), false, 'not carried over to the new path');
});
