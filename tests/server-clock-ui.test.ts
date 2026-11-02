// The screens read SOS expiry against the server's clock (serverClock.ts), not the phone's. A phone whose clock runs a
// day behind would otherwise count a fresh 24-hour session as 49 hours left; one that runs ahead would drop a live
// practice link from the brand and the pending-invite list.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadModule } from './helpers/module';
import * as serverClock from '../src/lib/serverClock';

const H = 3600e3;
const DEVICE = Date.parse('2026-11-01T00:00:00Z');
const careMap = loadModule('src/store/careMap.ts', { '@/lib/serverClock': serverClock });
const { familyBrand } = loadModule('src/lib/brand.ts', { './serverClock': serverClock });
const handoffs = loadModule('src/lib/handoffs.ts', {
  '@/i18n': { default: { t: (k: string) => k } }, '@/lib/errors': { friendlyError: (m: string) => m }, '@/lib/serverClock': serverClock,
});

const el = (type: any, props: any) => ({ type, props });
// t() shows the count it was given, so the hours left can be read back.
const t = (k: string, o?: any) => (o && 'count' in o ? `${k}#${o.count}` : k);
const texts = (node: any): string[] => {
  if (typeof node === 'string') return [node];
  if (!node || typeof node !== 'object') return [];
  if (Array.isArray(node)) return node.flatMap(texts);
  return texts(node.props?.children);
};
const hooks = () => {
  const slots: any[] = [];
  let at = 0;
  return {
    reset: () => (at = 0),
    react: {
      useState: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = typeof init === 'function' ? init() : init; return [slots[k], (v: any) => (slots[k] = typeof v === 'function' ? v(slots[k]) : v)]; },
      useRef: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = { current: init }; return slots[k]; },
      useEffect: () => { at++; },
    },
  };
};

/** A session the server started just now: it ends 24 hours after the server's clock, not the phone's. */
const freshSession = () => ({
  id: 'l1', familyId: 'f', orgId: 'crisis-org', status: 'active', kind: 'crisis', scopes: {}, guidance: '',
  createdAt: new Date(serverClock.serverNowMs(DEVICE)).toISOString(), expiresAt: new Date(serverClock.serverNowMs(DEVICE) + 24 * H).toISOString(),
});

test('a phone 25 h behind the server: a just-started SOS session is live, about 24 h left (SOS card)', (t2) => {
  t2.after(() => serverClock.setClockOffset(0));
  serverClock.setClockOffset(25 * H);
  const care: any = { links: [freshSession()], orgs: [{ id: 'crisis-org', name: 'Crisis' }], staff: [], handoffs: [] };
  const h = hooks();
  const { CrisisReach } = loadModule('src/components/care/CrisisReach.tsx', {
    '@expo/vector-icons': { Ionicons: 'Ionicons' }, 'expo-router': { router: { push: () => {} } },
    react: h.react, 'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'Fragment' },
    'react-i18next': { useTranslation: () => ({ t }) },
    'react-native': { ActivityIndicator: 'AI', Platform: { OS: 'ios' }, StyleSheet: { create: (s: any) => s }, Text: 'Text', View: 'View' },
    '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }),
    '@/lib/dates': { dayKey: () => '2026-11-01', fmtDay: (d: string) => d }, '@/lib/errors': { urgentSendFailure: () => 'x' },
    '@/lib/id': { uid: () => 'id' }, '@/lib/limits': { LIMITS: { message: 4000 }, limitTyped: (_a: string, b: string) => b, overLimit: () => false },
    '@/lib/purchases': { getCrisisPackage: async () => null }, '@/lib/useNow': { useNow: () => DEVICE },
    '@/components/care/HandoffReview': { HandoffReview: 'HandoffReview' }, '@/store/careMap': careMap,
    '@/store/FamilyStore': { useFamily: () => ({ mode: 'synced' }) },
    '@/store/useCare': { useCare: () => ({ care, crisisStatus: async () => ({}), buyExtraSession: async () => 'cancelled', creditPending: () => false, creditArrived: () => {}, whenCreditKnown: async () => {} }) },
    '@/theme': { colors: {}, space: () => 0 },
  });
  h.reset();
  const shown = texts(CrisisReach());
  assert.ok(shown.includes('sos.sessionOpen#24'), `about 24 hours left, not 49: ${shown.filter((s) => s.startsWith('sos.sessionOpen'))}`);
});

