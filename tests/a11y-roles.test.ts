// Screen readers: dose buttons are checkboxes with their state, and the boundary follow-through and header
// shortcuts are buttons.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadModule } from './helpers/module';

test('the header Get help and viewing-as shortcuts are buttons with labels', () => {
  const el = (type: any, props: any) => ({ type, props });
  const { HeaderMe } = loadModule('src/components/HeaderMe.tsx', {
    '@expo/vector-icons': { Ionicons: 'I' }, 'expo-router': { router: {} }, 'react-native': { Pressable: 'Pressable', Text: 'T', View: 'V' },
    'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) }, 'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' },
    '@/components/ui': { Avatar: 'Avatar' }, '@/store/FamilyStore': { useFamily: () => ({ me: { name: 'Ann' } }) }, '@/theme': { colors: {} },
  });
  const pressables: any[] = [];
  const walk = (n: any) => { if (!n || typeof n !== 'object') return; if (Array.isArray(n)) return n.forEach(walk); if (n.type === 'Pressable') pressables.push(n.props); walk(n.props?.children); };
  walk(HeaderMe());
  assert.equal(pressables.length, 2);
  for (const p of pressables) {
    assert.equal(p.accessibilityRole, 'button');
    assert.ok(p.accessibilityLabel);
  }
  assert.equal(pressables[0].accessibilityLabel, 'common:header.getHelp');
});

test('dose buttons are checkboxes with checked and disabled state; follow-through buttons are labeled buttons', () => {
  const meds = readFileSync('app/tools/medications.tsx', 'utf8');
  assert.match(meds, /accessibilityRole="checkbox"\s+accessibilityState=\{\{ checked: on, disabled: !isMine \}\}\s+accessibilityLabel=\{label\}\s+disabled=\{!isMine\}/);
  const b = readFileSync('app/tools/boundaries.tsx', 'utf8');
  assert.match(b, /<Pressable accessibilityRole="button" accessibilityLabel=\{t\('heldIt'\)\} onPress=\{\(\) => log\(b, true\)\}>/);
  assert.match(b, /<Pressable accessibilityRole="button" accessibilityLabel=\{t\('didntHold'\)\} onPress=\{\(\) => log\(b, false\)\}>/);
});
