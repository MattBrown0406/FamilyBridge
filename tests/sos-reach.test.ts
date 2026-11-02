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
    '@/store/careMap': { isLinkLive: (l: any) => l.status === 'active' },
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
    '@/store/careMap': { isLinkLive: (l: any) => l.status === 'active' },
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

test('round 38: a retry to practice A after trying practice B keeps A\'s id (A is alerted once)', async () => {
  const care: any = { links: [{ id: 'l1', orgId: 'oA', status: 'active', kind: 'ongoing', scopes: {} }, { id: 'l2', orgId: 'oB', status: 'active', kind: 'ongoing', scopes: {} }], orgs: [{ id: 'oA', name: 'A' }, { id: 'oB', name: 'B' }], staff: [], handoffs: [] };
  const sent: { org: string; id: string }[] = [];
  let fail = true;
  const r = mountReach(care, { sendUrgent: async (org: string, _t: string, id: string) => { sent.push({ org, id }); if (fail) throw new Error('timeout'); return true; } });
  const leads = (node: any, acc: any[] = []): any[] => {
    if (!node || typeof node !== 'object') return acc;
    if (Array.isArray(node)) { node.forEach((n) => leads(n, acc)); return acc; }
    if (node.props?.title === 'sos.messageLead') acc.push(node.props);
    leads(node.props?.children, acc);
    return acc;
  };
  const send = async () => { await r.find(r.render(), 'sos.sendUrgent').onPress(); for (let i = 0; i < 3; i++) await tick(); };
  const cancel = () => r.find(r.render(), 'common:actions.cancel').onPress();
  leads(r.render())[0].onPress(); await send(); cancel(); // A (timed out; it may have landed)
  leads(r.render())[1].onPress(); await send(); cancel(); // B
  leads(r.render())[0].onPress(); await send(); cancel(); // A again
  const a = sent.filter((x) => x.org === 'oA');
  const b = sent.filter((x) => x.org === 'oB');
  assert.equal(a.length, 2);
  assert.equal(a[1].id, a[0].id, 'the retry to A keeps its id');
  assert.notEqual(b[0].id, a[0].id);
  // A goes through: only A's entry is cleared, B's retry keeps B's id.
  fail = false;
  leads(r.render())[0].onPress(); await send();
  assert.equal(sent.at(-1)!.id, a[0].id);
  leads(r.render())[0].onPress(); await send(); // the lead buttons left: B's
  assert.equal(sent.at(-1)!.org, 'oB');
  assert.equal(sent.at(-1)!.id, b[0].id, 'B keeps its id');
});

test('round 84: a family without Plus that holds a bought session starts it when the setting needs Plus', async () => {
  const care: any = { links: [], orgs: [], staff: [], handoffs: [] };
  let started = 0;
  const r = mountReach(care, {
    crisisStatus: async () => ({ configured: true, requiresPlus: true, premium: false, includedRemaining: 0, credits: 1 }),
    startCrisis: async () => { started++; return { orgId: 'crisis-org' }; },
  });
  for (let i = 0; i < 3; i++) await tick();
  await r.find(r.render(), 'sos.founderButton').onPress();
  for (let i = 0; i < 5; i++) await tick();
  assert.equal(started, 1, 'the press spends the credit (the server allows it)');
  assert.deepEqual(care.opened, ['crisis-org']);
  assert.equal(r.shows('sos.plusNeeded'), false);

  // No credit: the server decides (round 85), and its plus-required answer shows the Plus note; nothing opens.
  const none: any = { links: [], orgs: [], staff: [], handoffs: [] };
  const n = mountReach(none, {
    crisisStatus: async () => ({ configured: true, requiresPlus: true, premium: false, includedRemaining: 1, credits: 0 }),
    startCrisis: async () => ({ error: 'plus-required' }),
  });
  for (let i = 0; i < 3; i++) await tick();
  await n.find(n.render(), 'sos.founderButton').onPress();
  for (let i = 0; i < 5; i++) await tick();
  assert.equal(none.opened, undefined);
  assert.ok(n.shows('sos.plusNeeded'));
});

// Round 85: once the credit is spent on a live session, credits read 0; the server (60p) still gives the live link back.
test('round 85: a second start in a family without Plus asks the server, which gives the live session back', async () => {
  // The same person, after a start whose link was lost to a dropped connection.
  const care: any = { links: [], orgs: [], staff: [], handoffs: [] };
  let credits = 1; let calls = 0;
  const r = mountReach(care, {
    crisisStatus: async () => ({ configured: true, requiresPlus: true, premium: false, includedRemaining: 0, credits }),
    startCrisis: async () => { calls++; const first = credits > 0; credits = 0; return first ? { started: true } : { orgId: 'crisis-org' }; },
  });
  for (let i = 0; i < 3; i++) await tick();
  await r.find(r.render(), 'sos.founderButton').onPress();
  for (let i = 0; i < 5; i++) await tick();
  await r.find(r.render(), 'sos.founderButton').onPress();
  for (let i = 0; i < 5; i++) await tick();
  assert.equal(calls, 2, 'the second press asks the server');
  assert.deepEqual(care.opened, ['crisis-org'], 'the live session opens');
});

