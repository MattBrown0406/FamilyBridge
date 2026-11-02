// Pro Plan guidance: the box holds at most what the server keeps (2000, set_link_guidance cuts the rest silently) and
// counts down near it; a refused save (ProStore rolls the guidance back) keeps what was typed and says it wasn't saved.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadModule } from './helpers/module';

const g = loadModule('src/lib/guidanceDraft.ts', {});
const plan = () => { const src = readFileSync('app/pro/family/[id].tsx', 'utf8'); const i = src.indexOf('function Plan('); return src.slice(i, src.indexOf('\nfunction ', i + 1)); };

test('a refused save rolled back to the old guidance keeps the typed text', () => {
  // Typed "new", saved (optimistic: base becomes "new"), refused: guidance goes back to "old".
  assert.equal(g.saveUndone('new', 'old', 'new', true), true);
  assert.equal(g.followGuidance('new', 'new', 'old', 'new', true), 'new', 'what was typed stays in the box');
  // A teammate's edit with no save error is followed as before, and a mid-edit draft is never overwritten.
  assert.equal(g.saveUndone('new', 'theirs', 'new', false), false);
  assert.equal(g.followGuidance('new', 'new', 'theirs', 'new', false), 'theirs');
  assert.equal(g.followGuidance('typing…', 'old', 'theirs', null, false), 'typing…');
  assert.equal(g.followGuidance('old', 'old', 'theirs', null, true), 'theirs', 'nothing of mine was undone');
});

test('the Plan screen uses it and shows that the save was refused', () => {
  const p = plan();
  assert.match(p, /setDraft\(\(d\) => followGuidance\(d, was, next, lastSaved\.current, failed\)\);/);
  assert.match(p, /setRefused\(saveUndone\(was, next, lastSaved\.current, failed\)\);/);
  assert.match(p, /\{refused \? <Small style=\{\{ color: colors\.coral \}\}>\{t\('guidanceNotSaved'\)\}<\/Small> : null\}/);
});

test('guidance is limited to what the server keeps, with a counter near the limit', () => {
  assert.equal(g.GUIDANCE_MAX, 2000);
  const p = plan();
  assert.match(p, /maxLength=\{GUIDANCE_MAX\}/);
  assert.match(p, /t\('guidanceLength', \{ count: draft\.length, max: GUIDANCE_MAX \}\)/);
  assert.match(p, /draft\.trim\(\)\.slice\(0, GUIDANCE_MAX\)/);
  for (const l of ['en', 'es']) {
    const pro = JSON.parse(readFileSync(`src/locales/${l}/pro.json`, 'utf8'));
    assert.match(pro.guidanceLength, /\{\{count\}\}.*\{\{max\}\}/, l);
    assert.ok(pro.guidanceNotSaved, l);
  }
});
