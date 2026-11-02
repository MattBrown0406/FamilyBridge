// The Plus screen after a practice's sponsorship ended and before the family is read again: premium is still true from
// the last read, but the server's dates say nothing is active, so the plans are offered again.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadModule } from './helpers/module';

const NOW = Date.parse('2026-11-01T15:05:00.000Z');

function plus(state: any, mode: 'synced' | 'demo') {
  const slots: any[] = []; let at = 0;
  const react = {
    useState: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = init; return [slots[k], (v: any) => { slots[k] = typeof v === 'function' ? v(slots[k]) : v; }]; },
    useRef: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = { current: init }; return slots[k]; },
    useEffect: () => { at++; },
  };
  const el = (type: any, props: any) => ({ type, props });
  const { default: Plus } = loadModule('app/tools/subscription.tsx', {
    '@expo/vector-icons': { Ionicons: 'I' }, 'expo-router': { Stack: { Screen: 'S' }, router: {}, useLocalSearchParams: () => ({}) },
    react, 'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' },
    'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) },
    'react-native': { ActivityIndicator: 'AI', Linking: {}, Platform: { OS: 'ios' }, Text: 'T', View: 'V' },
    '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }),
    '@/lib/dates': { dayKey: () => '', fmtDay: () => '' }, '@/lib/legal': { PRIVACY_URL: '', TERMS_URL: '' },
    '@/lib/purchases': { buy: async () => true, restore: async () => true, purchasesAvailable: true, getPackages: async () => [] },
    '@/lib/serverClock': { serverNowMs: () => NOW },
    '@/store/FamilyStore': { useFamily: () => ({ state, mode, refresh: async () => {} }) },
    '@/theme': { colors: {}, space: () => 0 },
  });
  const find = (n: any, pred: (x: any) => boolean): any => { if (!n || typeof n !== 'object') return null; if (Array.isArray(n)) { for (const x of n) { const r = find(x, pred); if (r) return r; } return null; } if (pred(n)) return n; return find(n.props?.children, pred); };
  at = 0;
  const tree = Plus();
  return { shows: (k: string) => !!find(tree, (n) => n.props?.children === k), loading: !!find(tree, (n) => n.type === 'AI') };
}

test('Plus screen: a sponsorship that ended since the last read offers the plans, not "you have Plus"', () => {
  // Read at 14:00 while the practice's sponsorship ran to 15:00 (premium true); it is 15:05 now, with no read since.
  const r = plus({ premium: true, plan: { sponsorOrg: 'Harbor', sponsorUntil: '2026-11-01T15:00:00.000Z' } }, 'synced');
  assert.equal(r.shows('active'), false, 'not "Your family has FamilyBridge Plus"');
  assert.ok(r.loading, 'the plans are loading to be offered');
});

test('Plus screen: the family\'s own subscription still shows as active, and the demo keeps its premium flag', () => {
  assert.ok(plus({ premium: true, plan: { ownUntil: '2026-12-01T00:00:00.000Z' } }, 'synced').shows('active'));
  assert.ok(plus({ premium: true }, 'demo').shows('active'), 'the demo has no dates');
  assert.equal(plus({ premium: false, plan: {} }, 'synced').shows('active'), false);
});
