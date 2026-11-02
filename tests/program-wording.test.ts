// The family program and its lessons no longer borrow the Alignment Check's "for family helpers" wording: the person in
// recovery gets their own line, and a lesson outside the family's current track says so and links to the program.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadModule } from './helpers/module';

const el = (type: any, props: any) => ({ type, props });
const find = (n: any, pred: (p: any) => boolean): any => { if (!n || typeof n !== 'object') return null; if (Array.isArray(n)) { for (const x of n) { const r = find(x, pred); if (r) return r; } return null; } if (n.props && pred(n.props)) return n.props; return find(n.props?.children, pred); };

function lesson(role: string, key: string, helper: boolean) {
  const slots: any[] = []; let at = 0; let replaced: any = null;
  const react = { useState: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = init; return [slots[k], (v: any) => { slots[k] = v; }]; }, useRef: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = { current: init }; return slots[k]; }, useEffect: () => {} };
  const { default: Lesson } = loadModule('app/tools/lesson/[key].tsx', {
    '@react-native-async-storage/async-storage': { default: { getItem: async () => null } },
    '@expo/vector-icons': { Ionicons: 'I' },
    'expo-router': { Stack: { Screen: 'S' }, router: { replace: (x: any) => { replaced = x; }, push: () => {} }, useLocalSearchParams: () => ({ key }) },
    react, 'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' },
    'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) },
    'react-native': { View: 'V' },
    '@/components/PlusUpsell': { PlusUpsell: 'PU', usePlus: () => true },
    '@/components/together/useTogether': { useTogether: () => ({ lovedName: 'Jordan', helper }) },
    '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }),
    '@/lib/id': { uid: () => 'id' }, '@/lib/limits': { clip: (x: string) => x },
    '@/lib/together': { doneBy: () => [], lessonOpen: () => true, LESSONS: { early: ['a1'] }, trackFor: () => 'early' },
    '@/lib/errors': { friendlyError: (m: string) => m }, '@/store/FamilyStore': { useFamily: () => ({ state: { stage: 'x', progress: [] }, me: { id: 'm1', role }, member: () => undefined, update: () => {} }) },
    '@/theme': { colors: {}, space: () => 0 },
  });
  at = 0;
  return { tree: Lesson(), replaced: () => replaced };
}

test('a lesson outside the current track says so and links to the program', () => {
  const l = lesson('parent', 'z9', true);
  assert.equal(find(l.tree, (p) => p.icon === 'school' && 'body' in p).body, 'program.notInTrack');
  find(l.tree, (p) => p.title === 'program.seeProgram').onPress();
  assert.equal(l.replaced(), '/tools/program');
});

test('the person in recovery gets the program wording, not the Alignment Check', () => {
  assert.equal(find(lesson('recovery', 'a1', false).tree, (p) => 'body' in p).body, 'program.forRecovery');
  assert.equal(find(lesson('professional', 'a1', false).tree, (p) => 'body' in p).body, 'program.helpersOnly');
  const program = readFileSync('app/tools/program.tsx', 'utf8');
  assert.match(program, /body=\{me\.role === 'recovery' \? t\('program\.forRecovery'\) : t\('program\.helpersOnly', \{ name: lovedName \}\)\}/);
  for (const src of [program, readFileSync('app/tools/lesson/[key].tsx', 'utf8')]) assert.doesNotMatch(src, /check\.helpersOnly/);
  for (const l of ['en', 'es']) {
    const p = JSON.parse(readFileSync(`src/locales/${l}/together.json`, 'utf8')).program;
    for (const k of ['forRecovery', 'helpersOnly', 'notInTrack', 'seeProgram']) assert.ok(p[k], `${l} ${k}`);
    assert.match(p.helpersOnly, /\{\{name(, cap)?\}\}/);
  }
});
