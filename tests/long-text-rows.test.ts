// Rows where long (often Spanish) text sat beside a control: the text takes the room left and wraps, so the switch
// or button stays on screen.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = (p: string) => readFileSync(p, 'utf8');

test('money rules: the No-cash and receipt labels wrap beside their switches', () => {
  const s = src('app/tools/finances.tsx');
  assert.match(s, /<Body style=\{\{ flex: 1 \}\}>\{t\('rules\.noCash'\)\}<\/Body>/);
  assert.match(s, /<Body style=\{\{ flex: 1 \}\}>\{t\('rules\.requireReceipt'\)\}<\/Body>/);
});

test('rehearse: the turns line wraps beside Finish', () => {
  assert.match(src('app/tools/rehearse.tsx'), /<Small style=\{\{ flex: 1 \}\}>\{t\(`temperament\.\$\{temperament\}\.name`\)\} · \{t\('turnsLeft'/);
});

test('drug tests: who logged it wraps beside the report and delete buttons', () => {
  const s = src('app/tools/drug-tests.tsx');
  assert.match(s, /<Small style=\{\{ flexGrow: 1, flexShrink: 1 \}\}>\{whoLogged\(x\)\}<\/Small>\s+<Row style=\{\{ gap: 4, flexWrap: 'wrap', flexShrink: 1 \}\}>/);
});

test('meetings: a long name wraps beside the goal − and + buttons', () => {
  const s = src('app/tools/meetings.tsx');
  assert.match(s, /<Row style=\{\{ flex: 1, minWidth: 0 \}\}>\s+<Avatar member=\{p\} \/>\s+<View style=\{\{ flex: 1, minWidth: 0 \}\}>/);
  assert.match(s, /<Row style=\{\{ gap: 4, flexShrink: 0 \}\}>\s+<Button small kind="secondary" title="−"/);
});

test('medications: the share-progress label wraps beside its switch', () => {
  assert.match(src('app/tools/medications.tsx'), /<Body style=\{\{ flex: 1 \}\}>\{t\('sheet\.shareProgress'\)\}<\/Body>\s+<Switch accessibilityLabel=\{t\('sheet\.shareProgress'\)\}/);
});

test('lesson: the "Done by" names wrap beside the avatars', () => {
  assert.match(src('app/tools/lesson/[key].tsx'), /<Small style=\{\{ flex: 1 \}\}>\{t\('program\.doneBy'/);
});

test('money card: the amount and the name keep their room; the pay-to pill goes to the next line when both do not fit', () => {
  // Was a flex: 1 column that took only what the pill left: "$85" read "$8 / 5" in Spanish with Easy view (crushed-rows.test.ts).
  assert.match(src('app/tools/finances.tsx'), /<Row wrap style=\{\{ justifyContent: 'space-between' \}\}>\s*<TextCol row>\s*<Avatar member=\{who\} \/>\s*<View style=\{\{ flex: 1, minWidth: 0 \}\}>\s*<H2>\{money\(r\.amount\)\}<\/H2>/);
});

test('money: Approve and Decline wrap at large text, and a history line shrinks beside its status pill', () => {
  const s = src('app/tools/finances.tsx');
  assert.match(s, /<Row style=\{\{ flexWrap: 'wrap', gap: 8 \}\}>\s+<Button small kind="success"[^\n]*vote\(r\.id, 'yes'\)[^\n]*\/>\s+<Button small kind="danger"/);
  assert.match(s, /<Row wrap style=\{\{ justifyContent: 'space-between' \}\}>\s+\{\/\*[^\n]*\*\/\}\s+<TextCol>\s+<Body style=\{\{ fontWeight: '700' \}\}>\s+\{money\(r\.amount\)\} · \{CAT_LABEL/);
});
