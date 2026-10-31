import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadModule } from './helpers/module';

const i18n = { t: (k: string) => k, language: 'en' };
const errors = loadModule('src/lib/errors.ts', { '@/i18n': { __esModule: true, default: i18n } });

test('free AI: running out of the free allowance shows the server sentence; other Plus refusals keep the generic text', () => {
  const base = { status: 403, code: 'plus_required' };
  assert.equal(errors.aiFailureText({ ...base, error: 'You have used today’s free questions.', reason: 'free_limit' }), 'You have used today’s free questions.');
  assert.equal(errors.aiFailureText({ ...base, error: 'AI features are part of Family Plus.', reason: null }), 'common:errors.plusRequired');
  assert.equal(errors.aiFailureText({ status: 0, error: null, code: null, reason: null }), 'auth:errors.network');
});
