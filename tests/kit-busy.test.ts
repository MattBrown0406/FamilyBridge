// Drives the real drug-tests screen's kit sheet (transpiled): a second tap on Register while the first is saving.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deferred, loadModule, tick } from './helpers/module';

test('Register kit: a second tap while the first saves makes no second call and no "already registered"', async () => {
  const slots: any[] = []; let at = 0;
  const react = {
    useState: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = typeof init === 'function' ? init() : init; return [slots[k], (v: any) => { slots[k] = typeof v === 'function' ? v(slots[k]) : v; }]; },
    useRef: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = { current: init }; return slots[k]; },
  };
  const registered = new Set<string>(); const calls: string[] = [];
  const readDone = deferred<void>();
  const supabase = { rpc: async (fn: string, a: any) => { calls.push(fn); if (fn !== 'register_lab_kit') return { error: null }; const k = a.p_lab + ':' + a.p_code; if (registered.has(k)) return { error: { message: 'kit already registered' } }; registered.add(k); return { error: null }; } };
  const state = { familyId: 'f1', labs: [{ id: 'lab1', name: 'Lab' }], drugTests: [], labKits: [], members: [{ id: 'm1', role: 'recovery', status: 'active' }] };
  const el = (type: any, props: any) => ({ type, props });
  const { default: Screen } = loadModule('app/tools/drug-tests.tsx', {
    'expo-router': { Stack: { Screen: 'S' }, router: {} },
    '@/components/AiConsent': { useAiConsent: () => ({ request: async () => true }) },
    '@/components/PlusUpsell': { PlusUpsell: 'PU', usePlus: () => true },
    react, 'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' },
    'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) },
    'react-native': { Linking: {}, Switch: 'Sw', View: 'V' },
    '@/components/docs/DocSource': { DocSource: 'DS' }, '@/components/ConfirmButton': { ConfirmButton: 'CB' },
    '@/components/ui': new Proxy({ isPickable: () => true }, { get: (o: any, k) => (k in o ? o[k] : String(k)) }),
    '@/lib/aftercare': { labDay: () => null },
    '@/lib/dates': { addDays: (d: Date) => d, dayKey: () => '2026-11-01', fmtDay: () => '', relTime: () => '' },
    '@/lib/docAi': { readDocument: async () => ({}) }, '@/lib/id': { uid: () => 'id' },
    '@/lib/scores': { recoveryDefault: () => 'm1', recoveryMember: () => state.members[0], recoveryMemberIds: () => ['m1'] },
    '@/lib/supabase': { supabase },
    '@/lib/errors': { friendlyError: (m: string) => m }, '@/store/FamilyStore': { useFamily: () => ({ state, me: { id: 'm2' }, member: () => undefined, update: () => {}, mode: 'synced', refresh: () => readDone.promise }) },
    '@/lib/limits': { LIMITS: { kitCode: 40, testNote: 500 }, limitTyped: (_a: string, b: string) => b },
    '@/lib/drugTests': { negativeStreak: () => 0, newestFirst: () => 0, RESULT_COLOR: {}, SUBSTANCES: [] },
    '@/theme': { colors: {}, space: () => 0 },
  });
  const find = (n: any, pred: (p: any) => boolean): any => { if (!n || typeof n !== 'object') return null; if (Array.isArray(n)) { for (const x of n) { const r = find(x, pred); if (r) return r; } return null; } if (n.props && pred(n.props)) return n.props; return find([n.props?.children, n.props?.action], pred); };
  const render = () => { at = 0; return Screen(); };
  find(render(), (p) => p.title === 'kits.register' && p.small).onPress();
  const field = () => find(render(), (p) => p.label === 'kits.code');
  field().onChangeText('SK-123456');
  const save = () => find(render(), (p) => p.icon === 'checkmark' && (p.title === 'kits.save' || p.title === 'common:actions.oneMoment'));
  const sheet = () => find(render(), (p) => p.title === 'kits.register' && 'visible' in p);
  const first = save().onPress(); await tick();
  // While it saves (here, waiting for its reload): Save is disabled and says one moment, the code can't be changed.
  assert.equal(save().disabled, true);
  assert.equal(save().title, 'common:actions.oneMoment');
  assert.equal(field().editable, false);
  await save().onPress(); // pressed anyway
  assert.deepEqual(calls, ['register_lab_kit'], 'one registration call');
  assert.equal(find(render(), (p) => p.children === 'kits.notAccepted'), null, 'no "already registered" for this kit');
  readDone.resolve(); await first; await tick();
  assert.equal(sheet().visible, false, 'the sheet closes once registered');
  assert.equal(save().disabled, false);
  assert.equal(find(render(), (p) => p.children === 'kits.notAccepted'), null);
});
