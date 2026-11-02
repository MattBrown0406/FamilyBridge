// The practice screen opened with no history (a web reload, a deep link): Back and a finished Disconnect land on
// Our Professionals (the practice list), not the phone-contacts Care Team screen.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadModule, tick } from './helpers/module';

function mount(care: any) {
  const slots: any[] = []; let at = 0;
  const react = {
    useState: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = typeof init === 'function' ? init() : init; return [slots[k], (v: any) => { slots[k] = typeof v === 'function' ? v(slots[k]) : v; }]; },
    useRef: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = { current: init }; return slots[k]; },
  };
  const nav: any[] = [];
  const el = (type: any, props: any) => ({ type, props });
  const { default: Screen } = loadModule('app/tools/professional/[orgId].tsx', {
    '@expo/vector-icons': { Ionicons: 'I' }, '@/store/careMap': { isLinkLive: (l: any) => l.status === 'active', serverNowMs: (n = Date.now()) => n },
    'expo-router': { Stack: { Screen: 'S' }, router: { canGoBack: () => false, back: () => nav.push('back'), replace: (r: any) => nav.push(['replace', r]) }, useLocalSearchParams: () => ({ orgId: 'o1' }) },
    react, 'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' },
    'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) }, 'react-native': { View: 'V' },
    '@/components/care/Segmented': { Segmented: 'Seg' }, '@/components/care/ScopeToggles': { ScopeToggles: 'ST' }, '@/components/care/TaskList': { TaskList: 'TL' }, '@/components/care/Thread': { Thread: 'TH' },
    '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }),
    '@/lib/dates': { fmtWhen: () => '', relTime: () => '' }, '@/lib/errors': { friendlyError: () => 'x' },
    '@/lib/handoffs': { familyPendingHandoffs: () => [] }, '@/lib/signals': { medianReplyHours: () => null }, '@/lib/useNow': { useNow: () => Date.now() },
    '@/store/FamilyStore': { useFamily: () => ({ member: () => undefined, me: { id: 'm1' } }) },
    '@/components/care/HandoffReview': { HandoffReview: 'HR' },
    '@/store/useCare': { useCare: () => ({ care, canDecide: true, sendMessage: async () => null, toggleTask: async () => null, canToggleTask: () => false, setScopes: async () => null, disconnect: async () => null }) },
    '@/theme': { colors: {}, space: () => 0 },
  });
  const find = (n: any, pred: (p: any) => boolean): any => { if (!n || typeof n !== 'object') return null; if (Array.isArray(n)) { for (const x of n) { const r = find(x, pred); if (r) return r; } return null; } if (n.props && pred(n.props)) return n.props; return find(n.props?.children, pred); };
  const render = () => { at = 0; return Screen(); };
  return { nav, find, render };
}

const empty = { staff: [], messages: [], tasks: [], sessions: [], access: [], handoffs: [] };

test('a finished Disconnect with no history goes to Our Professionals', async () => {
  const s = mount({ ...empty, links: [{ id: 'l1', orgId: 'o1', status: 'active', kind: 'ongoing', scopes: {}, guidance: '' }], orgs: [{ id: 'o1', name: 'Alpha', kind: 'therapist' }] });
  s.find(s.render(), (p) => p.options && p.value === 'messages').onChange('privacy');
  s.find(s.render(), (p) => p.title === 'disconnect' && p.kind === 'ghost').onPress();
  await s.find(s.render(), (p) => p.kind === 'danger' && p.icon === 'unlink').onPress(); await tick();
  assert.deepEqual(s.nav, [['replace', '/tools/professionals']]);
});

test('"not connected" Back with no history goes to Our Professionals', () => {
  const s = mount({ ...empty, links: [], orgs: [] });
  s.find(s.render(), (p) => p.title === 'common:actions.back').onPress();
  assert.deepEqual(s.nav, [['replace', '/tools/professionals']]);
});
