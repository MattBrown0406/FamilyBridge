// The Spanish care-team and pro screens name the sober living kind in Spanish, the same in both files.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const kind = (f: string) => JSON.parse(readFileSync(`src/locales/es/${f}.json`, 'utf8')).kinds.sober_living;

test('es: kinds.sober_living is Spanish and the same in careTeam and pro', () => {
  assert.notEqual(kind('careTeam'), 'Sober living');
  assert.match(kind('careTeam'), /Vivienda/);
  assert.equal(kind('pro'), kind('careTeam'));
});
