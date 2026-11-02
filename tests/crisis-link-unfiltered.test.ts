// A crisis conversation stays unfiltered while its link is live, even if the practice turns its crisis-line flag off
// mid-session (the server skips the respect filter for a live crisis link too). An ended crisis link, or an ordinary
// link to a practice without the flag, is filtered.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadModule } from './helpers/module';
import * as serverClock from '../src/lib/serverClock';

const NOW = Date.parse('2026-11-01T12:00:00Z');
const careMap = loadModule('src/store/careMap.ts', { '@/lib/serverClock': serverClock });
const el = (type: any, props: any) => ({ type, props });
const all = (n: any): any[] => (!n || typeof n !== 'object' ? [] : Array.isArray(n) ? n.flatMap(all) : [n, ...all(n.props?.children)]);

function threadUnfiltered(link: any, isCrisisLine: boolean) {
  const slots: any[] = []; let at = 0;
  const react = {
    useState: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = init; return [slots[k], (v: any) => (slots[k] = typeof v === 'function' ? v(slots[k]) : v)]; },
    useRef: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = { current: init }; return slots[k]; },
  };
  const care: any = { links: [link], orgs: [{ id: 'o', name: 'Org', kind: 'interventionist', isCrisisLine }], staff: [], messages: [], tasks: [], sessions: [], access: [], handoffs: [] };
  const { default: Screen } = loadModule('app/tools/professional/[orgId].tsx', {
    '@expo/vector-icons': { Ionicons: 'I' }, '@/store/careMap': careMap,
    'expo-router': { Stack: { Screen: 'S' }, router: { canGoBack: () => true, back: () => {}, replace: () => {} }, useLocalSearchParams: () => ({ orgId: 'o' }) },
    react, 'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' }, 'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) }, 'react-native': { View: 'V' },
    '@/components/care/Segmented': { Segmented: 'Seg' }, '@/components/care/ScopeToggles': { ScopeToggles: 'ST' }, '@/components/care/TaskList': { TaskList: 'TL' }, '@/components/care/Thread': { Thread: 'TH' },
    '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }), '@/lib/dates': { fmtWhen: () => '', relTime: () => '' }, '@/lib/errors': { friendlyError: () => 'x' },
    '@/lib/handoffs': { familyPendingHandoffs: () => [] }, '@/lib/signals': { medianReplyHours: () => null }, '@/lib/useNow': { useNow: () => NOW },
    '@/store/FamilyStore': { useFamily: () => ({ member: () => undefined, me: { id: 'm1' } }) }, '@/components/care/HandoffReview': { HandoffReview: 'HR' },
    '@/store/useCare': { useCare: () => ({ care, canDecide: true, sendMessage: async () => null, toggleTask: async () => null, canToggleTask: () => false, setScopes: async () => null, disconnect: async () => null }) },
    '@/theme': { colors: { sage: 'sage', muted: 'muted' }, space: () => 0 },
  });
  return all(Screen()).find((n) => n.type === 'TH').props.unfiltered;
}
const link = (kind: string, expiresAt?: string) => ({ id: 'l1', familyId: 'f', orgId: 'o', status: 'active', kind, scopes: {}, guidance: '', createdAt: '2026-10-31T00:00:00Z', expiresAt });

test('a live crisis link stays unfiltered with the crisis-line flag off', () => {
  assert.equal(threadUnfiltered(link('crisis', '2026-11-02T06:00:00Z'), false), true);
});

test('an ended crisis link, or an ordinary link without the flag, is filtered; the flag alone still unfilters', () => {
  assert.equal(threadUnfiltered(link('crisis', '2026-11-01T06:00:00Z'), false), false);
  assert.equal(threadUnfiltered(link('ongoing'), false), false);
  assert.equal(threadUnfiltered(link('ongoing'), true), true);
});
