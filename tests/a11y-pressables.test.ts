// Every tappable Pressable says what it is to a screen reader, Button takes a label for bare titles (the meeting
// goal − and +), and the cheer toggle says whether it's yours.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const walk = (dir: string): string[] => readdirSync(dir).flatMap((n) => { const p = join(dir, n); return statSync(p).isDirectory() ? walk(p) : p.endsWith('.tsx') ? [p] : []; });

/** The opening tag of each <Pressable …> (braces balanced, so arrows inside props don't end it). */
function pressables(src: string): { line: number; tag: string }[] {
  const out: { line: number; tag: string }[] = [];
  for (const m of src.matchAll(/<Pressable\b/g)) {
    let depth = 0; let j = m.index! + m[0].length;
    for (; j < src.length; j++) { const c = src[j]; if (c === '{') depth++; else if (c === '}') depth--; else if (c === '>' && depth === 0) break; }
    out.push({ line: src.slice(0, m.index).split('\n').length, tag: src.slice(m.index, j + 1) });
  }
  return out;
}

test('every Pressable with onPress has a role (accessibilityRole or role)', () => {
  // A wrapper that spreads its caller's props (ChoicePressable) gets the role from the caller, whose tag is checked.
  const missing = [...walk('app'), ...walk('src')].flatMap((p) => pressables(readFileSync(p, 'utf8')).filter((x) => !/\{\.\.\.props\}/.test(x.tag) && /onPress/.test(x.tag) && !/\b(?:accessibilityRole|role)=/.test(x.tag)).map((x) => `${p}:${x.line}`));
  assert.deepEqual(missing, []);
});

test('Button passes accessibilityLabel through; the goal − and + and the cheer toggle are labelled', () => {
  const ui = readFileSync('src/components/ui.tsx', 'utf8');
  assert.match(ui, /accessibilityLabel\?: string;\s+\}\) \{\s+const palette/);
  assert.match(ui, /accessibilityRole="button"\s+accessibilityLabel=\{accessibilityLabel\}\s+onPress=\{onPress\}/);
  const meetings = readFileSync('app/tools/meetings.tsx', 'utf8');
  assert.match(meetings, /title="−" accessibilityLabel=\{t\('goalLower', \{ name: p\.name \}\)\}/);
  assert.match(meetings, /title="\+" accessibilityLabel=\{t\('goalRaise', \{ name: p\.name \}\)\}/);
  assert.match(readFileSync('app/tools/wins.tsx', 'utf8'), /<Pressable accessibilityRole="button" aria-selected=\{mine\} accessibilityLabel=\{t\('cheerA11y', \{ count: w\.cheers\.length \}\)\}/);
  for (const l of ['en', 'es']) {
    const m = JSON.parse(readFileSync(`src/locales/${l}/meetings.json`, 'utf8'));
    for (const k of ['goalLower', 'goalRaise']) assert.match(m[k], /\{\{name\}\}/, `${l} ${k}`);
    const w = JSON.parse(readFileSync(`src/locales/${l}/wins.json`, 'utf8'));
    for (const k of ['cheerA11y_one', 'cheerA11y_other']) assert.match(w[k], /\{\{count\}\}/, `${l} ${k}`);
  }
});

test('no accessibilityState left: react-native-web ignores it, so state uses the aria props', () => {
  const left = [...walk('app'), ...walk('src')].filter((p) => /accessibilityState/.test(readFileSync(p, 'utf8')));
  assert.deepEqual(left, []);
  // Toggle and selection state as the screens now give it.
  assert.match(readFileSync('app/tools/medications.tsx', 'utf8'), /accessibilityRole="checkbox"\s+aria-checked=\{on\} aria-disabled=\{!isMine\}/);
  assert.match(readFileSync('app/tools/check-in.tsx', 'utf8'), /accessibilityRole="radio" aria-checked=\{mood === i \+ 1\}/);
  assert.match(readFileSync('app/admin/index.tsx', 'utf8'), /accessibilityRole="button" aria-expanded=\{open\}/);
  assert.match(readFileSync('src/components/care/TaskList.tsx', 'utf8'), /aria-checked=\{!!x\.doneAt\} aria-disabled=\{!toggle\} disabled=\{!toggle\}/);
});
