// Two server refusals that read as "Something went wrong": "not a member of this family" (start_crisis_session,
// connect_org, register_lab_kit…) and "this family has not shared chat with your practice" (guard_chat_message).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadModule } from './helpers/module';

const { friendlyError } = loadModule('src/lib/errors.ts', { '@/i18n': { __esModule: true, default: { t: (k: string) => k, language: 'en' } } });

test('friendlyError: not a member of this family reads as no longer in the family', () => {
  assert.equal(friendlyError('not a member of this family'), 'common:errors.notInFamily');
  assert.equal(friendlyError('ERROR: not a member of this family'), 'common:errors.notInFamily');
  // Near misses keep what they had.
  assert.equal(friendlyError('already a member of a family'), 'auth:errors.alreadyInFamily');
  for (const m of ['that person is not in this family', 'the person asking must be in this family', 'not your family', 'not found', 'family helpers only', 'staff not on this team', 'member not found']) {
    assert.equal(friendlyError(m), 'auth:errors.generic', m);
  }
});
