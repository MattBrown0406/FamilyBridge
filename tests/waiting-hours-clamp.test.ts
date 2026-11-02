// "Waiting -1h": a message stamped a few seconds ahead of the estimated server clock has waited 0 hours, never -1
// (signals, caseload card, inbox).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadModule } from './helpers/module';
import * as serverClock from '../src/lib/serverClock';

const el = (type: any, props: any) => ({ type, props });
const t = (k: string, o?: any) => (o && 'count' in o ? `${k}#${o.count}` : k);
const pills = (n: any): string[] => (!n || typeof n !== 'object' ? [] : Array.isArray(n) ? n.flatMap(pills) : [...(n.type === 'Pill' ? [n.props.text] : []), ...pills(n.props?.children)]);

const device = Date.now();
const sentAt = serverClock.serverNowMs(device) + 5000;
const msg = { id: 'm', familyId: 'f', orgId: 'o', senderMemberId: 'mom', text: 'hi', at: new Date(sentAt).toISOString(), urgent: true };

test('signals: an urgent message a few seconds ahead of the server clock has waited 0 hours', () => {
  const signals = loadModule('src/lib/signals.ts', { './serverClock': serverClock, './recoveryRows': loadModule('src/lib/recoveryRows.ts', {}), './dayKeys': loadModule('src/lib/dayKeys.ts', {}) });
  const family = { members: [], meetings: [], meetingGoals: {}, meds: [], doseLogs: [], appointments: [], expenses: [], tests: [], boundaries: [], agenda: [], wins: [], checkIns: [], chat: [], goals: [] };
  const urgent = signals.computeSignals({ family, scopes: { chat: true }, tasks: [], messages: [msg], orgId: 'o', now: new Date(device) }).find((s: any) => s.key === 'urgentMessage');
  assert.equal(urgent?.params.hours, 0, 'signals');
});

const row = { c: { link: { id: 'l', familyId: 'f', kind: 'ongoing' }, family: { familyName: 'Rivera', members: [{ id: 'mom', name: 'Ana' }] } }, signals: [], status: 'ok', lovedOne: null, daysSober: null, awaitingSince: sentAt, messages: [msg] };
const ui = {
    '@expo/vector-icons': { Ionicons: 'I' }, 'expo-router': { router: { push: () => {} } }, 'react-i18next': { useTranslation: () => ({ t }) },
    'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' }, 'react-native': { Pressable: 'P', StyleSheet: { create: (s: any) => s }, Text: 'Text', View: 'View' },
    '@/components/care/StatusPill': { STATUS_COLOR: {} }, '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }),
    '@/lib/dates': { fmtWhen: () => '', relTime: () => '' }, '@/lib/serverClock': serverClock, '@/theme': { colors: {}, radius: {}, space: () => 0 },
    '@/components/pro/ProNotLoaded': { ProNotLoaded: 'ProNotLoaded' }, '@/store/ProStore': { usePro: () => ({ pro: { meId: 's' }, staffName: () => '' }) },
  };

test('caseload card: waiting 0 hours, not -1', () => {
  const { CaseCard } = loadModule('src/components/care/CaseCard.tsx', { ...ui, '@/components/care/signalText': { signalText: () => '' } });
  assert.ok(pills(CaseCard({ row })).includes('waitingHours#0'), `caseload card: ${pills(CaseCard({ row }))}`);
});

test('inbox: waiting 0 hours, not -1', () => {
  const { default: Inbox } = loadModule('app/pro/(tabs)/inbox.tsx', {
    ...ui, '@/store/useCaseload': { useCaseload: () => ({ rows: [row] }) }, '@/components/pro/ProErrorBanner': { ProErrorBanner: 'B' },
    '@/store/careMap': { isFormerStaff: () => false },
  });
  assert.ok(pills(Inbox()).includes('waitingHours#0'), `inbox: ${pills(Inbox())}`);
});
