// Practice tab: a pending staff member's Approve can't run twice (a second tap answered "Someone already took care
// of this"): while their Approve or Decline runs, both wait; another pending person's buttons stay as they are.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadModule } from './helpers/module';

function mount(approveStaff: (id: string, approve: boolean) => Promise<string | null>) {
  const role = 'owner';
  const rpc = async () => ({ data: 'CODE1234', error: null });
  const slots: any[] = []; let at = 0; const effects: (() => void)[] = [];
  const react = {
    useState: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = typeof init === 'function' ? init() : init; return [slots[k], (v: any) => (slots[k] = typeof v === 'function' ? v(slots[k]) : v)]; },
    useRef: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = { current: init }; return slots[k]; },
    useEffect: (fn: () => any, deps: any[]) => { const k = at++; const old = slots[k]; if (!old || old.deps.some((d: any, i: number) => !Object.is(d, deps[i]))) { slots[k] = { deps }; effects.push(() => { old?.cleanup?.(); slots[k].cleanup = fn(); }); } },
  };
  const el = (type: any, props: any, key?: any) => ({ type, props, key });
  const calls: any[] = [];
  const pro = { org: { id: 'o1', name: 'Harbor', kind: 'therapist', connectCode: null }, meId: 's1', staff: [{ id: 's1', name: 'Ann', role: role, status: 'active' }, { id: 'p1', name: 'Pat', title: 'LCSW', role: 'clinician', status: 'pending' }, { id: 'p2', name: 'Quinn', title: 'CADC', role: 'clinician', status: 'pending' }], cases: [] };
  const { default: Practice } = loadModule('app/pro/(tabs)/practice.tsx', {
    'expo-router': { router: {} }, '@expo/vector-icons': { Ionicons: 'I' }, react, 'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' },
    'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) }, 'react-native': { ActivityIndicator: 'AI', Image: 'Img', Platform: { OS: 'ios' }, Share: {}, Text: 'Text', View: 'View' },
    '@/components/AccountSection': { AccountSection: 'AS' }, '@/components/admin/AdminEntry': { AdminEntry: 'AE' }, '@/components/BrandProvider': { useBrand: () => null },
    '@/components/LanguagePicker': { LanguagePicker: 'LP' }, '@/components/pro/BrandingCard': { BrandingCard: 'BC' }, '@/components/pro/ConnectFamilies': { ConnectFamilies: 'CF' },
    '@/components/pro/PlanCard': { PlanCard: 'PC' }, '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }),
    '@/store/FamilyStore': { useFamily: () => ({ mode: 'pro', signOut: async () => {}, leaveDemo: () => {}, isAdmin: false }) },
    '@/components/pro/ProErrorBanner': { ProErrorBanner: 'PEB' }, '@/components/pro/ProNotLoaded': { ProNotLoaded: 'PNL' }, '@/store/ProStore': { usePro: () => ({ pro, me: pro.staff[0], approveStaff, resetDemo: () => {}, refresh: async () => {} }) },
    '@/store/useCaseload': { staffStats: () => ({}), useCaseload: () => ({ rows: [] }) }, '@/theme': { colors: {}, radius: {}, space: () => 0 },
    '@/lib/supabase': { supabase: { rpc: (n: string, a: any) => (calls.push([n, a]), rpc()) } }, '@/components/ConfirmButton': { ConfirmButton: 'ConfirmButton' },
    '@/lib/removeErrors': { removeStaffErrorKey: () => 'k' },
  });
  const all = (n: any): any[] => (!n || typeof n !== 'object' ? [] : Array.isArray(n) ? n.flatMap(all) : [n, ...all(n.props?.children)]);
  const render = () => { at = 0; const out = all(Practice()); while (effects.length) effects.shift()!(); return out; };
  const settle = async () => { for (let i = 0; i < 5; i++) { render(); await new Promise((r) => setTimeout(r, 0)); } return render(); };
  const card = (nodes: any[]) => nodes.find((n) => n.type === 'CodeCard' || (n.props?.label === 'staffCodeLabel'));
  return { render, settle, card, calls };
}

test('a double-tapped Approve asks once, and both buttons wait for it', async () => {
  const asked: any[] = []; let finish: (v: string | null) => void = () => {};
  const m = mount((id, approve) => { asked.push([id, approve]); return new Promise((r) => { finish = r; }); });
  let nodes = await m.settle();
  const approve = (id: string, ns: any[]) => ns.filter((n) => n.type === 'Button' && n.props.title === 'approve')[id === 'p1' ? 0 : 1];
  const decline = (id: string, ns: any[]) => ns.filter((n) => n.type === 'ConfirmButton' && n.props.title === 'decline')[id === 'p1' ? 0 : 1];
  const tap = approve('p1', nodes).props.onPress;
  void tap(); void tap(); // the second tap before the screen redraws
  nodes = m.render();
  void approve('p1', nodes).props.onPress?.();
  void decline('p1', nodes).props.onConfirm?.();
  assert.deepEqual(asked, [['p1', true]], 'asked once');
  assert.equal(approve('p1', nodes).props.disabled, true);
  assert.equal(decline('p1', nodes).props.disabled, true);
  assert.ok(!approve('p2', nodes).props.disabled, "another person's row is unchanged");
  finish(null);
  nodes = await m.settle();
  assert.ok(!approve('p1', nodes).props.disabled, 'free again once it answered');
});

test("a refused Approve shows the store's message and frees the buttons", async () => {
  const m = mount(async () => 'Could not approve');
  let nodes = await m.settle();
  await nodes.find((n) => n.type === 'Button' && n.props.title === 'approve').props.onPress();
  nodes = await m.settle();
  assert.ok(nodes.some((n) => n.props?.children === 'Could not approve'));
  assert.ok(!nodes.find((n) => n.type === 'Button' && n.props.title === 'approve').props.disabled);
});
