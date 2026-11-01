import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import i18next from 'i18next';
import { loadModule } from './helpers/module';

// Round 48: a positive test with no substances recorded read "Positive drug test in the last 2 weeks ()".
const NS = ['pro', 'tests', 'appointments', 'common'];
const resources = Object.fromEntries(['en', 'es'].map((l) => [l, Object.fromEntries(NS.map((ns) => [ns, JSON.parse(readFileSync(`src/locales/${l}/${ns}.json`, 'utf8'))]))]));
const tIn = (lng: string) => {
  const i = i18next.createInstance();
  void i.init({ resources, lng, ns: NS, defaultNS: 'pro', initAsync: false, interpolation: { escapeValue: false } });
  return i.getFixedT(lng, 'pro');
};
const dayKeys = loadModule('src/lib/dayKeys.ts', {});
const signals = loadModule('src/lib/signals.ts', { './dayKeys': dayKeys, './recoveryRows': loadModule('src/lib/recoveryRows.ts', {}) });
const json = (l: string, ns: string) => JSON.parse(readFileSync(`src/locales/${l}/${ns}.json`, 'utf8'));
const labels = loadModule('src/lib/labels.ts', Object.fromEntries(['en', 'es'].flatMap((l) => ['appointments', 'auth', 'common'].map((ns) => [`@/locales/${l}/${ns}.json`, json(l, ns)]))));
const { signalText } = loadModule('src/components/care/signalText.ts', { '@/lib/labels': labels });

const NOW = new Date(2026, 10, 2, 12);
const family = (substances: string[][]): any => ({
  members: [{ id: 'j', name: 'J', role: 'recovery' }], appointments: [], meetings: [], meetingGoals: {}, medications: [], doseLogs: [], checkIns: [], financeRequests: [], boundaries: [], wins: [], chat: [], insights: [],
  drugTests: substances.map((s, i) => ({ id: `t${i}`, memberId: 'j', day: dayKeys.dayKey(dayKeys.addDays(NOW, -1 - i)), kind: 'urine', source: 'program', result: 'positive', substances: s, observed: true, createdAt: '' })),
});
const positive = (f: any) => signals.computeSignals({ family: f, scopes: { tests: true }, tasks: [], messages: [], orgId: 'o', now: NOW }).find((x: any) => x.key === 'positiveTest');

test('round 48: a positive test with no substances recorded reads without "()", in English and Spanish', () => {
  const one = positive(family([[]]));
  assert.ok(!('substances' in one.params), 'no empty substances');
  assert.equal(signalText(tIn('en'), one), 'Positive drug test in the last 2 weeks');
  assert.equal(signalText(tIn('es'), one), 'Prueba de drogas positiva en las últimas 2 semanas');
  const two = positive(family([[], []]));
  assert.equal(signalText(tIn('en'), two), '2 positive drug tests in the last 2 weeks');
  assert.equal(signalText(tIn('es'), two), '2 pruebas de drogas positivas en las últimas 2 semanas');
});

test('round 48: with substances recorded, they are named in the reader\'s language as before', () => {
  const x = positive(family([['fentanyl'], []]));
  assert.equal(x.params.substances, 'fentanyl');
  assert.match(signalText(tIn('en'), x), /^2 positive drug tests in the last 2 weeks \(.+\)$/);
  assert.ok(!signalText(tIn('en'), x).includes('()'));
});