test('a phone 25 h behind the server: the practice screen shows the fresh session as live, about 24 h left', (t2) => {
  t2.after(() => serverClock.setClockOffset(0));
  serverClock.setClockOffset(25 * H);
  const care: any = { links: [freshSession()], orgs: [{ id: 'crisis-org', name: 'Crisis', kind: 'interventionist' }], staff: [], messages: [], tasks: [], sessions: [], access: [], handoffs: [] };
  const h = hooks();
  const { default: Screen } = loadModule('app/tools/professional/[orgId].tsx', {
    '@expo/vector-icons': { Ionicons: 'I' }, '@/store/careMap': careMap,
    'expo-router': { Stack: { Screen: 'S' }, router: { canGoBack: () => true, back: () => {}, replace: () => {} }, useLocalSearchParams: () => ({ orgId: 'crisis-org' }) },
    react: h.react, 'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' },
    'react-i18next': { useTranslation: () => ({ t }) }, 'react-native': { View: 'V' },
    '@/components/care/Segmented': { Segmented: 'Seg' }, '@/components/care/ScopeToggles': { ScopeToggles: 'ST' }, '@/components/care/TaskList': { TaskList: 'TL' }, '@/components/care/Thread': { Thread: 'TH' },
    '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }),
    '@/lib/dates': { fmtWhen: () => '', relTime: () => '' }, '@/lib/errors': { friendlyError: () => 'x' },
    '@/lib/handoffs': { familyPendingHandoffs: () => [] }, '@/lib/signals': { medianReplyHours: () => null }, '@/lib/useNow': { useNow: () => DEVICE },
    '@/store/FamilyStore': { useFamily: () => ({ member: () => undefined, me: { id: 'm1' } }) },
    '@/components/care/HandoffReview': { HandoffReview: 'HR' },
    '@/store/useCare': { useCare: () => ({ care, canDecide: true, sendMessage: async () => null, toggleTask: async () => null, canToggleTask: () => false, setScopes: async () => null, disconnect: async () => null }) },
    '@/theme': { colors: {}, space: () => 0 },
  });
  h.reset();
  const shown = texts(Screen());
  assert.ok(!shown.includes('crisisEnded'), 'not shown as ended');
  assert.ok(shown.includes('crisisBanner#24'), `about 24 hours left, not 49: ${shown.filter((s) => s.startsWith('crisisBanner'))}`);
});

test('a phone 25 h ahead of the server: a link with 20 h left still brands the app and hides the invite it covers', (t2) => {
  t2.after(() => serverClock.setClockOffset(0));
  serverClock.setClockOffset(-25 * H);
  const now = Date.now();
  const expiresAt = new Date(serverClock.serverNowMs(now) + 20 * H).toISOString(); // already past on this phone's clock
  const link = { id: 'l2', familyId: 'f', orgId: 'o', status: 'active' as const, kind: 'ongoing' as const, scopes: {} as never, guidance: '', createdAt: '2026-01-01T00:00:00Z', expiresAt };
  const org = { id: 'o', name: 'Harbor', kind: 'interventionist' as const, brandName: 'Harbor', brandPrimary: '#1F6F78' };
  const care = { orgs: [org], links: [link], staff: [], tasks: [], messages: [], sessions: [], access: [] };
  assert.equal(familyBrand(care, now)?.orgId, 'o', 'still the family brand');
  const invite = { id: 'i', kind: 'invite', status: 'pending', familyId: 'f', toOrgId: 'o', fromOrgId: 'o', createdAt: '2026-01-01T00:00:00Z' };
  assert.deepEqual(handoffs.familyPendingHandoffs([invite], [link], now), [], 'the invite is covered by the live link');
  assert.equal(careMap.isLinkLive(link, now), true);
});

