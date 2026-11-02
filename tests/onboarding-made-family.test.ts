// Onboarding: a family made here uses up the invite and marks itself fresh once it opens, even when createFamily
// answers with an error after the family was made (its start didn't save); a create that made nothing does neither.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadModule } from './helpers/module';

function mount(store: { mode: string; createFamily: () => Promise<{ error: string | null; created: boolean; familyId?: string }>; joinFamily?: () => Promise<string | null> }) {
  const slots: any[] = []; let at = 0; const effects: (() => void)[] = [];
  const react = {
    useState: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = typeof init === 'function' ? init() : init; return [slots[k], (v: any) => (slots[k] = typeof v === 'function' ? v(slots[k]) : v)]; },
    useRef: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = { current: init }; return slots[k]; },
    useEffect: (fn: () => any, deps?: any[]) => { const k = at++; const old = slots[k]; if (!old || !deps || old.deps.some((d: any, i: number) => !Object.is(d, deps[i]))) { slots[k] = { deps }; effects.push(fn); } },
  };
  const el = (type: any, props: any) => ({ type, props });
  const did: string[] = [];
  const tagged: string[] = [];
  const { default: Onboarding } = loadModule('app/onboarding.tsx', { 'react-native-keyboard-controller': { KeyboardAwareScrollView: 'KASV' },
    '@expo/vector-icons': { Ionicons: 'I' }, '@/components/AccountSection': { AccountSection: 'AS' }, react,
    'react-native': { ScrollView: 'SV', StyleSheet: { create: (s: any) => s }, Text: 'Text', View: 'View' },
    'react-native-safe-area-context': { SafeAreaView: 'SA' }, 'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) },
    'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' }, '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }),
    '@/lib/dates': { addDays: (d: Date) => d, dayKey: () => '2026-11-01' },
    '@/lib/links': { cleanCode: (c: string) => c.trim().toUpperCase().replace(/[^A-Z0-9]/g, '') },
    '@/lib/pendingConnect': { clearPendingConnect: async () => {}, clearPendingInvite: async () => { did.push('clearInvite'); }, markFreshFamily: async (id: any, f: any) => { did.push(`fresh:${id}:${f}`); }, readPendingConnect: async () => null, readPendingInvite: async () => null, savePendingConnect: async () => {}, tagPendingConnect: async (id: string) => { tagged.push(id); } },
    '@/lib/onboardingForm': { asksStage: () => false, createReady: () => true, MAX_DAYS: 36500, parseDays: () => undefined, stageFor: () => null },
    '@/store/FamilyStore': { useFamily: () => ({ syncError: null, mode: store.mode, joinFamily: store.joinFamily ?? (async () => null), createFamily: store.createFamily, createOrg: async () => null, joinOrg: async () => null }) },
    '@/theme': { colors: {}, radius: {}, space: () => 0 }, '@/types': { FAMILY_FOCUSES: [], FAMILY_STAGES: [] },
    '@/components/ChoicePressable': { ChoicePressable: 'CP' },
  });
  const all = (n: any): any[] => (!n || typeof n !== 'object' ? [] : Array.isArray(n) ? n.flatMap(all) : [n, ...all(n.props?.children)]);
  const render = () => { at = 0; const out = all(Onboarding()); while (effects.length) effects.shift()!(); return out; };
  const fill = async (k: 0 | 1, submit: string) => {
    render().filter((n) => n.type === 'CP')[k].props.onPress();
    for (const n of render()) if (n.props?.onChangeText && typeof n.props.label === 'string') n.props.onChangeText(n.props.label === 'onboarding.inviteCode' ? 'CODE12' : 'Ana');
    await render().find((n) => n.props?.title === submit).props.onPress();
    render();
  };
  return { did, tagged, render, fill };
}

test('a family made, then a "start not saved" error: the invite is used up and Today gets its first step', async () => {
  const store = { mode: 'noFamily', createFamily: async () => { store.mode = 'synced'; return { error: 'The start date did not save', created: true, familyId: 'fam' }; } };
  const m = mount(store);
  await m.fill(0, 'onboarding.createSubmit');
  assert.deepEqual(m.did, ['clearInvite', 'fresh:fam:null']);
  m.render();
  assert.equal(m.did.length, 2, 'once');
});

test('a create that made nothing keeps the invite; a join after it clears it without a fresh mark', async () => {
  const store = { mode: 'noFamily', createFamily: async () => ({ error: 'Network request failed', created: false }), joinFamily: async () => { store.mode = 'synced'; return null; } };
  const m = mount(store);
  await m.fill(0, 'onboarding.createSubmit');
  assert.deepEqual(m.did, []);
  await m.fill(1, 'onboarding.joinSubmit');
  assert.deepEqual(m.did, ['clearInvite']);
});

test('made, then the first read fails (offline): the invite is used up and the family marked fresh anyway', async () => {
  // createFamily answers null, but the store went offline, so this screen never sees "synced".
  const store = { mode: 'noFamily', createFamily: async () => { store.mode = 'offline'; return { error: null, created: true, familyId: 'fam' }; } };
  const m = mount(store);
  await m.fill(0, 'onboarding.createSubmit');
  assert.deepEqual(m.did, ['clearInvite', 'fresh:fam:null']);
});

test('round 63: made, its start not saved and its first read failed (offline): used up and marked fresh, and the error shows', async () => {
  // The screen goes to /offline, so "synced" never comes here; only the answer says the family was made.
  const store = { mode: 'noFamily', createFamily: async () => { store.mode = 'offline'; return { error: 'The start date did not save', created: true, familyId: 'fam' }; } };
  const m = mount(store);
  await m.fill(0, 'onboarding.createSubmit');
  assert.deepEqual(m.did, ['clearInvite', 'fresh:fam:null']);
  assert.ok(m.render().some((n) => n.props?.children === 'The start date did not save'), 'the start error still shows');
  store.mode = 'synced';
  m.render();
  assert.equal(m.did.length, 2, 'the effect does not run them again');
});

test('round 65: a retry that opened a family that already existed: the screen marks nothing, even once it shows', async () => {
  // The store answers created: false (not the family this attempt made) and the family opens (synced).
  const store = { mode: 'noFamily', createFamily: async () => { store.mode = 'loading'; store.mode = 'synced'; return { error: null, created: false }; } };
  const m = mount(store);
  await m.fill(0, 'onboarding.createSubmit');
  m.render();
  assert.deepEqual(m.did, []);
});

test('round 65: a join never marks the family fresh', async () => {
  const store = { mode: 'noFamily', createFamily: async () => ({ error: null, created: true, familyId: 'fam' }), joinFamily: async () => { store.mode = 'synced'; return null; } };
  const m = mount(store);
  await m.fill(1, 'onboarding.joinSubmit');
  m.render();
  assert.deepEqual(m.did, ['clearInvite']);
});

test('round 79: a family made here keeps the saved provider code as its own; a create that made nothing does not', async () => {
  const made = { mode: 'noFamily', createFamily: async () => { made.mode = 'synced'; return { error: null, created: true, familyId: 'fam' }; } };
  const m = mount(made);
  await m.fill(0, 'onboarding.createSubmit');
  assert.deepEqual(m.tagged, ['fam']);
  const none = mount({ mode: 'noFamily', createFamily: async () => ({ error: 'Network request failed', created: false }) });
  await none.fill(0, 'onboarding.createSubmit');
  assert.deepEqual(none.tagged, []);
});
