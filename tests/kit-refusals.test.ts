// Drives the real drug-tests screen's kit sheet (transpiled): the server's answers to a kit it won't register (final
// security audit, 20261128000100). A code that's taken and one that isn't valid get the same answer; the limits on
// open kits and kits a day get their own.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadModule, tick } from './helpers/module';

async function refusal(message: string): Promise<string | null> {
  const slots: any[] = []; let at = 0;
  const react = {
    useState: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = typeof init === 'function' ? init() : init; return [slots[k], (v: any) => { slots[k] = typeof v === 'function' ? v(slots[k]) : v; }]; },
    useRef: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = { current: init }; return slots[k]; },
  };
  const supabase = { rpc: async (fn: string) => (fn === 'register_lab_kit' ? { error: { message } } : { error: null }) };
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
    '@/lib/errors': { friendlyError: (m: string) => m }, '@/store/FamilyStore': { useFamily: () => ({ state, me: { id: 'm2' }, member: () => undefined, update: () => {}, mode: 'synced', refresh: async () => {} }) },
    '@/lib/limits': { LIMITS: { kitCode: 40, testNote: 500 }, limitTyped: (_a: string, b: string) => b },
    '@/lib/drugTests': { negativeStreak: () => 0, newestFirst: () => 0, RESULT_COLOR: {}, SUBSTANCES: [] },
    '@/theme': { colors: {}, space: () => 0 },
  });
  const find = (n: any, pred: (p: any) => boolean): any => { if (!n || typeof n !== 'object') return null; if (Array.isArray(n)) { for (const x of n) { const r = find(x, pred); if (r) return r; } return null; } if (n.props && pred(n.props)) return n.props; return find([n.props?.children, n.props?.action], pred); };
  const render = () => { at = 0; return Screen(); };
  find(render(), (p) => p.title === 'kits.register' && p.small).onPress();
  find(render(), (p) => p.label === 'kits.code').onChangeText('SK-123456');
  await find(render(), (p) => p.icon === 'checkmark' && p.title === 'kits.save').onPress();
  await tick();
  const shown = ['kits.notAccepted', 'kits.limit', 'kits.failed'].find((k) => find(render(), (p) => p.children === k));
  return shown ?? null;
}

test('Register kit: taken or not valid, the same answer; the limits say so; anything else is "try again"', async () => {
  assert.equal(await refusal('kit not accepted'), 'kits.notAccepted');
  assert.equal(await refusal('kit already registered'), 'kits.notAccepted', 'a server before the change');
  assert.equal(await refusal('kit_limit_open'), 'kits.limit');
  assert.equal(await refusal('kit_limit_daily'), 'kits.limit');
  assert.equal(await refusal('connection lost'), 'kits.failed');
});
