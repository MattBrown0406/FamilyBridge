// The program's "Observed collection" switch is labelled for a screen reader (it read as an unnamed switch).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('ProTests: the observed Switch has the label of the line beside it', () => {
  assert.match(readFileSync('src/components/pro/ProTests.tsx', 'utf8'), /<Body style=\{\{ flex: 1 \}\}>\{t\('sheet\.observed'\)\}<\/Body>\s+<Switch value=\{observed\} onValueChange=\{setObserved\} accessibilityLabel=\{t\('sheet\.observed'\)\} \/>/);
});
