// Drives the real CrisisReach (transpiled) with a small hook runner and a useCare double, for what the SOS card says
// and sends when the connection drops mid-way.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadModule, tick } from './helpers/module';
import * as careMap from '../src/store/careMap';

const FUTURE = '2099-01-01T00:00:00.000Z';

function mountReach(care: any, actions: Record<string, any>) {
  const slots: any[] = [];
  let at = 0;
  let effects: (() => void)[] = [];
  const same = (a: any[], b: any[]) => a && b && a.length === b.length && a.every((v, i) => Object.is(v, b[i]));
  const react = {
    useState: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = typeof init === 'function' ? init() : init; return [slots[k], (v: any) => (slots[k] = typeof v === 'function' ? v(slots[k]) : v)]; },
    useRef: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = { current: init }; return slots[k]; },
    useEffect: (fn: any, deps: any[]) => { const k = at++; if (!slots[k] || !same(slots[k].deps, deps)) effects.push(() => { slots[k]?.cleanup?.(); slots[k] = { deps, cleanup: fn() }; }); },
  };
  const el = (type: any, props: any) => ({ type, props });
  let ids = 0;
  const { CrisisReach } = loadModule('src/components/care/CrisisReach.tsx', {
    '@expo/vector-icons': { Ionicons: 'Ionicons' },
    'expo-router': { router: { push: (to: any) => (care.opened ??= []).push(to.params.orgId) } },
    react, 'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'Fragment' },
    'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) },
    'react-native': { ActivityIndicator: 'AI', StyleSheet: { create: (s: any) => s }, Text: 'Text', View: 'View' },
    '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }),
    '@/lib/dates': { dayKey: () => '2026-11-01', fmtDay: (d: string) => d },
    '@/lib/errors': { urgentSendFailure: () => 'crisis:sos.sendFailed' },
    '@/lib/id': { uid: () => `msg-${++ids}` },
    '@/lib/limits': { LIMITS: { message: 4000 }, limitTyped: (_a: string, b: string) => b, overLimit: () => false },
    '@/lib/purchases': { getCrisisPackage: async () => null },
    '@/lib/useNow': { useNow: () => Date.parse('2026-11-01T00:00:00Z') },
    '@/components/care/HandoffReview': { HandoffReview: 'HandoffReview' },
    '@/store/careMap': careMap,
    '@/store/FamilyStore': { useFamily: () => ({ mode: 'synced' }) },
    '@/store/useCare': { useCare: () => ({ care, crisisStatus: async () => ({ configured: true, requiresPlus: false, premium: true, includedRemaining: 1, credits: 0 }), buyExtraSession: async () => 'cancelled', creditPending: () => false, creditArrived: () => {}, ...actions }) },
    '@/theme': { colors: {}, space: () => 0 },
  });
  const render = () => { at = 0; const tree = CrisisReach(); const run = effects; effects = []; run.forEach((f) => f()); return tree; };
  const find = (node: any, title: string): any => {
    if (!node || typeof node !== 'object') return null;
    if (Array.isArray(node)) { for (const n of node) { const r = find(n, title); if (r) return r; } return null; }
    if (node.props?.title === title) return node.props;
    return find(node.props?.children, title);
  };
  const texts = (node: any): string[] => {
    if (typeof node === 'string') return [node];
    if (!node || typeof node !== 'object') return [];
    if (Array.isArray(node)) return node.flatMap(texts);
    return texts(node.props?.children);
  };
  render();
  return { render, find, shows: (key: string) => texts(render()).includes(key) };
}

test('round 37 A1: a crisis session that started but could not be opened says so (no error), then shows as open', async () => {
  const care: any = { links: [], orgs: [], staff: [], handoffs: [] };
  const r = mountReach(care, { startCrisis: async () => ({ started: true }) });
  await r.find(r.render(), 'sos.founderButton').onPress();
  for (let i = 0; i < 5; i++) await tick();
  assert.ok(r.shows('sos.startedOffline'), 'says the session started and opens once back online');
  assert.ok(!r.shows('sos.error'), 'not "couldn\'t start the session"');
  // The reconnect read brings the link in: the card switches to the open session.
  care.links = [{ id: 'link-9', orgId: 'crisis-org', status: 'active', kind: 'crisis', expiresAt: FUTURE, scopes: {} }];
  assert.ok(r.shows('sos.sessionOpen'));
  assert.ok(r.find(r.render(), 'sos.openConversation'));
  // When that session later ends, the old note doesn't come back.
  care.links = [];
  r.render();
  assert.ok(!r.shows('sos.startedOffline'));
  assert.ok(r.find(r.render(), 'sos.founderButton'));
});
