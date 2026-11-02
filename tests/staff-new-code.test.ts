// Practice tab: the owner can make a new staff code (regenerate_staff_code), after a confirmation that the old code
// stops working for anyone not yet joined and current staff stay. The new code shows at once and is read again; a
// read started earlier never puts the old code back; a newer code read later replaces it (and the "done" line goes).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadModule } from './helpers/module';

function mount(role: 'owner' | 'clinician', rpc: (name: string, args: any) => Promise<any>) {
  const slots: any[] = []; let at = 0; const effects: (() => void)[] = [];
  const react = {
    useState: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = typeof init === 'function' ? init() : init; return [slots[k], (v: any) => (slots[k] = typeof v === 'function' ? v(slots[k]) : v)]; },
    useRef: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = { current: init }; return slots[k]; },
    useEffect: (fn: () => any, deps: any[]) => { const k = at++; const old = slots[k]; if (!old || old.deps.some((d: any, i: number) => !Object.is(d, deps[i]))) { slots[k] = { deps }; effects.push(() => { old?.cleanup?.(); slots[k].cleanup = fn(); }); } },
  };
  const el = (type: any, props: any, key?: any) => ({ type, props, key });
  const calls: any[] = [];
  const pro = { org: { id: 'o1', name: 'Harbor', kind: 'therapist', connectCode: null }, meId: 's1', staff: [{ id: 's1', name: 'Ann', role: role, status: 'active' }], cases: [] };
  const { default: Practice } = loadModule('app/pro/(tabs)/practice.tsx', {
    'expo-router': { router: {} }, '@expo/vector-icons': { Ionicons: 'I' }, react, 'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' },
    'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) }, 'react-native': { ActivityIndicator: 'AI', Image: 'Img', Platform: { OS: 'ios' }, Share: {}, Text: 'Text', View: 'View' },
    '@/components/AccountSection': { AccountSection: 'AS' }, '@/components/admin/AdminEntry': { AdminEntry: 'AE' }, '@/components/BrandProvider': { useBrand: () => null },
    '@/components/LanguagePicker': { LanguagePicker: 'LP' }, '@/components/pro/BrandingCard': { BrandingCard: 'BC' }, '@/components/pro/ConnectFamilies': { ConnectFamilies: 'CF' },
    '@/components/pro/PlanCard': { PlanCard: 'PC' }, '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }),
    '@/store/FamilyStore': { useFamily: () => ({ mode: 'pro', signOut: async () => {}, leaveDemo: () => {}, isAdmin: false }) },
    '@/components/pro/ProErrorBanner': { ProErrorBanner: 'PEB' }, '@/components/pro/ProNotLoaded': { ProNotLoaded: 'PNL' }, '@/store/ProStore': { usePro: () => ({ pro, me: pro.staff[0], approveStaff: async () => null, resetDemo: () => {}, refresh: async () => {} }) },
    '@/store/useCaseload': { staffStats: () => ({}), useCaseload: () => ({ rows: [] }) }, '@/theme': { colors: {}, radius: {}, space: () => 0 },
    '@/lib/supabase': { supabase: { rpc: (n: string, a: any) => (calls.push([n, a]), rpc(n, a)) } }, '@/components/ConfirmButton': { ConfirmButton: 'ConfirmButton' },
    '@/lib/removeErrors': { removeStaffErrorKey: () => 'k' },
  });
  const all = (n: any): any[] => (!n || typeof n !== 'object' ? [] : Array.isArray(n) ? n.flatMap(all) : [n, ...all(n.props?.children)]);
  const render = () => { at = 0; const out = all(Practice()); while (effects.length) effects.shift()!(); return out; };
  const settle = async () => { for (let i = 0; i < 5; i++) { render(); await new Promise((r) => setTimeout(r, 0)); } return render(); };
  const card = (nodes: any[]) => nodes.find((n) => n.type === 'CodeCard' || (n.props?.label === 'staffCodeLabel'));
  return { render, settle, card, calls };
}

