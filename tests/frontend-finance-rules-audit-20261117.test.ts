import { test } from 'node:test';
import assert from 'node:assert/strict';
import { miniReact, nodes } from './helpers/miniReact';
import { loadModule } from './helpers/module';

function editor() {
  const { react, jsx, render } = miniReact();
  const rules = loadModule('src/lib/financeRules.ts', {});
  const me = { id: 'synthetic', role: 'parent' };
  let state = { financeRules: { ...rules.DEFAULT_FINANCE_RULES }, members: [me], financeRequests: [] };
  const screen = loadModule('app/tools/finances.tsx', {
    'expo-router': { Stack: { Screen: 'StackScreen' } }, react, 'react/jsx-runtime': { jsx, jsxs: jsx, Fragment: 'Fragment' },
    'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) }, 'react-native': { View: 'View', Switch: 'Switch' },
    '@/components/amount': loadModule('src/components/amount.ts', {}), '@/components/ui': new Proxy({}, { get: (_, k) => k }),
    '@/components/ConfirmButton': {}, '@/components/ReceiptAttach': {}, '@/lib/errors': {}, '@/lib/id': {}, '@/lib/limits': {},
    '@/lib/financeRules': rules, '@/lib/dates': { money: String }, '@/lib/scores': { canManageFamily: () => true, moneyApprovers: () => [me], recoveryMember: () => null, moneyThisMonth: () => 0 },
    '@/theme': { colors: {}, space: Number }, '@/store/FamilyStore': { useFamily: () => ({ me, state, mode: 'demo', update: (f: (s: typeof state) => typeof state) => { state = f(state); } }) },
  }).default;
  const control = (type: string, label: string) => nodes(render(screen)).find(n => n.type === type && (n.props.title ?? n.props.label) === label).props;
  control('Button', 'moneyRules').onPress();
  return { edit: (s: string) => control('Field', 'rules.monthlyLimit').onChangeText(s), save: () => control('Button', 'common:actions.save').onPress(),
    editApprovals: (s: string) => control('Field', 'rules.approvalsNeeded').onChangeText(s), approvals: () => state.financeRules.approvalsNeeded,
    value: () => control('Field', 'rules.monthlyLimit').value, visible: () => control('Sheet', 'moneyRules').visible, cap: () => state.financeRules.monthlyCap };
}

test('monthly limit: a pasted fraction does not become a much larger whole-dollar cap', () => {
  const e = editor(); e.edit('12.50'); e.save();
  assert.equal(e.cap(), 600); assert.equal(e.value(), '12.50'); assert.equal(e.visible(), true);
  e.edit('12'); e.save(); assert.equal(e.cap(), 12); assert.equal(e.visible(), false);
});
test('approvals: a signed count must not change the voting threshold', () => {
  const e = editor(); e.editApprovals('-1'); e.save();
  assert.equal(e.approvals(), 2); assert.equal(e.visible(), true);
  e.editApprovals('1'); e.save(); assert.equal(e.approvals(), 1); assert.equal(e.visible(), false);
});
test('monthly limit: zero is explicit; blank keeps the existing cap', () => {
  for (const [s, expected] of [['0', 0], ['', 600]] as const) {
    const e = editor(); e.edit(s); e.save(); assert.equal(e.cap(), expected); assert.equal(e.visible(), false);
  }
});