test('a phone 25 h ahead of the server: a practice plan with 20 h left still reads as the paid plan', (t2) => {
  t2.after(() => serverClock.setClockOffset(0));
  serverClock.setClockOffset(-25 * H);
  const planUntil = new Date(serverClock.serverNowMs() + 20 * H).toISOString(); // already past on this phone's clock
  const pro = { org: { id: 'o', name: 'Harbor', plan: 'solo', planUntil, billingPeriod: 'monthly' }, cases: [] };
  const { PlanCard } = loadModule('src/components/pro/PlanCard.tsx', {
    'react-i18next': { useTranslation: () => ({ t }) }, 'expo-router': { router: { push: () => {} } },
    'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' }, 'react-native': { Platform: { OS: 'ios' }, Text: 'Text', View: 'View' },
    '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }), '@/lib/dates': { dayKey: () => '2026-11-01', fmtDay: (d: string) => d },
    '@/lib/serverClock': serverClock, '@/components/pro/ProNotLoaded': { ProNotLoaded: 'ProNotLoaded' }, '@/store/ProStore': { usePro: () => ({ pro }) }, '@/theme': { colors: {}, space: () => 0 },
    '@/types': { PLAN_LIMITS: { none: 3, solo: 15 }, PLAN_PRICES: { solo: { monthly: 1 } } },
  });
  const pill = (function find(n: any): any {
    if (!n || typeof n !== 'object') return null;
    if (Array.isArray(n)) { for (const x of n) { const r = find(x); if (r) return r; } return null; }
    return n.type === 'Pill' ? n.props : find(n.props?.children);
  })(PlanCard());
  assert.equal(pill?.text, 'plan.names.solo', 'not the trial');
});

// Waiting for a reply: message times are the server's. A staff phone 25 h ahead must not add 25 h to every wait.
test('a phone 25 h ahead of the server: a message sent 2 h ago reads as 2 h waiting (signals, caseload card, inbox)', (t2) => {
  t2.after(() => serverClock.setClockOffset(0));
  serverClock.setClockOffset(-25 * H);
  const device = Date.now();
  const sentAt = serverClock.serverNowMs(device) - 2 * H;
  const msg = { id: 'm', familyId: 'f', orgId: 'o', senderMemberId: 'mom', text: 'hi', at: new Date(sentAt).toISOString() };
  const dk = loadModule('src/lib/dayKeys.ts', {});
  const signals = loadModule('src/lib/signals.ts', { './serverClock': serverClock, './recoveryRows': loadModule('src/lib/recoveryRows.ts', {}), './dayKeys': dk });
  const family = { members: [], meetings: [], meetingGoals: {}, meds: [], doseLogs: [], appointments: [], expenses: [], tests: [], boundaries: [], agenda: [], wins: [], checkIns: [], chat: [], goals: [] };
  const run = (m: any) => signals.computeSignals({ family, scopes: { chat: true }, tasks: [], messages: [m], orgId: 'o', now: new Date(device) });
  assert.ok(!run(msg).some((s: any) => s.key === 'awaitingReply'), '2 h is not yet "awaiting a reply" (over 12 h)');
  const urgent = run({ ...msg, urgent: true }).find((s: any) => s.key === 'urgentMessage');
  assert.equal(urgent?.params.hours, 2, 'an urgent message waiting 2 h, not 27');

  const row = { c: { link: { id: 'l', familyId: 'f', kind: 'ongoing', scopes: { chat: true } }, family: { familyName: 'Rivera', members: [{ id: 'mom', name: 'Ana' }] } }, signals: [], status: 'ok', lovedOne: null, daysSober: null, awaitingSince: sentAt, messages: [msg] };
  const ui = {
    '@expo/vector-icons': { Ionicons: 'I' }, 'expo-router': { router: { push: () => {} } }, 'react-i18next': { useTranslation: () => ({ t }) },
    'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' }, 'react-native': { Pressable: 'P', StyleSheet: { create: (s: any) => s }, Text: 'Text', View: 'View' },
    '@/components/care/StatusPill': { STATUS_COLOR: {} }, '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }),
    '@/lib/dates': { fmtWhen: () => '', relTime: () => '' }, '@/lib/serverClock': serverClock, '@/theme': { colors: {}, radius: {}, space: () => 0 },
    '@/components/pro/ProNotLoaded': { ProNotLoaded: 'ProNotLoaded' }, '@/store/ProStore': { usePro: () => ({ pro: { meId: 's' }, staffName: () => '' }) },
  };
  const pills = (n: any): string[] => {
    if (!n || typeof n !== 'object') return [];
    if (Array.isArray(n)) return n.flatMap(pills);
    return [...(n.type === 'Pill' ? [n.props.text] : []), ...pills(n.props?.children)];
  };
  const { CaseCard } = loadModule('src/components/care/CaseCard.tsx', { ...ui, '@/components/care/signalText': { signalText: () => '' } });
  assert.ok(pills(CaseCard({ row })).includes('waitingHours#2'), `caseload card: ${pills(CaseCard({ row }))}`);
  const { default: Inbox } = loadModule('app/pro/(tabs)/inbox.tsx', {
    ...ui, '@/store/useCaseload': { useCaseload: () => ({ rows: [row] }) }, '@/components/pro/ProErrorBanner': { ProErrorBanner: 'B' },
    '@/store/careMap': { isFormerStaff: () => false },
  });
  assert.ok(pills(Inbox()).includes('waitingHours#2'), `inbox: ${pills(Inbox())}`);
});

