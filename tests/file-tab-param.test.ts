// An unknown ?tab= on a family file opens the overview (it left the file blank), and only real tabs are logged.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('the family file checks ?tab= against TABS', () => {
  const src = readFileSync('app/pro/family/[id].tsx', 'utf8');
  assert.match(src, /const isTab = \(x: unknown\): x is Tab => typeof x === 'string' && \(TABS as readonly string\[\]\)\.includes\(x\);/);
  assert.match(src, /useState<Tab>\(isTab\(initialTab\) \? initialTab : 'overview'\)/);
  assert.match(src, /if \(row && isTab\(tab\) && tab !== 'notes'\) logView\(/);
  assert.doesNotMatch(src, /\(initialTab as Tab\)/);
  // Every tab in the list has a panel, so a valid tab never shows a blank file.
  const tabs = src.match(/const TABS = \[([^\]]+)\] as const;/)![1].match(/'([a-z]+)'/g)!.map((x) => x.slice(1, -1));
  for (const k of tabs) assert.match(src, new RegExp(`\\{tab === '${k}' \\?`), k);
});
