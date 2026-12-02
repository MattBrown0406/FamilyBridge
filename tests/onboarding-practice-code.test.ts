// A practice's connect code typed into "Join my family" (November 23: a family Matt sent typed his practice's code there
// and got "That code didn't match a family" twice). The code moves to Start our family, where it connects the family
// once it's made, and the screen says why. A code that matches nothing still gets the plain error.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadModule } from './helpers/module';

function mount(practice: string | null) {
  const slots: any[] = []; let at = 0;
  const react = {
    useState: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = typeof init === 'function' ? init() : init; return [slots[k], (v: any) => (slots[k] = typeof v === 'function' ? v(slots[k]) : v)]; },
    useEffect: () => { at++; },
    useRef: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = { current: init }; return slots[k]; },
  };
  const el = (type: any, props: any) => ({ type, props });
  const looked: string[] = [];
  const joined: string[] = [];
  const { default: Onboarding } = loadModule('app/onboarding.tsx', { 'react-native-keyboard-controller': { KeyboardAwareScrollView: 'KASV' },
    '@expo/vector-icons': { Ionicons: 'I' }, '@/components/AccountSection': { AccountSection: 'AS' }, react,
    'react-native': { ScrollView: 'SV', StyleSheet: { create: (s: any) => s }, Text: 'Text', View: 'View' },
    'react-native-safe-area-context': { SafeAreaView: 'SA' }, 'react-i18next': { useTranslation: () => ({ t: (k: string, o?: any) => (o?.practice ? `${k}:${o.practice}` : k) }) },
    'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' }, '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }),
    '@/lib/dates': { addDays: (d: Date) => d, dayKey: () => '2026-11-01' },
    '@/lib/pendingRequest': { takeEndedRequest: async () => null }, '@/lib/pendingConnect': { clearPendingConnect: async () => {}, clearPendingInvite: async () => {}, markFreshFamily: async () => {}, readPendingConnect: async () => null, readPendingInvite: async () => null, savePendingConnect: async () => {} },
    '@/lib/practiceCode': { practiceNameForCode: async (c: string) => { looked.push(c); return practice; } },
    '@/lib/onboardingForm': { asksStage: () => true, createReady: () => true, MAX_DAYS: 36500, parseDays: () => undefined, stageFor: () => null },
    '@/store/FamilyStore': { useFamily: () => ({ syncError: null, joinFamily: async (c: string) => { joined.push(c); return 'onboarding.invalidCode'; }, createFamily: async () => ({ error: null, created: true }), createOrg: async () => null, joinOrg: async () => null }) },
    '@/theme': { colors: {}, radius: {}, space: () => 0 }, '@/types': { FAMILY_FOCUSES: [], FAMILY_STAGES: [] },
    '@/components/ChoicePressable': { ChoicePressable: 'CP' },
    '@/components/safety/EmergencyFooter': { EmergencyFooter: 'EF' },
  });
  const all = (n: any): any[] => (!n || typeof n !== 'object' ? [] : Array.isArray(n) ? n.flatMap(all) : [n, ...all(n.props?.children)]);
  const render = () => { at = 0; return all(Onboarding()); };
  return { render, looked, joined, shows: (s: string) => render().some((n) => n.props?.children === s) };
}

async function typeIntoJoin(m: ReturnType<typeof mount>) {
  m.render().find((n) => n.type === 'CP' && n.props.testID === 'path-join').props.onPress(); // Join my family
  m.render().find((n) => n.props?.label === 'onboarding.inviteCode').props.onChangeText('3f692c70');
  m.render().find((n) => n.props?.label === 'onboarding.firstName').props.onChangeText('Carrie');
  m.render().filter((n) => n.type === 'Chips')[0].props.onChange('spouse');
  await m.render().find((n) => n.props?.title === 'onboarding.joinSubmit').props.onPress();
}

test('a practice code in Join my family moves to Start our family, filled in, with the reason', async () => {
  const m = mount('Freedom Interventions');
  await typeIntoJoin(m);
  assert.deepEqual(m.joined, ['3F692C70'], 'tried as a family code first');
  assert.deepEqual(m.looked, ['3F692C70']);
  const nodes = m.render();
  assert.ok(nodes.find((n) => n.props?.label === 'onboarding.familyName'), 'now on Start our family');
  assert.equal(nodes.find((n) => n.props?.label === 'onboarding.providerCode')?.props.value, '3F692C70', 'the code is the provider code');
  assert.ok(m.shows('onboarding.practiceCodeMoved:Freedom Interventions'), 'says whose code it is and what to do');
  assert.equal(m.shows('onboarding.invalidCode'), false, 'not the "didn\'t match" error');
  // Back to Join: the explanation is about the move, so it goes.
  m.render().find((n) => n.type === 'CP' && n.props.testID === 'path-join').props.onPress();
  m.render().filter((n) => n.type === 'CP')[0].props.onPress();
  assert.equal(m.shows('onboarding.practiceCodeMoved:Freedom Interventions'), false);
});

test('a code that is no practice\'s keeps the plain error and stays on Join', async () => {
  const m = mount(null);
  await typeIntoJoin(m);
  assert.ok(m.shows('onboarding.invalidCode'));
  assert.ok(m.render().find((n) => n.props?.label === 'onboarding.inviteCode'), 'still on Join my family');
});
