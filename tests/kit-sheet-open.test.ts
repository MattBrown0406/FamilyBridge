// The kit sheet can't be closed while a registration is on its way, so a failed one is shown, not lost in a closed sheet.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deferred, loadModule, tick } from './helpers/module';

test('Register kit: closing the sheet while it saves is ignored, and a failure shows in the open sheet', async () => {
  const slots: any[] = []; let at = 0;
  const react = {
    useState: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = typeof init === 'function' ? init() : init; return [slots[k], (v: any) => { slots[k] = typeof v === 'function' ? v(slots[k]) : v; }]; },
    useRef: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = { current: init }; return slots[k]; },
  };
  const answer = deferred<any>();
  const supabase = { rpc: (fn: string) => (fn === 'register_lab_kit' ? answer.promise : Promise.resolve({ error: null })) };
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
    '@/lib/docAi': { readDocument: async () => ({}) }, '@/lib/errors': { friendlyError: (m: string) => m }, '@/lib/id': { uid: () => 'id' },
    '@/lib/scores': { recoveryDefault: () => 'm1', recoveryMember: () => state.members[0], recoveryMemberIds: () => ['m1'] },
    '@/lib/supabase': { supabase },
    '@/store/FamilyStore': { useFamily: () => ({ state, me: { id: 'm2' }, member: () => undefined, update: () => {}, mode: 'synced', refresh: async () => {} }) },
    '@/lib/limits': { LIMITS: { kitCode: 40, testNote: 500 }, limitTyped: (_a: string, b: string) => b },
    '@/lib/drugTests': { negativeStreak: () => 0, newestFirst: () => 0, RESULT_COLOR: {}, SUBSTANCES: [] },
    '@/theme': { colors: {}, space: () => 0 },
  });
  const find = (n: any, pred: (p: any) => boolean): any => { if (!n || typeof n !== 'object') return null; if (Array.isArray(n)) { for (const x of n) { const r = find(x, pred); if (r) return r; } return null; } if (n.props && pred(n.props)) return n.props; return find([n.props?.children, n.props?.action], pred); };
  const render = () => { at = 0; return Screen(); };
  const sheet = () => find(render(), (p) => p.title === 'kits.register' && 'visible' in p);
  find(render(), (p) => p.title === 'kits.register' && p.small).onPress();
  find(render(), (p) => p.label === 'kits.code').onChangeText('SK-123456');
  const saving = find(render(), (p) => p.icon === 'checkmark' && p.title === 'kits.save').onPress(); await tick();
  sheet().onClose(); // swiped down / backdrop while Save says one moment
  assert.equal(sheet().visible, true, 'the sheet stays open while it saves');
  answer.resolve({ error: { message: 'network' } }); await saving; await tick();
  assert.equal(sheet().visible, true);
  assert.ok(find(render(), (p) => p.children === 'kits.failed'), 'the failure is shown');
  sheet().onClose(); // once it has finished, the sheet closes as usual
  assert.equal(sheet().visible, false);
});
