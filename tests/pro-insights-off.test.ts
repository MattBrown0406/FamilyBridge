// A family that turned Family Insights off: the practice sees that it's off, not an old copy or "none yet".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadModule } from './helpers/module';
import { miniReact, nodes, texts } from './helpers/miniReact';
import * as accessLog from '../src/lib/accessLog';
import { ALL_ON } from './helpers/familyFile';

const d = { stage: 'pre', headline: 'A stale headline', window: { state: 'closed', confidence: 'low', why: '', signals: [], move: '' }, messengers: [], drift: [] };

function shown(family: any, scopes: any = ALL_ON) {
  const m = miniReact();
  const { ProInsights } = loadModule('src/components/pro/ProInsights.tsx', {
    '@expo/vector-icons': { Ionicons: 'I' }, react: m.react, 'react/jsx-runtime': { jsx: m.jsx, jsxs: m.jsx, Fragment: 'F' },
    'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) }, 'react-native': { View: 'V' },
    '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }), '@/lib/accessLog': accessLog, '@/lib/dates': { dayKey: () => '', fmtDay: () => '', relTime: () => '' },
    '@/lib/serverClock': { serverNowMs: () => 0 }, '@/theme': { colors: {}, space: () => 0, textColor: (c: string) => c },
  });
  const row: any = { lovedOne: { name: 'Sam' }, c: { link: { scopes }, family: { members: [], letters: [], ...family } } };
  return texts(nodes(m.render(() => ProInsights({ row })))[0]);
}

test('Insights off: says so, and a copy still on screen is not shown', () => {
  const out = shown({ insightsEnabled: false, insights: [{ createdAt: '2026-10-01T00:00:00Z', data: d }] });
  assert.ok(out.includes('insightsTurnedOff'));
  assert.ok(!out.includes('A stale headline'));
  assert.ok(out.includes('lettersTitle'), 'shared letters are separate and stay');
});

test('Insights on: shows them; no rows yet says none yet; a scope off is still the lock card', () => {
  assert.ok(shown({ insightsEnabled: true, insights: [{ createdAt: '2026-10-01T00:00:00Z', data: d }] }).includes('A stale headline'));
  assert.ok(shown({ insightsEnabled: true, insights: [] }).includes('insightsNone'));
  assert.ok(shown({ insightsEnabled: false }, { ...ALL_ON, chat: false }).includes('insightsNotShared'));
});
