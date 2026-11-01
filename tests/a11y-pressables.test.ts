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

test('every Pressable with onPress has an accessibilityRole', () => {
  const missing = [...walk('app'), ...walk('src')].flatMap((p) => pressables(readFileSync(p, 'utf8')).filter((x) => /onPress/.test(x.tag) && !/accessibilityRole/.test(x.tag)).map((x) => `${p}:${x.line}`));
  assert.deepEqual(missing, []);
});

test('Button passes accessibilityLabel through; the goal − and + and the cheer toggle are labelled', () => {
  const ui = readFileSync('src/components/ui.tsx', 'utf8');
  assert.match(ui, /accessibilityLabel\?: string;\s+\}\) \{\s+const palette/);
  assert.match(ui, /accessibilityRole="button"\s+accessibilityLabel=\{accessibilityLabel\}\s+onPress=\{onPress\}/);
  const meetings = readFileSync('app/tools/meetings.tsx', 'utf8');
  assert.match(meetings, /title="−" accessibilityLabel=\{t\('goalLower', \{ name: p\.name \}\)\}/);
  assert.match(meetings, /title="\+" accessibilityLabel=\{t\('goalRaise', \{ name: p\.name \}\)\}/);
  assert.match(readFileSync('app/tools/wins.tsx', 'utf8'), /<Pressable accessibilityRole="button" accessibilityState=\{\{ selected: mine \}\} accessibilityLabel=\{t\('cheerA11y', \{ count: w\.cheers\.length \}\)\}/);
  for (const l of ['en', 'es']) {
    const m = JSON.parse(readFileSync(`src/locales/${l}/meetings.json`, 'utf8'));
    for (const k of ['goalLower', 'goalRaise']) assert.match(m[k], /\{\{name\}\}/, `${l} ${k}`);
    const w = JSON.parse(readFileSync(`src/locales/${l}/wins.json`, 'utf8'));
    for (const k of ['cheerA11y_one', 'cheerA11y_other']) assert.match(w[k], /\{\{count\}\}/, `${l} ${k}`);
  }
});