test('a phone 25 h ahead of the server: a care message sent 5 min ago reads "5 min ago" (inbox, conversation)', (t2) => {
  t2.after(() => serverClock.setClockOffset(0));
  serverClock.setClockOffset(-25 * H);
  const sentAt = serverClock.serverNowMs() - 5 * 60e3;
  const msg = { id: 'm', familyId: 'f', orgId: 'o', senderMemberId: 'mom', text: 'hi', at: new Date(sentAt).toISOString() };
  // relTime shows the minutes between the message and the reference time it was given.
  const dates = { fmtWhen: () => '', fmtTime: () => '', relTime: (iso: string, ref: Date = new Date()) => `ago#${Math.round((ref.getTime() - Date.parse(iso)) / 60e3)}` };
  const all = (n: any): string[] => {
    if (typeof n === 'string') return [n];
    if (!n || typeof n !== 'object') return [];
    if (Array.isArray(n)) return n.flatMap(all);
    return all(n.props?.children);
  };
  const base = {
    '@expo/vector-icons': { Ionicons: 'I' }, 'expo-router': { router: { push: () => {} } }, 'react-i18next': { useTranslation: () => ({ t }) },
    'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' }, '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }),
    '@/lib/dates': dates, '@/theme': { colors: {}, radius: {}, space: () => 0 },
  };
  const row = { c: { link: { id: 'l', familyId: 'f', kind: 'ongoing', scopes: { chat: true } }, family: { familyName: 'Rivera', members: [{ id: 'mom', name: 'Ana' }] } }, signals: [], status: 'ok', awaitingSince: null, messages: [msg] };
  const { default: Inbox } = loadModule('app/pro/(tabs)/inbox.tsx', {
    ...base, 'react-native': { Pressable: 'P', View: 'View' }, '@/components/care/StatusPill': { STATUS_COLOR: {} },
    '@/lib/serverClock': serverClock, '@/components/pro/ProNotLoaded': { ProNotLoaded: 'ProNotLoaded' }, '@/store/ProStore': { usePro: () => ({ pro: { meId: 's' }, staffName: () => '' }) },
    '@/store/useCaseload': { useCaseload: () => ({ rows: [row] }) }, '@/components/pro/ProErrorBanner': { ProErrorBanner: 'B' }, '@/store/careMap': careMap,
  });
  assert.ok(all(Inbox()).includes('ago#5'), `inbox: ${all(Inbox()).filter((s) => s.startsWith('ago#'))}`);
  const h = hooks();
  const { Thread } = loadModule('src/components/care/Thread.tsx', {
    ...base, react: h.react, 'react-native': { Pressable: 'P', StyleSheet: { create: (s: any) => s }, Text: 'Text', TextInput: 'TextInput', View: 'View' },
    '@/lib/limits': { LIMITS: { message: 4000 }, limitTyped: (_a: string, b: string) => b, overLimit: () => false },
    '@/lib/moderation': { moderate: () => null }, '@/lib/refusedDraft': { restoreDraft: (_n: string, t: string) => t }, '@/store/careMap': careMap,
  });
  h.reset();
  const shown = all(Thread({ messages: [msg], mineIs: 'pro', nameOf: () => 'Ana', onSend: () => {}, placeholder: '', empty: '' }));
  assert.ok(shown.includes('ago#5'), `conversation: ${shown.filter((s) => s.startsWith('ago#'))}`);
});

