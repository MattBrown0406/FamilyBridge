// Large text: fixed heights clipped scaled labels. The alignment history chart grows with the font scale (same 140 at
// 1x), and the spread count and the Segmented badge use minHeight, so text can grow past them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadModule } from './helpers/module';

const sheets: any[] = [];
const rn = { StyleSheet: { create: (s: any) => (sheets.push(s), s) }, Text: 'Text', View: 'View', ScrollView: 'SV', useWindowDimensions: () => ({ fontScale: 1 }) };
const P = new Proxy({}, { get: (_o, k) => String(k) });

test('alignment: the history chart grows with font scale; the spread count is not clipped', () => {
  const m = loadModule('app/tools/alignment.tsx', {
    '@expo/vector-icons': { Ionicons: 'I' }, 'expo-router': { Stack: { Screen: 'S' }, router: {} }, react: { useState: () => [] }, 'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) },
    'react-native': rn, '@/components/together/useTogether': { useTogether: () => ({}) }, '@/components/ui': P, '@/lib/id': { uid: () => 'x' },
    '@/lib/together': { analyzeRound: () => null, myResponse: () => null }, '@/store/FamilyStore': { useFamily: () => ({}) }, '@/theme': { colors: {}, radius: {}, space: () => 0 },
    'react/jsx-runtime': { jsx: () => null, jsxs: () => null, Fragment: 'F' },
  });
  assert.equal(m.chartHeight(1), 140, 'unchanged at 1x');
  assert.equal(m.chartHeight(0.85), 140);
  assert.ok(m.chartHeight(2) >= 140 + 2 * 18, 'room for two label rows at twice the size');
  const s = sheets.pop();
  assert.equal(s.n.height, undefined); assert.equal(s.n.minHeight, 14);
  assert.equal(s.spread.height, undefined); assert.equal(s.spread.minHeight, 52);
});

test('Segmented: the badge has a minimum height, not a fixed one', () => {
  loadModule('src/components/care/Segmented.tsx', { 'react/jsx-runtime': { jsx: () => null, jsxs: () => null }, 'react-native': rn, '@/theme': { colors: {}, radius: {} }, '@/components/ChoicePressable': { ChoicePressable: 'CP' } });
  const s = sheets.pop();
  assert.equal(s.badge.height, undefined);
  assert.equal(s.badge.minHeight, 18);
});
