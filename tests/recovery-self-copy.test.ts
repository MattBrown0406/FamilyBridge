// Text the person in recovery reads about themselves: the Trust Ladder's empty line and the naloxone tolerance card
// have their own "you" wording (en and es), as the radar does, for the loved one only (not a second person in recovery).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('Trust Ladder: an empty ladder speaks to the person in recovery', () => {
  assert.match(readFileSync('app/tools/trust.tsx', 'utf8'), /loved && me\.id === loved\.id \? t\('trust\.emptySelf'\) : t\('trust\.empty', \{ name: lovedName \}\)/);
  for (const l of ['en', 'es']) {
    const s = JSON.parse(readFileSync(`src/locales/${l}/together.json`, 'utf8')).trust.emptySelf;
    assert.ok(s && !s.includes('{{name}}'), l);
  }
});

test('Naloxone: the lower-tolerance card speaks to the person in recovery', () => {
  const src = readFileSync('app/tools/naloxone.tsx', 'utf8');
  assert.match(src, /const self = !!loved && me\.id === loved\.id;/);
  assert.match(src, /t\(self \? 'naloxone\.lowTitleSelf' : 'naloxone\.lowTitle'/);
  assert.match(src, /'naloxone\.lowCameHome' : 'naloxone\.lowRelapse'\}\$\{self \? 'Self' : ''\}/);
  for (const l of ['en', 'es']) {
    const n = JSON.parse(readFileSync(`src/locales/${l}/safety.json`, 'utf8')).naloxone;
    for (const k of ['lowTitleSelf', 'lowCameHomeSelf', 'lowRelapseSelf']) assert.ok(n[k] && !n[k].includes('{{name}}'), `${l} ${k}`);
  }
});
