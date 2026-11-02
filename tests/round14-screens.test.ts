import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import i18next from 'i18next';
import { loadModule } from './helpers/module';

const { webLink } = loadModule('src/lib/webLink.ts', {});

test('a website as most people type it opens; anything else isn\'t a link', () => {
  assert.equal(webLink('hopecenter.org'), 'https://hopecenter.org');
  assert.equal(webLink(' www.hope-center.org/intake '), 'https://www.hope-center.org/intake');
  assert.equal(webLink('https://hopecenter.org'), 'https://hopecenter.org');
  assert.equal(webLink('HTTP://hopecenter.org'), 'HTTP://hopecenter.org');
  assert.equal(webLink('hope.org/intake?x=1'), 'https://hope.org/intake?x=1');
  for (const no of ['', '   ', 'call them', 'javascript:alert(1)', 'mailto:a@b.org', 'a@b.org', 'intake line', '555.123.4567', '1.800.662.HELP', 'e.g.', 'Dr.Smith', 'hope.org,', undefined, null]) assert.equal(webLink(no), null, String(no));
});

test('a name at the start of a sentence is capitalized in both languages', async () => {
  const i18n = i18next.createInstance();
  await i18n.init({ lng: 'en', resources: {}, interpolation: { escapeValue: false }, initAsync: false });
  // The same formatter the app adds in src/i18n/index.ts.
  const src = readFileSync('src/i18n/index.ts', 'utf8');
  assert.match(src, /formatter\?\.add\('cap'/);
  i18n.services.formatter?.add('cap', (v: unknown) => String(v).charAt(0).toLocaleUpperCase() + String(v).slice(1));
  assert.equal(i18n.t('{{name, cap}} replied.', { name: 'your loved one' }), 'Your loved one replied.');
  assert.equal(i18n.t('{{name, cap}} replied.', { name: 'Jordan' }), 'Jordan replied.');
  for (const lang of ['en', 'es']) {
    const together = JSON.parse(readFileSync(`src/locales/${lang}/together.json`, 'utf8'));
    assert.match(together.pact.templateInvitation, /^\{\{name, cap\}\}/, lang);
    assert.ok(together.pact.templateInvitationNoName, lang);
    assert.ok(together.pact.emptyForYou && together.trust.emptyForYou, lang);
  }
});

test('the Plus page lists the program it charges for, and doesn\'t call it free', () => {
  assert.match(readFileSync('app/tools/subscription.tsx', 'utf8'), /BENEFITS = \[[^\]]*'program'/);
  for (const lang of ['en', 'es']) {
    const sub = JSON.parse(readFileSync(`src/locales/${lang}/subscription.json`, 'utf8'));
    assert.ok(sub.benefits.program.title && sub.benefits.program.body, lang);
    assert.match(sub.benefits.support.body, lang === 'en' ? /first three lessons/ : /tres primeras lecciones/);
    assert.ok(sub.getApp && sub.upsell.docs && sub.upsell.letters, lang);
  }
});

test('a practice shows under the name it chose for families, wherever one is shown', () => {
  const { orgName } = loadModule('src/lib/orgName.ts', {});
  assert.equal(orgName({ name: 'Sunrise LLC', brandName: 'Sunrise Recovery' }), 'Sunrise Recovery');
  assert.equal(orgName({ name: 'Sunrise LLC', brandName: '  ' }), 'Sunrise LLC');
  assert.equal(orgName(undefined), '');
  for (const f of ['app/tools/professional/[orgId].tsx', 'src/components/care/CareTeamCard.tsx', 'src/components/care/CrisisReach.tsx']) {
    assert.doesNotMatch(readFileSync(f, 'utf8'), /\borg\??\.name\b/, f);
  }
});

test('a connect link keeps its code for Today, which offers it past the first step', () => {
  const link = readFileSync('app/connect/[code].tsx', 'utf8');
  assert.match(link, /if \(c\) await savePendingConnect\(c\);/);
  assert.doesNotMatch(link, /router\.push/, 'a push from here was lost on a fresh load');
  assert.match(readFileSync('src/components/FirstStepCard.tsx', 'utf8'), /\(!usableCode && \(!helper \|\| state\.firstStepDoneAt/);
});

test('live coaching doesn\'t promise speech stays on the phone', () => {
  for (const lang of ['en', 'es']) {
    const live = JSON.parse(readFileSync(`src/locales/${lang}/live.json`, 'utf8'));
    for (const text of [live.consent.body, live.privacy]) assert.doesNotMatch(text, /on this phone|en este teléfono/, lang);
  }
});

test('a demo opened again after days away starts over; a recent one or an empty chat stays', () => {
  const { demoIsStale } = loadModule('src/lib/demoAge.ts', {});
  const now = Date.parse('2026-11-20T12:00:00Z');
  assert.equal(demoIsStale(['2026-11-10T12:00:00Z', '2026-11-16T12:00:00Z'], now), true);
  assert.equal(demoIsStale(['2026-11-10T12:00:00Z', '2026-11-19T12:00:00Z'], now), false);
  assert.equal(demoIsStale([], now), false);
  assert.equal(demoIsStale(['not a date'], now), false);
});
