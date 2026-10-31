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

const { firstStep } = loadModule('src/lib/firstStep.ts', {});

test('first step: a provider code wins, then the step answers what is hardest for the stage', () => {
  assert.equal(firstStep('active', 'money', ' ab12cd34 ').href, '/tools/professionals?code=AB12CD34');
  assert.equal(firstStep('active', 'safety').href, '/tools/naloxone');
  assert.equal(firstStep('active', 'treatment').ask, 'treatment');
  assert.equal(firstStep('treatment', 'treatment').href, '/tools/aftercare');
  assert.equal(firstStep('recovery', 'relapse').href, '/tools/relapse-plan');
  assert.equal(firstStep('active', 'relapse').ask, 'relapse');
  assert.equal(firstStep('recovery', undefined).key, 'askStart');
  for (const f of ['safety', 'treatment', 'talking', 'money', 'boundaries', 'relapse', 'myself'])
    for (const s of ['active', 'treatment', 'recovery']) assert.ok(firstStep(s, f).href.startsWith('/'), `${s}/${f}`);
});

const links = loadModule('src/lib/links.ts', {});

test('invite and connect links carry a clean code; only code-shaped paths are accepted', () => {
  assert.match(links.inviteLink(' ab12-cd34 '), /\/join\/AB12CD34$/);
  assert.match(links.connectLink('fam7x9q2'), /\/connect\/FAM7X9Q2$/);
  assert.ok(links.inviteLink('X').startsWith('https://'));
  assert.equal(links.codeFromPath('ab12cd34'), 'AB12CD34');
  assert.equal(links.codeFromPath(['ab12cd34']), 'AB12CD34');
  assert.equal(links.codeFromPath('abc'), null);
  assert.equal(links.codeFromPath('<script>alert(1)</script>'), null);
  assert.equal(links.codeFromPath(undefined), null);
});
