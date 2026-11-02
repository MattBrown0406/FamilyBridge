// A practice task given (or moved) to a member who has left: the server refuses it ('that person has left this
// family', errcode 23514, verify_member_family). The professional sees why, in their language, not a generic error.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadModule } from './helpers/module';

const { friendlyError } = loadModule('src/lib/errors.ts', { '@/i18n': { __esModule: true, default: { t: (k: string) => k } } });

test('the server refusing a task for someone who has left maps to its own message', () => {
  assert.equal(friendlyError('that person has left this family'), 'common:errors.memberLeft');
  // Other refusals keep their own mapping.
  assert.equal(friendlyError('you can only post in your own family'), 'common:errors.notInFamily');
  assert.equal(friendlyError('something else'), 'auth:errors.generic');
});

test('the message exists in English and Spanish and says the list will refresh', () => {
  const en = JSON.parse(readFileSync('src/locales/en/common.json', 'utf8')).errors.memberLeft;
  const es = JSON.parse(readFileSync('src/locales/es/common.json', 'utf8')).errors.memberLeft;
  assert.match(en, /no longer in this family/);
  assert.match(en, /refresh/);
  assert.match(es, /ya no forma parte de esta familia/);
  assert.match(es, /actualizar/);
});
