// react-native-web 0.21 ignores accessibilityState, so on the web every picker read as not chosen. The shared pickers
// now use the aria props (aria-checked for radios and checkboxes, aria-selected for tabs), which react-native maps on
// a phone and react-native-web writes to the DOM. This renders the real components with react-native-web.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { loadModule } from './helpers/module';

const req = createRequire(import.meta.url);
const React = req('react');
const { renderToStaticMarkup } = req('react-dom/server');
const rnw = req('react-native-web/dist/cjs/index.js');
const jsx = req('react/jsx-runtime');
const theme = { colors: new Proxy({}, { get: () => '#336699' }), radius: new Proxy({}, { get: () => 8 }), space: (n: number) => n * 4, type: new Proxy({}, { get: () => ({}) }), textColor: (c: string) => c };
const choice = loadModule('src/components/ChoicePressable.tsx', { react: React, 'react/jsx-runtime': jsx, 'react-native': rnw });
const members = [{ id: 'm1', name: 'Ana', role: 'parent', color: '#336699' }, { id: 'm2', name: 'Ben', role: 'parent', color: '#336699' }];
const ui = loadModule('src/components/ui.tsx', {
  '@expo/vector-icons': { Ionicons: () => null }, react: React, 'react/jsx-runtime': jsx, 'react-native': rnw,
  'react-native-safe-area-context': { SafeAreaView: rnw.View }, 'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) },
  'react-native-keyboard-controller': { KeyboardAwareScrollView: rnw.ScrollView },
  '@/store/FamilyStore': { useFamily: () => ({ state: { members } }) }, '@/theme': theme, '@/components/ChoicePressable': choice,
});
const html = (C: any, props: any) => renderToStaticMarkup(React.createElement(C, props));
const chips = (h: string) => [...h.matchAll(/<div ([^>]*role="(?:radio|checkbox|tab)"[^>]*)>/g)].map((m) => m[1]);

test('a selected Chip renders aria-checked="true" inside a radiogroup on the web', () => {
  const h = html(ui.Chips, { options: ['a', 'b'], value: 'a', onChange: () => {}, labels: { a: 'A', b: 'B' } });
  assert.match(h, /role="radiogroup"/);
  const [a, b] = chips(h);
  assert.match(a, /aria-checked="true"/);
  assert.match(b, /aria-checked="false"/);
  const off = chips(html(ui.Chips, { options: ['a'], value: null, onChange: () => {}, disabled: true }))[0];
  assert.match(off, /aria-disabled="true"/);
});

test('MultiChips, MemberPicker and Segmented say which are chosen on the web', () => {
  const multi = chips(html(ui.MultiChips, { options: ['a', 'b'], values: ['b'], onToggle: () => {} }));
  assert.deepEqual(multi.map((x) => /aria-checked="true"/.test(x)), [false, true]);
  const pick = html(ui.MemberPicker, { value: 'm2', onChange: () => {} });
  assert.match(pick, /role="radiogroup"/);
  assert.deepEqual(chips(pick).map((x) => /aria-checked="true"/.test(x)), [false, true]);
  const { Segmented } = loadModule('src/components/care/Segmented.tsx', { react: React, 'react/jsx-runtime': jsx, 'react-native': rnw, '@/theme': theme, '@/components/ChoicePressable': choice });
  const seg = html(Segmented, { options: ['x', 'y'], value: 'y', onChange: () => {}, labels: { x: 'X', y: 'Y' } });
  assert.match(seg, /role="tablist"/);
  assert.deepEqual(chips(seg).map((x) => /aria-selected="true"/.test(x)), [false, true]);
});
