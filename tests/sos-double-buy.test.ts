// Round 2 of the year-end audit: a read failing right after a paid SOS session must not offer a second $399 charge.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadModule } from './helpers/module';
import { miniReact, nodes, texts } from './helpers/miniReact';
import * as careMap from '../src/store/careMap';
const flush = async () => { for (let i = 0; i < 8; i++) await new Promise((r) => setImmediate(r)); };
test('SOS: paid, the credit seen, the next status read fails: no second purchase on offer', async () => {
  const m = miniReact();
  const care = { links: [], orgs: [], staff: [], tasks: [], messages: [], sessions: [], access: [], handoffs: [] };
  let n = 0;
  const crisisStatus = async () => { n++; if (n >= 2) throw new Error('offline'); return { configured: true, requiresPlus: false, premium: true, includedRemaining: 0, credits: 0 }; };
  let buys = 0;
  const pending = new Set(['x']);
  const { CrisisReach } = loadModule('src/components/care/CrisisReach.tsx', {
    '@expo/vector-icons': { Ionicons: 'I' }, 'expo-router': { router: { push: () => {} } }, react: m.react, 'react/jsx-runtime': { jsx: m.jsx, jsxs: m.jsx, Fragment: 'F' },
    'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) }, 'react-native': { ActivityIndicator: 'AI', Platform: { OS: 'ios' }, StyleSheet: { create: (s: any) => s }, Text: 'Text', View: 'View' },
    '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }), '@/lib/dates': { dayKey: () => '', fmtDay: () => '' }, '@/lib/errors': { urgentSendFailure: () => '' }, '@/lib/id': { uid: () => 'id' },
    '@/lib/limits': { LIMITS: { message: 4000 }, limitTyped: (_a: string, b: string) => b, overLimit: () => false },
    '@/lib/purchases': { getCrisisPackage: async () => ({ product: { priceString: '$399' } }) }, '@/lib/useNow': { useNow: () => Date.now() },
    '@/components/care/HandoffReview': { HandoffReview: 'HR' }, '@/store/careMap': careMap, '@/store/FamilyStore': { useFamily: () => ({ mode: 'synced' }) },
    '@/store/useCare': { useCare: () => ({ care, crisisStatus, sendUrgent: async () => true, startCrisis: async () => ({ orgId: 'o' }), buyExtraSession: async () => { buys++; return 'ok'; }, creditPending: () => false, creditArrived: () => {}, whenCreditKnown: async () => {} }) },
    '@/theme': { colors: {}, space: () => 0 },
  });
  const view = () => m.render(() => CrisisReach());
  view(); await flush();
  const buy = nodes(view()).find((x: any) => x.props?.title === 'sos.buyButton');
  assert.ok(buy, 'buy shown');
  await buy.props.onPress(); await flush();
  // $399 was paid and the credit is on the server: the screen says the read failed and offers to start, never to buy.
  assert.equal(buys, 1);
  assert.ok(texts(view()).includes('sos.error'));
  assert.equal(nodes(view()).find((x: any) => x.props?.title === 'sos.buyButton'), undefined);
  assert.ok(nodes(view()).find((x: any) => x.props?.title === 'sos.founderButton'));
});
