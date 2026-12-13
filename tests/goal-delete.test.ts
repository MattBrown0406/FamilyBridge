// A goal can be removed (a mistyped one, or one misread from an aftercare plan): each card has a Delete that asks
// first, and removing it from the family state lets sync delete the row (members may delete goals: family_rw).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadModule } from './helpers/module';

test('each goal card has a Delete that asks first and removes only that goal', () => {
  const slots: any[] = []; let at = 0;
  const react = { useState: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = init; return [slots[k], (v: any) => { slots[k] = v; }]; }, useRef: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = { current: init }; return slots[k]; } };
  let state: any = {
    members: [{ id: 'm1', name: 'Ana' }],
    goals: [
      { id: 'g1', title: 'Typo goal', why: '', ownerId: 'family', steps: [] },
      { id: 'g2', title: 'Al-Anon', why: '', ownerId: 'm1', steps: [{ text: 'Go', done: false }] },
    ],
  };
  const el = (type: any, props: any) => ({ type, props });
  const { default: Goals } = loadModule('app/tools/goals.tsx', {
    '@expo/vector-icons': { Ionicons: 'I' }, 'expo-router': { Stack: { Screen: 'S' } },
    react, 'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' },
    'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) },
    '@/components/ChoicePressable': { ChoicePressable: 'P' }, 'react-native': { Pressable: 'P', View: 'V' },
    '@/components/ConfirmButton': { ConfirmButton: 'CB' },
    '@/components/ui': new Proxy({ isPickable: () => true }, { get: (o: any, k) => (k in o ? o[k] : String(k)) }),
    '@/lib/id': { uid: () => 'id' },
    '@/lib/errors': { friendlyError: (m: string) => m }, '@/store/FamilyStore': { useFamily: () => ({ state, me: { id: 'm1' }, member: (id: string) => state.members.find((m: any) => m.id === id), update: (f: any) => { state = f(state); } }) },
    '@/theme': { colors: {}, space: () => 0 },
  });
  const all = (n: any, pred: (x: any) => boolean, out: any[] = []): any[] => { if (!n || typeof n !== 'object') return out; if (Array.isArray(n)) { for (const x of n) all(x, pred, out); return out; } if (pred(n)) out.push(n.props); return all(n.props?.children, pred, out); };
  const render = () => { at = 0; return Goals(); };
  const buttons = all(render(), (n) => n.type === 'CB');
  assert.equal(buttons.length, 2, 'one Delete per goal card');
  assert.equal(buttons[0].title, 'common:actions.delete');
  assert.equal(buttons[0].message, 'deleteConfirm');
  buttons[0].onConfirm();
  assert.deepEqual(state.goals.map((g: any) => g.id), ['g2'], 'only the tapped goal is removed');
  assert.equal(all(render(), (n) => n.type === 'CB').length, 1);
  for (const l of ['en', 'es']) assert.ok(JSON.parse(readFileSync(`src/locales/${l}/goals.json`, 'utf8')).deleteConfirm, l);
});

test('a removed goal is deleted on the server by id (no deleteMatch on the goals spec)', () => {
  // The goals spec lives with its feature since the 7.0 data layer (src/data/features/daily.ts).
  const sync = readFileSync('src/data/features/daily.ts', 'utf8');
  const spec = sync.match(/export const goals: Spec<Goal> = \{[\s\S]*?\n\};/)?.[0] ?? '';
  assert.match(spec, /table: 'goals'/);
  assert.doesNotMatch(spec, /insertOnly|deleteMatch/);
});

test('legacy goal rows with malformed steps can still be opened', () => {
  const { goals } = loadModule('src/data/features/daily.ts', { '@/lib/dates': {} });
  assert.deepEqual(goals.fromRow({ steps: {} }).steps, []);
  const good = { text: 'Go', done: true };
  assert.deepEqual(goals.fromRow({ steps: [null, good, { text: {}, done: true }] }).steps, [good]);
});
