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
  const findBy = (node: any, hit: (props: any) => boolean): any => {
    if (!node || typeof node !== 'object') return null;
    if (Array.isArray(node)) { for (const n of node) { const r = findBy(n, hit); if (r) return r; } return null; }
    if (node.props && hit(node.props)) return node.props;
    return findBy(node.props?.children, hit);
  };
  const find = (node: any, title: string): any => findBy(node, (p) => p.title === title);
  const texts = (node: any): string[] => {
    if (typeof node === 'string') return [node];
    if (!node || typeof node !== 'object') return [];
    if (Array.isArray(node)) return node.flatMap(texts);
    return texts(node.props?.children);
  };
  render();
  return { render, find, findBy, shows: (key: string) => texts(render()).includes(key) };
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

test('round 37 B1: a retried urgent message keeps its id (one row, one alert); an edited text gets a new one', async () => {
  const care: any = { links: [{ id: 'l1', orgId: 'o1', status: 'active', kind: 'ongoing', scopes: {} }], orgs: [{ id: 'o1', name: 'P' }], staff: [], handoffs: [] };
  const sent: { text: string; id: string }[] = [];
  let fail = true;
  const r = mountReach(care, {
    sendUrgent: async (_org: string, text: string, id: string) => {
      sent.push({ text, id });
      // The 20-second timeout: the insert may well have landed, the answer never came.
      if (fail) throw new Error('timeout');
      return true;
    },
  });
  const open = () => r.find(r.render(), 'sos.messageLead').onPress();
  const send = async () => { await r.find(r.render(), 'sos.sendUrgent').onPress(); for (let i = 0; i < 3; i++) await tick(); };
  const type = (v: string) => r.findBy(r.render(), (p) => p.accessibilityLabel === 'sos.messageLabel').onChangeText(v);
  open();
  await send();
  assert.ok(r.shows('crisis:sos.sendFailed'));
  await send();
  assert.equal(sent.length, 2);
  assert.ok(sent[0].id, 'sent with an id');
  assert.equal(sent[1].id, sent[0].id, 'the retry is the same message');
  // Edited before retrying: a different message, so a new id.
  type('He took pills');
  await send();
  assert.notEqual(sent[2].id, sent[0].id);
  fail = false;
  await send();
  assert.equal(sent[3].id, sent[2].id, 'the retry of the edited text keeps its id');
  assert.ok(r.shows('sos.sent'));
});

test('round 37: the SOS card hands its invite review the quiet read; the review passes it on and stays decided', async () => {
  const care: any = {
    links: [{ id: 'link-9', orgId: 'crisis-org', status: 'active', kind: 'crisis', expiresAt: FUTURE, scopes: {} }],
    orgs: [], staff: [],
    handoffs: [{ id: 'h1', kind: 'invite', status: 'pending', toOrgId: 'crisis-org', toOrgName: 'C', toOrgKind: 'interventionist' }],
  };
  const r = mountReach(care, {});
  const review = r.findBy(r.render(), (p) => p.h?.id === 'h1');
  assert.equal(review?.quietRead, true);

  const slots: any[] = [];
  let at = 0;
  const react = { useState: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = init; return [slots[k], (v: any) => (slots[k] = typeof v === 'function' ? v(slots[k]) : v)]; } };
  const el = (type: any, props: any) => ({ type, props });
  const calls: any[] = [];
  const { HandoffReview } = loadModule('src/components/care/HandoffReview.tsx', {
    '@expo/vector-icons': { Ionicons: 'Ionicons' }, 'expo-router': { router: { push: () => {} } },
    react, 'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'Fragment' },
    'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) },
    'react-native': { Pressable: 'Pressable', View: 'View' },
    '@/components/care/ScopeToggles': { ScopeToggles: 'ScopeToggles' },
    '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }),
    '@/store/useCare': { useCare: () => ({ care, canDecide: true, defaultScopes: {}, decideHandoff: async (...a: any[]) => { calls.push(a); return null; } }) },
    '@/theme': { colors: {}, radius: {}, space: () => 0 },
  });
  const render = () => { at = 0; return HandoffReview({ ...review }); };
  await r.findBy(render(), (p) => p.title === 'invite.accept').onPress();
  assert.equal(calls[0][3], true, 'decideHandoff gets the quiet read');
});

test('round 38: the invite review is busy until the read after the decision ends, then works again if still pending', async () => {
  const care: any = { links: [], orgs: [], staff: [], handoffs: [] };
  const h = { id: 'h1', kind: 'invite', status: 'pending', toOrgId: 'crisis-org', toOrgName: 'C', toOrgKind: 'interventionist' };
  const slots: any[] = [];
  let at = 0;
  const react = { useState: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = init; return [slots[k], (v: any) => (slots[k] = typeof v === 'function' ? v(slots[k]) : v)]; } };
  const el = (type: any, props: any) => ({ type, props });
  let finishRead!: () => void;
  const { HandoffReview } = loadModule('src/components/care/HandoffReview.tsx', {
    '@expo/vector-icons': { Ionicons: 'Ionicons' }, 'expo-router': { router: { push: () => {} } },
    react, 'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'Fragment' },
    'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) },
    'react-native': { Pressable: 'Pressable', View: 'View' },
    '@/components/care/ScopeToggles': { ScopeToggles: 'ScopeToggles' },
    '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }),
    // decideHandoff resolves once the read after the decision has ended (here: it failed, the card is still pending).
    '@/store/useCare': { useCare: () => ({ care, canDecide: true, defaultScopes: {}, decideHandoff: () => new Promise((res) => { finishRead = () => res(null); }) }) },
    '@/theme': { colors: {}, radius: {}, space: () => 0 },
  });
  const r = mountReach(care, {});
  const render = () => { at = 0; return HandoffReview({ h, quietRead: true }); };
  const accept = () => r.findBy(render(), (p) => p.title === 'invite.accept' || p.title === 'common:actions.oneMoment');
  const pressed = accept().onPress();
  assert.equal(accept().disabled, true, 'busy while the decision and its read run');
  finishRead();
  await pressed;
  assert.equal(accept().disabled, false, 'never stuck disabled');
});

test('round 38: the quiet read brings the session in before the org lookup fails: the note never shows after it ends', async () => {
  const care: any = { links: [], orgs: [], staff: [], handoffs: [] };
  let r: any;
  r = mountReach(care, { startCrisis: async () => {
    care.links = [{ id: 'link-9', orgId: 'crisis-org', status: 'active', kind: 'crisis', expiresAt: FUTURE, scopes: {} }];
    r.render(); // the read put the link on screen before the lookup came back
    await tick();
    return { started: true };
  } });
  await r.find(r.render(), 'sos.founderButton').onPress();
  for (let i = 0; i < 5; i++) await tick();
  assert.ok(r.shows('sos.sessionOpen'));
  care.links = []; // the session ends while this screen is still mounted
  r.render();
  assert.ok(!r.shows('sos.startedOffline'));
});
