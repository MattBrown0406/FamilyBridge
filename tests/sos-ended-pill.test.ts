// The practice screen keeps an SOS session that ran out on screen (read-only). Its pill says the session ended,
// not a green "Connected"; a live link still says Connected.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadModule } from './helpers/module';
import * as serverClock from '../src/lib/serverClock';

const NOW = Date.parse('2026-11-01T12:00:00Z');
const careMap = loadModule('src/store/careMap.ts', { '@/lib/serverClock': serverClock });
const el = (type: any, props: any) => ({ type, props });
const all = (n: any): any[] => (!n || typeof n !== 'object' ? [] : Array.isArray(n) ? n.flatMap(all) : [n, ...all(n.props?.children)]);

function pills(link: any) {
  const slots: any[] = []; let at = 0;
  const react = {
    useState: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = init; return [slots[k], (v: any) => (slots[k] = typeof v === 'function' ? v(slots[k]) : v)]; },
    useRef: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = { current: init }; return slots[k]; },
  };
  const care: any = { links: [link], orgs: [{ id: 'crisis-org', name: 'Crisis', kind: 'interventionist' }], staff: [], messages: [], tasks: [], sessions: [], access: [], handoffs: [] };
  const { default: Screen } = loadModule('app/tools/professional/[orgId].tsx', {
    '@expo/vector-icons': { Ionicons: 'I' }, '@/store/careMap': careMap,
    'expo-router': { Stack: { Screen: 'S' }, router: { canGoBack: () => true, back: () => {}, replace: () => {} }, useLocalSearchParams: () => ({ orgId: 'crisis-org' }) },
    react, 'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' }, 'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) }, 'react-native': { View: 'V' },
    '@/components/care/Segmented': { Segmented: 'Seg' }, '@/components/care/ScopeToggles': { ScopeToggles: 'ST' }, '@/components/care/TaskList': { TaskList: 'TL' }, '@/components/care/Thread': { Thread: 'TH' },
    '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }), '@/lib/dates': { fmtWhen: () => '', relTime: () => '' }, '@/lib/errors': { friendlyError: () => 'x' },
    '@/lib/handoffs': { familyPendingHandoffs: () => [] }, '@/lib/signals': { medianReplyHours: () => null }, '@/lib/useNow': { useNow: () => NOW },
    '@/store/FamilyStore': { useFamily: () => ({ member: () => undefined, me: { id: 'm1' } }) }, '@/components/care/HandoffReview': { HandoffReview: 'HR' },
    '@/store/useCare': { useCare: () => ({ care, canDecide: true, sendMessage: async () => null, toggleTask: async () => null, canToggleTask: () => false, setScopes: async () => null, disconnect: async () => null }) },
    '@/theme': { colors: { sage: 'sage', muted: 'muted' }, space: () => 0 },
  });
  return all(Screen()).filter((n) => n.type === 'Pill').map((n) => `${n.props.text}:${n.props.color}`);
}
const sos = (expiresAt: string) => ({ id: 'l1', familyId: 'f', orgId: 'crisis-org', status: 'active', kind: 'crisis', scopes: {}, guidance: '', createdAt: '2026-10-31T00:00:00Z', expiresAt });

test('an SOS session that ran out shows Session ended, muted; a live one shows Connected', () => {
  const ended = pills(sos('2026-11-01T06:00:00Z'));
  assert.ok(ended.includes('sessionEnded:muted'), String(ended));
  assert.ok(!ended.some((p) => p.startsWith('connected:')), 'not Connected');
  assert.ok(pills(sos('2026-11-02T06:00:00Z')).includes('connected:sage'));
});

test('sessionEnded is in en and es careTeam', () => {
  for (const l of ['en', 'es']) assert.ok(JSON.parse(readFileSync(`src/locales/${l}/careTeam.json`, 'utf8')).sessionEnded, l);
});