test('the owner makes a new staff code: shown at once, read again, "done" while it is the code', async () => {
  let current = 'OLD12345';
  const m = mount('owner', async (n) => (n === 'org_staff_code' ? { data: current, error: null } : (current = 'NEW98765', { data: 'NEW98765', error: null })));
  let nodes = await m.settle();
  const button = nodes.find((n) => n.type === 'ConfirmButton' && n.props.title === 'staffNewCode.button');
  assert.equal(button.props.message, 'staffNewCode.confirm');
  await button.props.onConfirm();
  nodes = await m.settle();
  assert.equal(m.card(nodes).props.code, 'NEW98765');
  assert.ok(nodes.some((n) => n.props?.children === 'staffNewCode.done'));
  assert.deepEqual(m.calls.filter((c) => c[0] === 'regenerate_staff_code'), [['regenerate_staff_code', { p_org: 'o1' }]]);
  assert.equal(m.calls.filter((c) => c[0] === 'org_staff_code').length, 2, 'read again after');
  // Round 61: the card is keyed on the code, so its own "Copied" goes back to Share for the new code.
  assert.equal(m.card(nodes).key, 'NEW98765');
});

test('a read that started before a newer code was made never puts the older code back', async () => {
  // Two new codes in a row: the read after the first is still out when the second is made, then answers the first.
  let made = 0; const held: { resolve?: (v: any) => void } = {}; let reads = 0;
  const m = mount('owner', (n) => {
    if (n === 'regenerate_staff_code') return Promise.resolve({ data: `NEW${++made}`, error: null });
    if (++reads === 2) return new Promise((r) => { held.resolve = r; });
    return Promise.resolve({ data: made ? `NEW${made}` : 'OLD12345', error: null });
  });
  let nodes = await m.settle();
  const press = async () => (await m.settle()).find((x) => x.type === 'ConfirmButton' && x.props.title === 'staffNewCode.button').props.onConfirm();
  await press();
  await m.settle();
  assert.ok(held.resolve, 'the read after the first new code is out');
  await press();
  nodes = await m.settle();
  assert.equal(m.card(nodes).props.code, 'NEW2');
  held.resolve!({ data: 'NEW1', error: null });
  nodes = await m.settle();
  assert.equal(m.card(nodes).props.code, 'NEW2', 'the older read is ignored');
});

test('a newer code from another owner, read after this one was made, replaces it and drops "done"', async () => {
  const m = mount('owner', async (n) => (n === 'regenerate_staff_code' ? { data: 'NEW98765', error: null } : { data: m.calls.some((c) => c[0] === 'regenerate_staff_code') ? 'THEIRS11' : 'OLD12345', error: null }));
  let nodes = await m.settle();
  await nodes.find((x) => x.type === 'ConfirmButton' && x.props.title === 'staffNewCode.button').props.onConfirm();
  nodes = await m.settle();
  assert.equal(m.card(nodes).props.code, 'THEIRS11');
  assert.equal(nodes.some((x) => x.props?.children === 'staffNewCode.done'), false);
});

test('refused (not the owner any more) or failed says so; staff who aren\'t owners see no button', async () => {
  const refused = mount('owner', async (n) => (n === 'org_staff_code' ? { data: 'OLD12345', error: null } : { data: null, error: { message: 'only the practice owner can change the staff code' } }));
  let nodes = await refused.settle();
  await nodes.find((n) => n.type === 'ConfirmButton' && n.props.title === 'staffNewCode.button').props.onConfirm();
  nodes = await refused.settle();
  assert.ok(nodes.some((n) => n.props?.children === 'staffNewCode.notOwner'));
  assert.equal(refused.card(nodes).props.code, 'OLD12345');
  const failed = mount('owner', async (n) => (n === 'org_staff_code' ? { data: 'OLD12345', error: null } : { data: null, error: { message: 'network' } }));
  nodes = await failed.settle();
  await nodes.find((n) => n.type === 'ConfirmButton' && n.props.title === 'staffNewCode.button').props.onConfirm();
  assert.ok((await failed.settle()).some((n) => n.props?.children === 'staffNewCode.failed'));
  const staff = mount('clinician', async () => ({ data: 'OLD12345', error: null }));
  assert.equal((await staff.settle()).some((n) => n.type === 'ConfirmButton' && n.props.title === 'staffNewCode.button'), false);
});

test('en and es keys; the confirmation says the old code stops working and current staff stay', () => {
  const en = JSON.parse(readFileSync('src/locales/en/pro.json', 'utf8')).staffNewCode;
  const es = JSON.parse(readFileSync('src/locales/es/pro.json', 'utf8')).staffNewCode;
  assert.match(en.confirm, /stops working/); assert.match(en.confirm, /current staff stay/);
  assert.match(es.confirm, /dejará de funcionar/); assert.match(es.confirm, /personal actual sigue/);
  for (const k of ['button', 'confirmTitle', 'confirm', 'done', 'failed', 'notOwner']) assert.ok(en[k] && es[k], k);
});