test('a phone 25 h ahead of the server: a task done 5 min ago and a family message just sent read on the server clock', async (t2) => {
  t2.after(() => serverClock.setClockOffset(0));
  serverClock.setClockOffset(-25 * H);
  const dates = { dayKey: () => '2026-11-01', fmtDay: (d: string) => d, relTime: (iso: string, ref: Date = new Date()) => `ago#${Math.round((ref.getTime() - Date.parse(iso)) / 60e3)}` };
  const all = (n: any): string[] => (typeof n === 'string' ? [n] : !n || typeof n !== 'object' ? [] : Array.isArray(n) ? n.flatMap(all) : all(n.props?.children));
  const h = hooks();
  const tOpts = (k: string, o?: any) => (o && 'when' in o ? `${k}:${o.when}` : k);
  const { TaskList } = loadModule('src/components/care/TaskList.tsx', {
    '@expo/vector-icons': { Ionicons: 'I' }, react: h.react, 'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' },
    'react-i18next': { useTranslation: () => ({ t: tOpts }) }, 'react-native': { Pressable: 'P', Text: 'Text', View: 'View' },
    '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }), '@/lib/dates': dates, '@/lib/serverClock': serverClock,
    '@/theme': { colors: {}, space: () => 0 }, '@/components/ChoicePressable': { ChoicePressable: 'CP' },
  });
  const doneAt = new Date(serverClock.serverNowMs() - 5 * 60e3).toISOString();
  h.reset();
  const shown = all(TaskList({ tasks: [{ id: 'k', familyId: 'f', orgId: 'o', title: 'Call', createdAt: doneAt, doneAt }], assigneeName: () => '', doneByName: () => 'Ana', canToggle: () => true, onToggle: () => {}, empty: '' }));
  assert.ok(shown.includes('doneBy:ago#5'), `task: ${shown.filter((s) => s.startsWith('doneBy'))}`);

  // The family's own message, put on screen before the server answers, is stamped on the server's clock too.
  let state: any = { familyId: 'f', members: [], care: { orgs: [], links: [], staff: [], tasks: [], messages: [], sessions: [], access: [] } };
  const care = loadModule('src/store/useCare.ts', {
    react: { useCallback: (f: any) => f }, '@/i18n': { t: (s: string) => s }, '@/lib/errors': { friendlyError: (s: string) => s }, '@/lib/id': { uid: () => 'id' },
    '@/lib/scores': { canManageFamily: () => true }, '@/lib/supabase': { supabase: null }, '@/store/careMap': careMap,
    '@/lib/purchases': { buyCrisisSession: async () => false, getCrisisPackage: async () => null },
    '@/store/FamilyStore': { useFamily: () => ({ state, me: { id: 'm1' }, mode: 'demo', update: (fn: any) => { state = fn(state); }, save: async (fn: any) => { state = fn(state); return null; }, refresh: async () => {}, poll: async () => {} }) },
  }).useCare();
  await care.sendMessage('o', 'hello');
  const at = Date.parse(state.care.messages[0].at);
  assert.ok(Math.abs(at - serverClock.serverNowMs()) < 5000, `stamped ${state.care.messages[0].at}, server now ${new Date(serverClock.serverNowMs()).toISOString()}`);
});
