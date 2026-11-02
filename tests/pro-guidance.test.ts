// Pro Plan guidance: the box holds at most what the server keeps (2000, set_link_guidance cuts the rest silently) and
// counts down near it. (A refused save keeping the typed text: guidance-refused.test.ts, with the real ProStore.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadModule } from './helpers/module';

test('guidance is limited to what the server keeps, with a counter near the limit', () => {
  assert.equal(loadModule('src/lib/guidanceDraft.ts', {}).GUIDANCE_MAX, 2000);
  const card = readFileSync('src/components/pro/GuidanceCard.tsx', 'utf8');
  assert.match(card, /maxLength=\{GUIDANCE_MAX\}/);
  assert.match(card, /t\('guidanceLength', \{ count: draft\.length, max: GUIDANCE_MAX \}\)/);
  assert.match(card, /draft\.trim\(\)\.slice\(0, GUIDANCE_MAX\)/);
  const src = readFileSync('app/pro/family/[id].tsx', 'utf8');
  assert.match(src, /<GuidanceCard key=\{r\.c\.link\.id\} guidance=\{r\.c\.link\.guidance\} save=\{\(guidance\) => setLink\(\{ guidance \}\)\} kept=\{guidanceDraft\} \/>/);
  for (const l of ['en', 'es']) {
    const pro = JSON.parse(readFileSync(`src/locales/${l}/pro.json`, 'utf8'));
    assert.match(pro.guidanceLength, /\{\{count\}\}.*\{\{max\}\}/, l);
    assert.ok(pro.guidanceNotSaved, l);
  }
});
