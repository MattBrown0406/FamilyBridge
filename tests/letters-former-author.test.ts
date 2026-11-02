// Letters of a member who was removed from the family (left, no account): a parent or partner can delete one or stop
// sharing it (unshare_letter), and the author shows as a former family member. A current member's letter, and your
// own, are as before; nobody else's letter can be edited.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadModule, tick } from './helpers/module';

type Opts = { mode?: string; approver?: boolean; authorLeft?: boolean; rpcError?: string | null; refused?: string | null };
function mount(o: Opts = {}) {
  const slots: any[] = []; let at = 0;
  const react = {
    useState: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = init; return [slots[k], (v: any) => (slots[k] = typeof v === 'function' ? v(slots[k]) : v)]; },
    useRef: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = { current: init }; return slots[k]; },
    useEffect: () => { at++; },
  };
  const el = (type: any, props: any, key?: any) => ({ type, props, key });
  const members: any[] = [
    { id: 'dana', name: 'Dana', role: 'parent', userId: 'u1' },
    { id: 'sam', name: 'Sam', role: 'sibling', ...(o.authorLeft === false ? { userId: 'u2' } : { left: true }) },
    { id: 'jordan', name: 'Jordan', role: 'recovery', userId: 'u3' },
  ];
  const letter = (id: string, authorId: string) => ({ id, authorId, recipient: 'Jordan', body: 'b', status: 'ready', shareFamily: true, sharePro: true, updatedAt: '2026-11-01T00:00:00Z' });
  let state: any = { familyId: 'f1', members, letters: [letter('L1', 'sam'), letter('mine', 'dana')] };
  const calls: any[] = [];
  const saves: any[] = [];
  const { default: Letters } = loadModule('app/tools/letters.tsx', {
    '@expo/vector-icons': { Ionicons: 'I' }, '@/components/AiConsent': { useAiConsent: () => ({}) }, '@/components/PlusUpsell': { PlusUpsell: 'PU', usePlus: () => ({}) },
    'expo-router': { Stack: { Screen: 'S' }, router: {} }, react, 'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' }, 'react-i18next': { useTranslation: () => ({ t: (k: string, v?: any) => (v?.name !== undefined ? `${k}:${v.name}` : k) }) },
    'react-native': { ActivityIndicator: 'AI', Pressable: 'Pressable', Switch: 'Switch', View: 'View' }, '@/components/ConfirmButton': { ConfirmButton: 'CB' },
    '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }), '@/lib/dates': { relTime: () => '' }, '@/lib/familyGuard': { forFamily: (_f: any, fn: any) => fn },
    '@/lib/limits': { LIMITS: { letterBody: 10000 }, limitTyped: (x: string) => x, overLimit: () => false }, '@/lib/docAi': { readDocument: async () => null }, '@/lib/id': { uid: () => 'x' },
    '@/lib/letters': { withFeedback: (x: any) => x }, '@/lib/errors': { friendlyError: (m: string) => `friendly(${m})` },
    '@/lib/scores': { recoveryMember: () => members[2], canManageFamily: () => o.approver !== false },
    '@/lib/supabase': { supabase: { rpc: async (fn: string, args: any) => { calls.push(['rpc', fn, args]); return { data: null, error: o.rpcError ? { message: o.rpcError } : null }; } } },
    '@/store/FamilyStore': { useFamily: () => ({
      state, me: members[0], member: (id: string) => members.find((m) => m.id === id), mode: o.mode ?? 'synced',
      update: (fn: any) => { state = fn(state); calls.push(['update']); },
      save: async (fn: any) => { saves.push(fn(state)); return o.refused ?? null; },
      poll: async (p: any) => { calls.push(['poll', p]); },
    }) },
    '@/theme': { colors: {}, space: () => 0 },
  });
  const all = (n: any): any[] => (!n || typeof n !== 'object' ? [] : Array.isArray(n) ? n.flatMap(all) : [n, ...all(n.props?.children)]);
  const render = () => { at = 0; return all(Letters()); };
  const card = (id: string) => { const p = render().find((n) => n.type === 'Pressable' && n.key === id); return p ? all(p) : null; };
  const button = (id: string, title: string) => card(id)?.find((n) => n.type === 'CB' && n.props.title === title);
  return { render, card, button, calls, saves, state: () => state };
}

test("an approver can stop sharing or delete a removed author's letter, which shows as from a former member", () => {
  const m = mount();
  const c = m.card('L1')!;
  assert.ok(c.some((n) => n.type === 'Small' && n.props.children === 'from:common:formerMember'));
  assert.ok(m.button('L1', 'stopSharing'), 'Stop sharing');
  assert.ok(m.button('L1', 'delete'), 'Delete');
  assert.equal(m.card('L1')!.filter((n) => n.type === 'CB').length, 2, 'no edit');
});

test('Stop sharing calls unshare_letter and takes the letter off the list', async () => {
  const m = mount();
  m.button('L1', 'stopSharing').props.onConfirm();
  await tick();
  assert.deepEqual(m.calls[0], ['rpc', 'unshare_letter', { p_letter: 'L1' }]);
  assert.deepEqual(m.calls[1], ['poll', { afterWrite: true }]);
  assert.ok(!m.calls.some((c) => c[0] === 'update'), 'nothing is written through the sync (its update is the author\'s)');
  assert.equal(m.card('L1'), null, 'gone from the family\'s view');
});

test('a refused Stop sharing keeps the letter and says why', async () => {
  const m = mount({ rpcError: 'only a parent or partner can do this' });
  m.button('L1', 'stopSharing').props.onConfirm();
  await tick();
  assert.ok(m.card('L1')!.some((n) => n.type === 'Small' && n.props.children === 'friendly(only a parent or partner can do this)'));
  assert.ok(!m.calls.some((c) => c[0] === 'poll'));
});

test('Delete removes it with the usual letters delete; a refusal is shown', async () => {
  const ok = mount();
  ok.button('L1', 'delete').props.onConfirm();
  await tick();
  assert.deepEqual(ok.saves[0].letters.map((l: any) => l.id), ['mine']);
  const no = mount({ refused: 'new row violates row-level security' });
  no.button('L1', 'delete').props.onConfirm();
  await tick();
  assert.ok(no.card('L1')!.some((n) => n.type === 'Small' && n.props.children === 'friendly(new row violates row-level security)'));
});

test('in the demo, Stop sharing turns its sharing off on the phone', async () => {
  const m = mount({ mode: 'demo' });
  m.button('L1', 'stopSharing').props.onConfirm();
  await tick();
  assert.ok(!m.calls.some((c) => c[0] === 'rpc'));
  const l = m.state().letters.find((x: any) => x.id === 'L1');
  assert.equal(l.shareFamily, false);
  assert.equal(l.sharePro, false);
  assert.equal(m.card('L1'), null);
});

test("a current member's letter, or a viewer who isn't an approver: no actions, the author's name as before", () => {
  const current = mount({ authorLeft: false });
  assert.equal(current.card('L1')!.filter((n) => n.type === 'CB').length, 0);
  assert.ok(current.card('L1')!.some((n) => n.type === 'Small' && n.props.children === 'from:Sam'));
  const notApprover = mount({ approver: false });
  assert.equal(notApprover.card('L1')!.filter((n) => n.type === 'CB').length, 0);
  // Your own letter opens in the editor as before, with no row buttons.
  assert.equal(current.card('mine')!.filter((n) => n.type === 'CB').length, 0);
});
