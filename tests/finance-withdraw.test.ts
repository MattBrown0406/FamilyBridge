// A pending money request no one can vote on used to wait under "Needs a decision" forever. Whoever asked can withdraw
// it (the server's guard_finance_delete allows the requester to delete a pending request), with a confirm.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadModule } from './helpers/module';
import * as careMap from '../src/store/careMap';

const req = (id: string, requesterId: string, status = 'pending') => ({ id, requesterId, amount: 40, purpose: 'Bus pass', category: 'transport', payTo: 'vendor', status, votes: {}, receiptConfirmed: false, createdAt: '2026-11-01T10:00:00Z' });

function screen(state: any, meId: string) {
  const slots: any[] = []; let at = 0;
  const react = { useEffect: () => {}, useRef: (current: any) => ({ current }), useState: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = init; return [slots[k], (v: any) => (slots[k] = v)]; } };
  const el = (type: any, props: any) => ({ type, props });
  const updates: any[] = [];
  const { default: Finances } = loadModule('app/tools/finances.tsx', {
    'expo-router': { Stack: { Screen: 'S' } }, react, 'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' },
    'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) }, 'react-native': { Switch: 'Sw', View: 'View' },
    '@/components/amount': { parseAmount: () => 0 }, '@/components/ConfirmButton': { ConfirmButton: 'ConfirmButton' }, '@/components/ReceiptAttach': { ReceiptAttach: 'RA' },
    '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }), '@/lib/dates': { money: (n: number) => `$${n}`, relTime: () => '' },
    '@/lib/financeRules': { startingRules: () => false, approvalsNeeded: () => 1, MAX_APPROVALS: 10, neededWith: () => 1, parseApprovals: () => 1 }, '@/lib/id': { uid: () => 'id' },
    '@/lib/errors': { friendlyError: (m: string) => m }, '@/lib/limits': { centsAmount: () => 0 }, '@/lib/scores': { canManageFamily: () => true, isApprover: (m: any) => m.role === 'parent', moneyApprovers: (ms: any[]) => ms.filter((m) => !m.left && m.role === 'parent'), moneyThisMonth: () => 0, recoveryMember: () => undefined },
    '@/store/FamilyStore': { useFamily: () => ({ state, me: state.members.find((m: any) => m.id === meId), member: (id: string) => state.members.find((m: any) => m.id === id), mode: 'synced', update: (fn: any) => updates.push(fn) }) },
    '@/theme': { colors: {}, space: () => 0 },
  });
  const all = (n: any): any[] => (!n || typeof n !== 'object' ? [] : Array.isArray(n) ? n.flatMap(all) : [n, ...all(n.props?.children)]);
  return { withdraw: () => all(Finances()).filter((n) => n.type === 'ConfirmButton'), updates };
}

test('withdraw: offered on your own pending request, with a confirm, and removes only that request', async () => {
  const state: any = {
    familyId: 'fam',
    meetingGoals: {},
    members: [{ id: 'mom', role: 'parent', userId: 'u1', name: 'Ana' }, { id: 'jo', role: 'recovery', userId: 'u2', name: 'Jo' }],
    financeRules: { monthlyCap: 0, approvalsNeeded: 1, noCash: false, requireReceipt: false },
    financeRequests: [req('mine', 'jo'), req('theirs', 'mom'), req('old', 'jo', 'approved')],
  };
  const jo = screen(state, 'jo');
  const buttons = jo.withdraw();
  assert.equal(buttons.length, 1, 'only on the pending request Jo made');
  assert.equal(buttons[0].props.title, 'withdraw.button');
  assert.equal(buttons[0].props.message, 'withdraw.confirm');
  await buttons[0].props.onConfirm();
  const next = jo.updates[0](state);
  assert.deepEqual(next.financeRequests.map((r: any) => r.id), ['theirs', 'old']);

  // The save sends a delete of that row to finance_requests (the store's existing delete path).
  const { pushDiff } = loadModule('src/store/sync.ts', { '@/lib/dates': { dayKey: () => '2026-11-01' }, '@/store/careMap': careMap });
  const deletes: any[] = [];
  // Round 55: only while it is still pending there (status matched), and read back (select).
  const sb = { from: (table: string) => ({ delete: () => { const q: any = { eq: (col: string, val: string) => { deletes.push({ table, col, val }); return q; }, select: () => ({ then: (r: any) => r({ error: null, data: [{ id: 'mine' }] }) }), then: (r: any) => r({ error: null }) }; return q; } }) };
  const { errors } = await pushDiff(sb, state, next);
  assert.deepEqual(errors, []);
  assert.deepEqual(deletes, [{ table: 'finance_requests', col: 'id', val: 'mine' }, { table: 'finance_requests', col: 'status', val: 'pending' }]);

  assert.equal(screen(state, 'mom').withdraw().length, 1, 'Ana sees it on her own request only');
});

test('withdraw wording in English and Spanish', () => {
  for (const lang of ['en', 'es']) {
    const f = JSON.parse(readFileSync(`src/locales/${lang}/finances.json`, 'utf8'));
    assert.ok(f.withdraw.button && f.withdraw.confirm, lang);
  }
});
