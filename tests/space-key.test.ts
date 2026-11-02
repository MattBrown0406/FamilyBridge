// On the web, Space chooses a tab, radio or checkbox too, not only Enter: react-native-web's press responder takes
// Space only for buttons, so ChoicePressable adds a web-only Space handler. Nothing changes on a phone.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { loadModule } from './helpers/module';

const el = (type: any, props: any) => ({ type, props });
const choice = (os: string) => loadModule('src/components/ChoicePressable.tsx', { 'react-native': { Platform: { OS: os }, Pressable: 'P' }, 'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' } });

test("react-native-web's press responder takes Space for buttons only (why the handler is needed)", () => {
  const req = createRequire(import.meta.url);
  const listeners: Record<string, any> = {};
  const g = globalThis as any;
  const prev = g.document;
  g.document = { addEventListener: (t: string, f: any) => { listeners[t] = f; }, removeEventListener: (t: string) => { delete listeners[t]; } };
  try {
    const mod = req('react-native-web/dist/cjs/modules/usePressEvents/PressResponder.js');
    const PR = mod.default ?? mod;
    const press = (role: string, key: string) => {
      let n = 0;
      const h = new PR({ onPress: () => n++, delayPressStart: 0 }).getEventHandlers();
      const target = { tagName: 'DIV', getAttribute: (a: string) => (a === 'role' ? role : null) };
      const ev = { key, target, currentTarget: target, nativeEvent: {}, preventDefault() {}, stopPropagation() {}, persist() {}, touches: [], changedTouches: [] };
      h.onKeyDown(ev); listeners.keyup?.(ev);
      return n;
    };
    for (const role of ['tab', 'radio', 'checkbox']) { assert.equal(press(role, 'Enter'), 1, role); assert.equal(press(role, ' '), 0, `${role}: Space ignored by RNW`); }
    assert.equal(press('button', ' '), 1);
  } finally {
    g.document = prev;
  }
});

test('ChoicePressable: Space presses it on the web (once per press, not when disabled); nothing on a phone', () => {
  const { ChoicePressable, spaceKey } = choice('web');
  let n = 0; let prevented = 0;
  const key = (k: string, repeat = false) => ({ key: k, repeat, preventDefault: () => { prevented++; } });
  const props = ChoicePressable({ role: 'radio', onPress: () => n++ }).props;
  assert.equal(props.role, 'radio');
  props.onKeyDown(key(' '));
  assert.equal(n, 1);
  assert.equal(prevented, 1, "Space doesn't scroll the page");
  props.onKeyDown(key(' ', true)); // a held key's repeats
  assert.equal(n, 1);
  props.onKeyDown(key('Enter')); // react-native-web already handles Enter
  assert.equal(n, 1);
  ChoicePressable({ role: 'checkbox', onPress: () => n++, disabled: true }).props.onKeyDown(key(' '));
  assert.equal(n, 1, 'disabled');
  assert.deepEqual(spaceKey(undefined), {});
  const phone = choice('ios');
  assert.equal(phone.ChoicePressable({ role: 'radio', onPress: () => {} }).props.onKeyDown, undefined);
  assert.deepEqual(phone.spaceKey(() => {}), {});
});

test('every tab, radio and checkbox Pressable in the app is a ChoicePressable', () => {
  const walk = (dir: string): string[] => readdirSync(dir).flatMap((x) => { const p = join(dir, x); return statSync(p).isDirectory() ? walk(p) : p.endsWith('.tsx') ? [p] : []; });
  const bad: string[] = [];
  for (const p of [...walk('app'), ...walk('src')]) {
    const s = readFileSync(p, 'utf8');
    for (const m of s.matchAll(/<Pressable\b/g)) {
      let depth = 0; let j = m.index! + m[0].length;
      for (; j < s.length; j++) { const c = s[j]; if (c === '{') depth++; else if (c === '}') depth--; else if (c === '>' && depth === 0) break; }
      if (/(?:accessibilityRole|role)="(?:tab|radio|checkbox)"/.test(s.slice(m.index, j))) bad.push(`${p}:${s.slice(0, m.index).split('\n').length}`);
    }
  }
  assert.deepEqual(bad, []);
  const ui = readFileSync('src/components/ui.tsx', 'utf8');
  assert.equal((ui.match(/<ChoicePressable key=\{(?:o|m\.id)\} accessibilityRole="(?:radio|checkbox)"/g) ?? []).length, 3, 'Chips, MultiChips, MemberPicker');
  assert.match(readFileSync('src/components/care/Segmented.tsx', 'utf8'), /<ChoicePressable key=\{o\} accessibilityRole="tab"/);
  assert.match(readFileSync('app/welcome.tsx', 'utf8'), /<ChoicePressable key=\{k\} role="tab" aria-selected=\{tab === k\}/);
});