test('round 85: no credit and no Plus: the Plus offer comes first, with a quiet way to open a session already started', async () => {
  const status = async () => ({ configured: true, requiresPlus: true, premium: false, includedRemaining: 0, credits: 0 });
  // Another member's session is live: the quiet button opens it.
  const care: any = { links: [], orgs: [], staff: [], handoffs: [] };
  const r = mountReach(care, { crisisStatus: status, startCrisis: async () => ({ orgId: 'crisis-org' }) });
  for (let i = 0; i < 3; i++) await tick();
  const tree = r.render();
  assert.equal(r.find(tree, 'sos.founderButton'), null, 'no primary Start');
  assert.ok(r.shows('sos.plusNeeded'));
  assert.ok(r.find(tree, 'sos.seePlus'), 'the Plus offer');
  const quiet = r.find(tree, 'sos.openStarted');
  assert.ok(quiet && quiet.kind === 'ghost' && quiet.small, 'a quiet secondary button');
  await quiet.onPress();
  for (let i = 0; i < 5; i++) await tick();
  assert.deepEqual(care.opened, ['crisis-org']);

  // No session: the server says Plus is needed, and the card stays on the Plus offer.
  const none: any = { links: [], orgs: [], staff: [], handoffs: [] };
  let asked = 0;
  const n = mountReach(none, { crisisStatus: status, startCrisis: async () => { asked++; return { error: 'plus-required' }; } });
  for (let i = 0; i < 3; i++) await tick();
  await n.find(n.render(), 'sos.openStarted').onPress();
  for (let i = 0; i < 5; i++) await tick();
  assert.equal(asked, 1);
  assert.equal(none.opened, undefined);
  assert.ok(n.shows('sos.plusNeeded') && n.find(n.render(), 'sos.seePlus'));
  assert.equal(n.find(n.render(), 'sos.founderButton'), null);
  const { readFileSync } = await import('node:fs');
  const want: Record<string, string> = { en: 'Session already started? Open it', es: '¿Ya empezó la sesión? Ábrela' };
  for (const l of ['en', 'es']) assert.equal(JSON.parse(readFileSync(`src/locales/${l}/crisis.json`, 'utf8')).sos.openStarted, want[l]);
});

test('round 85: crisis_line_status says a session is live: Start, not the Plus card, and it opens that session', async () => {
  const care: any = { links: [], orgs: [], staff: [], handoffs: [] };
  let calls = 0;
  const r = mountReach(care, {
    crisisStatus: async () => ({ configured: true, requiresPlus: true, premium: false, includedRemaining: 0, credits: 0, live: true }),
    startCrisis: async () => { calls++; return { orgId: 'crisis-org' }; },
  });
  for (let i = 0; i < 3; i++) await tick();
  const tree = r.render();
  assert.equal(r.shows('sos.plusNeeded'), false, 'no Plus-only panel');
  assert.equal(r.find(tree, 'sos.openStarted'), null);
  assert.equal(r.shows('sos.includedNote'), false, 'no included-session note for a session already running');
  await r.find(tree, 'sos.founderButton').onPress();
  for (let i = 0; i < 5; i++) await tick();
  assert.equal(calls, 1);
  assert.deepEqual(care.opened, ['crisis-org']);
  // live false (or missing, an older server): the Plus card with its quiet fallback, as before.
  const old = mountReach({ links: [], orgs: [], staff: [], handoffs: [] }, {
    crisisStatus: async () => ({ configured: true, requiresPlus: true, premium: false, includedRemaining: 0, credits: 0, live: false }),
    startCrisis: async () => ({ error: 'plus-required' }),
  });
  for (let i = 0; i < 3; i++) await tick();
  assert.ok(old.shows('sos.plusNeeded') && old.find(old.render(), 'sos.openStarted'));
  assert.equal(old.find(old.render(), 'sos.founderButton'), null);
});

test('round 85: SOS status for someone no longer in the family says so, with no Start and no purchase', async () => {
  const care: any = { links: [], orgs: [], staff: [], handoffs: [] };
  let started = 0;
  const r = mountReach(care, {
    crisisStatus: async () => ({ configured: false, requiresPlus: false, premium: false, includedRemaining: 0, credits: 0, live: false, error: 'not-in-family' }),
    startCrisis: async () => { started++; return { orgId: 'x' }; },
    buyExtraSession: async () => { started++; return 'ok'; },
  });
  for (let i = 0; i < 3; i++) await tick();
  const tree = r.render();
  assert.ok(r.shows('common:errors.notInFamily'));
  assert.equal(r.shows('sos.notConfigured'), false, 'not "not set up yet"');
  assert.equal(r.find(tree, 'sos.founderButton'), null, 'no Start');
  assert.equal(r.findBy(tree, (p) => p.icon === 'card' || p.icon === 'star' || p.title === 'sos.openStarted'), null, 'no purchase or Plus');
  assert.equal(started, 0);
});
