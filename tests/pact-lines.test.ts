// The pact's lists share one cap, and no save drops lines silently: the editor and the meeting stop offering more
// at the cap, and a pact already over it keeps every line.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadModule } from './helpers/module';

const together = () => loadModule('src/lib/together.ts', { '@/lib/dates': { addDays: () => new Date(), dayKey: () => '', daysBetween: () => 0 }, '@/lib/recoveryDays': { daysInRecovery: () => 0 } });

test('saving a pact list keeps every non-empty line, also past the cap', () => {
  const { cleanPactLines, PACT_LINES } = together();
  assert.equal(PACT_LINES, 20);
  const fourteen = Array.from({ length: 14 }, (_, i) => `line ${i + 1}`);
  assert.deepEqual(cleanPactLines(fourteen), fourteen, 'a 14-line pact keeps all 14 (it kept 12)');
  const over = Array.from({ length: 23 }, (_, i) => ` l${i} `);
  assert.equal(cleanPactLines(over).length, 23, 'a pact already over the cap keeps every line');
  assert.deepEqual(cleanPactLines([' a ', '', '  ', 'b']), ['a', 'b']);
});

test('the editor and the meeting use the shared cap, stop offering more lines there and never cut', () => {
  const pact = readFileSync('app/tools/pact.tsx', 'utf8');
  assert.doesNotMatch(pact, /slice\(0, 12\)/);
  assert.match(pact, /will: cleanPactLines\(editing\.will\),\s+wont: cleanPactLines\(editing\.wont\),/);
  assert.match(pact, /\{editing\[k\]\.length < PACT_LINES \? \([\s\S]*?t\('pact\.addLine'\)[\s\S]*?\) : \([\s\S]*?t\('pact\.full', \{ count: PACT_LINES \}\)/);
  const run = readFileSync('app/tools/meeting-run.tsx', 'utf8');
  assert.doesNotMatch(run, /slice\(0, 20\)/, 'meeting decisions are not dropped');
  assert.match(run, /will: \[\.\.\.cur\.body\.will, \.\.\.toPact\] \}/);
  assert.match(run, /const pactFull = !!pact && pact\.body\.will\.length \+ decisions\.filter\(\(d\) => d\.pact\)\.length >= PACT_LINES;/);
  // (Round 67: a decision longer than a pact line can't be ticked either.)
  assert.match(run, /const blocked = !d\.pact && \(pactFull \|\| tooLong\);[\s\S]*?disabled=\{blocked\}/, 'a decision can still be unticked, but no more can be ticked');
  assert.match(run, /\{!d\.pact && pactFull \? <Small>\{t\('pact\.full', \{ count: PACT_LINES \}\)\}<\/Small> : tooLong \?/);
  for (const l of ['en', 'es']) assert.match(JSON.parse(readFileSync(`src/locales/${l}/together.json`, 'utf8')).pact.full, /\{\{count\}\}/, l);
});

// Round 54: saving the pact sheet with nothing changed bumped the version, so everyone was asked to sign again.
test('round 54: a pact saved unchanged (keys in another order) is not a new version', () => {
  const { samePactBody } = together();
  const a = { goal: 'g', will: ['x', 'y'], wont: [], answers: { why: 'w', how: 'h' }, invitation: 'i' };
  assert.equal(samePactBody(a, { invitation: 'i', answers: { how: 'h', why: 'w' }, wont: [], will: ['x', 'y'], goal: 'g' }), true);
  assert.equal(samePactBody(a, { ...a, will: ['y', 'x'] }), false, 'line order is content');
  assert.equal(samePactBody(a, { ...a, answers: { why: 'w' } }), false);
  // Round 55: the screen compares with the pact the sheet was opened from (pactSaveOutcome; see pact-stale.test.ts).
  const { pactSaveOutcome } = together();
  const cur = { id: 'p', body: a, version: 2, updatedAt: '' };
  assert.equal(pactSaveOutcome(cur, { version: 2, body: a }, { ...a, answers: { how: 'h', why: 'w' } }), 'unchanged');
  assert.equal(pactSaveOutcome(cur, { version: 2, body: a }, { ...a, goal: 'new' }), 'save');
  assert.equal(pactSaveOutcome(cur, { version: 1, body: a }, a), 'stale');
});
