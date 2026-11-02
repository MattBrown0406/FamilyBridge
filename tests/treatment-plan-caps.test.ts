// Treatment plan: at 8 options or 30 go-bag items, Add goes away with a note (it used to add nothing, or show Saved
// for an item that was never written), and after a save the draft is what was saved (trimmed, blanks gone).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { loadModule } from './helpers/module';

const source = (p: string) => (process.env.AUDIT_BASELINE ? execFileSync('git', ['show', `${process.env.AUDIT_BASELINE}:${p}`], { encoding: 'utf8' }) : readFileSync(p, 'utf8'));
const el = (type: any, props: any) => ({ type, props });
const all = (n: any): any[] => (!n || typeof n !== 'object' ? [] : Array.isArray(n) ? n.flatMap(all) : [n, ...all(n.props?.children), ...all(n.props?.action)]);

function mount(data: any) {
  const slots: any[] = []; let at = 0;
  const react = { useState: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = typeof init === 'function' ? init() : init; return [slots[k], (v: any) => { slots[k] = typeof v === 'function' ? v(slots[k]) : v; }]; } };
  const box: any = { state: { members: [], asks: [], treatmentPlans: [{ id: 'tp', data, updatedAt: '2026-11-01T10:00:00.000Z' }] } };
  let gen = 0;
  const { default: Plan } = loadModule('app/tools/treatment-plan.tsx', {
    react, 'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' }, 'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) },
    '@expo/vector-icons': { Ionicons: 'I' }, 'expo-router': { Stack: { Screen: 'S' }, router: {} }, 'react-native': { Linking: {}, View: 'View' },
    '@/components/callNumber': { callNumber: () => {} }, '@/components/together/useTogether': { useTogether: () => ({ lovedName: 'Jo', helper: true }) },
    '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }), '@/lib/dates': { relTime: () => '' }, '@/lib/errors': { friendlyError: (m: string) => m },
    '@/lib/id': { uid: () => 'id' }, '@/lib/limits': loadModule('src/lib/limits.ts', {}),
    '@/lib/together': { helpRequest: () => undefined, samePactBody: (a: any, b: any) => JSON.stringify(a) === JSON.stringify(b) },
    '@/store/FamilyStore': { useFamily: () => ({ state: box.state, save: async (fn: any) => { box.state = fn(box.state); gen++; return null; }, poll: async () => {}, readGen: () => gen }) },
    '@/theme': { colors: {}, space: () => 0 },
  });
  const render = () => { at = 0; return all(Plan()); };
  return { render, box };
}
const plan = (o: any = {}) => ({ options: [], insurance: '', driver: '', bag: [], invitation: '', ...o });

test('at 8 options, Add an option is gone and a note says the plan is full', () => {
  const opts = Array.from({ length: 8 }, (_, i) => ({ name: `Option ${i}` }));
  const full = mount(plan({ options: opts })).render();
  assert.ok(!full.some((n) => n.type === 'Button' && n.props.title === 'treatment.addOption'));
  assert.ok(full.some((n) => n.type === 'Small' && n.props.children === 'treatment.optionsFull'));
  const room = mount(plan({ options: opts.slice(0, 7) })).render();
  assert.ok(room.some((n) => n.type === 'Button' && n.props.title === 'treatment.addOption'));
  assert.ok(!room.some((n) => n.props?.children === 'treatment.optionsFull'));
});

test('at 30 go-bag items there is no Add field, a note instead; below it, an item is added', () => {
  const items = Array.from({ length: 30 }, (_, i) => `Item ${i}`);
  const full = mount(plan({ bag: items })).render();
  assert.ok(!full.some((n) => n.type === 'Field' && n.props.placeholder === 'treatment.addItem'));
  assert.ok(full.some((n) => n.type === 'Small' && n.props.children === 'treatment.bagFull'));
  const m = mount(plan({ bag: items.slice(0, 29) }));
  m.render().find((n) => n.type === 'Field' && n.props.placeholder === 'treatment.addItem').props.onChangeText('Charger');
  m.render().find((n) => n.type === 'Button' && n.props.title === 'common:actions.add').props.onPress();
  const after = m.render();
  assert.ok(after.some((n) => n.type === 'Body' && n.props.children === 'Charger'));
  assert.ok(!after.some((n) => n.type === 'Field' && n.props.placeholder === 'treatment.addItem'), 'now full');
  for (const l of ['en', 'es']) {
    const tr = JSON.parse(source(`src/locales/${l}/together.json`)).treatment;
    assert.match(tr.optionsFull, /\{\{count\}\}/); assert.match(tr.bagFull, /\{\{count\}\}/);
  }
});

test('after a save the draft shows what was saved', async () => {
  const m = mount(plan({ driver: 'Ann' }));
  m.render().find((n) => n.type === 'Field' && n.props.value === 'Ann').props.onChangeText('  Bo  ');
  await m.render().find((n) => n.props?.title === 'treatment.save').props.onPress();
  assert.equal(m.box.state.treatmentPlans[0].data.driver, 'Bo');
  assert.ok(m.render().some((n) => n.type === 'Field' && n.props.value === 'Bo'), 'trimmed on screen too');
});
