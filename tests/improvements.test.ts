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

const careMap = { isLinkLive: (l: { status: string; expiresAt?: string }, now = Date.now()) => l.status === 'active' && (!l.expiresAt || new Date(l.expiresAt).getTime() > now) };
const offers = loadModule('src/lib/serviceOffers.ts', { '@/store/careMap': careMap });

test('service offers: hidden while a practice works with the family; coaching follows a recently ended SOS', () => {
  const now = Date.parse('2026-10-31T12:00:00Z');
  const ago = (days: number) => new Date(now - days * 864e5).toISOString();
  const care = (links: object[]) => ({ links, orgs: [], staff: [], tasks: [], messages: [], sessions: [] });
  assert.equal(offers.offersAllowed(undefined, now), true);
  assert.equal(offers.offersAllowed(care([{ status: 'active', kind: 'ongoing' }]), now), false);
  assert.equal(offers.offersAllowed(care([{ status: 'revoked', kind: 'ongoing', revokedAt: ago(30) }]), now), true);
  assert.equal(offers.offersAllowed(care([{ status: 'active', kind: 'crisis', expiresAt: ago(-0.5) }]), now), true);
  // An open SOS session is not "after SOS"; one that ended 3 days ago is; one from a month ago is not.
  assert.equal(offers.recentSosEnded(care([{ status: 'active', kind: 'crisis', expiresAt: ago(-0.5) }]), now), false);
  assert.equal(offers.recentSosEnded(care([{ status: 'active', kind: 'crisis', expiresAt: ago(3) }]), now), true);
  assert.equal(offers.recentSosEnded(care([{ status: 'revoked', kind: 'crisis', revokedAt: ago(30) }]), now), false);
});

test('service links carry UTM tags so each brand can see which app moment sent the family', () => {
  assert.equal(links.tracked('https://example.com/x', 'meetings'), 'https://example.com/x?utm_source=familybridge&utm_medium=app&utm_campaign=meetings');
  assert.equal(links.tracked('https://example.com/x?a=1#top', 'after_sos'), 'https://example.com/x?a=1&utm_source=familybridge&utm_medium=app&utm_campaign=after_sos#top');
});
