// Drives the real practice screen (transpiled): two taps on Disconnect.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deferred, loadModule, tick } from './helpers/module';

function mount(disconnect: (id: string) => Promise<string | null>) {
  const slots: any[] = []; let at = 0;
  const react = {
    useState: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = typeof init === 'function' ? init() : init; return [slots[k], (v: any) => { slots[k] = typeof v === 'function' ? v(slots[k]) : v; }]; },
    useRef: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = { current: init }; return slots[k]; },
  };
  const nav: string[] = [];
  const link = { id: 'l1', orgId: 'o1', status: 'active', kind: 'ongoing', scopes: {}, guidance: '' };
  const care = { links: [link], orgs: [{ id: 'o1', name: 'Alpha', kind: 'therapist' }], staff: [], messages: [], tasks: [], sessions: [], access: [], handoffs: [] };
  const el = (type: any, props: any) => ({ type, props });
  const { default: Screen } = loadModule('app/tools/professional/[orgId].tsx', {
    '@expo/vector-icons': { Ionicons: 'I' }, '@/store/careMap': { isLinkLive: () => true, serverNowMs: (n = Date.now()) => n },
    'expo-router': { Stack: { Screen: 'S' }, router: { canGoBack: () => true, back: () => nav.push('back'), replace: () => nav.push('replace') }, useLocalSearchParams: () => ({ orgId: 'o1' }) },
    react, 'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' },
    'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) }, 'react-native': { View: 'V' },
    '@/components/care/Segmented': { Segmented: 'Seg' }, '@/components/care/ScopeToggles': { ScopeToggles: 'ST' }, '@/components/care/TaskList': { TaskList: 'TL' }, '@/components/care/Thread': { Thread: 'TH' },
    '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }),
    '@/lib/dates': { fmtWhen: () => '', relTime: () => '' }, '@/lib/errors': { friendlyError: () => 'auth:errors.generic' },
    '@/lib/handoffs': { familyPendingHandoffs: () => [] }, '@/lib/signals': { medianReplyHours: () => null }, '@/lib/useNow': { useNow: () => Date.now() },
    '@/store/FamilyStore': { useFamily: () => ({ member: () => undefined, me: { id: 'm1' } }) },
    '@/components/care/HandoffReview': { HandoffReview: 'HR' },
    '@/store/useCare': { useCare: () => ({ care, canDecide: true, sendMessage: async () => null, toggleTask: async () => null, canToggleTask: () => false, setScopes: async () => null, disconnect }) },
    '@/theme': { colors: {}, space: () => 0 },
  });
  const find = (n: any, pred: (p: any) => boolean): any => { if (!n || typeof n !== 'object') return null; if (Array.isArray(n)) { for (const x of n) { const r = find(x, pred); if (r) return r; } return null; } if (n.props && pred(n.props)) return n.props; return find(n.props?.children, pred); };
  const render = () => { at = 0; return Screen(); };
  find(render(), (p) => p.options && p.value === 'messages').onChange('privacy');
  find(render(), (p) => p.title === 'disconnect' && p.kind === 'ghost').onPress();
  const btn = () => find(render(), (p) => p.kind === 'danger' && p.icon === 'unlink');
  const err = () => find(render(), (p) => p.children === 'auth:errors.generic' || p.children === 'offline');
  return { nav, btn, err, render };
}

test('Disconnect: two taps revoke once and go back once', async () => {
  const read = deferred<void>();
  const revokes: string[] = [];
  const s = mount(async (id) => { revokes.push(id); await read.promise; return null; });
  const first = s.btn().onPress();
  const second = s.btn().onPress(); // a tap before the re-render
  assert.equal(s.btn().disabled, true, 'disabled while it runs');
  assert.equal(s.btn().title, 'common:actions.oneMoment');
  const third = s.btn().onPress();
  read.resolve(); await first; await second; await third; await tick();
  assert.deepEqual(revokes, ['l1']);
  assert.deepEqual(s.nav, ['back']);
});

test('Disconnect: a failed one can be tried again, and a thrown read shows an error', async () => {
  const answers = ['offline', null];
  const s = mount(async () => answers.shift() ?? null);
  await s.btn().onPress(); await tick();
  assert.deepEqual(s.nav, [], 'not disconnected: stays on the screen');
  assert.equal(s.btn().disabled, false);
  assert.ok(s.err());
  await s.btn().onPress(); await tick();
  assert.deepEqual(s.nav, ['back']);

  const t = mount(async () => { throw new Error('read failed'); });
  await t.btn().onPress(); await tick();
  assert.deepEqual(t.nav, []);
  assert.equal(t.btn().disabled, false);
  assert.ok(t.err(), 'shows an error instead of failing silently');
});
