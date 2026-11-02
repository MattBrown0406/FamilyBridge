// Our Professionals: the connect code of a practice the family is already connected to doesn't offer "Connect" (which
// would replace what the family shares with the default switches); it says so and opens that practice's page. Connect
// isn't offered while the care team couldn't be read, and the offline connect keeps a live link's sharing too.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadModule, tick } from './helpers/module';

const ALPHA = { id: 'o-abc', name: 'Alpha', kind: 'therapist' };

function mount(links: any[], careKnown = true) {
  const slots: any[] = []; let at = 0;
  const react = {
    useState: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = typeof init === 'function' ? init() : init; return [slots[k], (v: any) => { slots[k] = typeof v === 'function' ? v(slots[k]) : v; }]; },
    useRef: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = { current: init }; return slots[k]; },
    useEffect: () => { at++; },
  };
  const connected: string[] = []; const pushed: any[] = [];
  const care = { links, orgs: [ALPHA], staff: [], sessions: [], tasks: [], messages: [], handoffs: [] };
  const el = (type: any, props: any) => ({ type, props });
  const { default: Screen } = loadModule('app/tools/professionals.tsx', {
    '@expo/vector-icons': { Ionicons: 'I' },
    '@/store/careMap': { hasCareJourney: () => false, isLinkLive: (l: any) => l.status === 'active' },
    'expo-router': { Stack: { Screen: 'S' }, router: { push: (r: any) => pushed.push(r) }, useLocalSearchParams: () => ({}) },
    react, 'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' },
    'react-i18next': { useTranslation: () => ({ t: (k: string, o?: any) => (o?.name ? `${k}:${o.name}` : k) }) },
    'react-native': { Pressable: 'P', View: 'V' },
    '@/components/care/CareJourney': { CareJourney: 'CJ' }, '@/components/care/HandoffReview': { HandoffReview: 'HR' }, '@/components/care/ScopeToggles': { ScopeToggles: 'ST' },
    '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }),
    '@/lib/dates': { fmtWhen: () => '' }, '@/lib/handoffs': { familyPendingHandoffs: () => [] },
    '@/lib/links': { cleanCode: (c: string) => c.trim().toUpperCase().replace(/[^A-Z0-9]/g, '') },
    '@/lib/pendingConnect': { clearPendingConnect: async () => {}, readPendingConnect: async () => null },
    '@/store/FamilyStore': { useFamily: () => ({ mode: 'synced', refresh: async () => {} }) },
    '@/store/useCare': { useCare: () => ({ care, careKnown, canDecide: true, defaultScopes: {}, previewOrg: async () => ({ org: ALPHA, error: null }), connect: async (c: string) => { connected.push(c); return null; } }) },
    '@/theme': { colors: {}, radius: {}, space: () => 0 },
  });
  const all = (n: any): any[] => (!n || typeof n !== 'object' ? [] : Array.isArray(n) ? n.flatMap(all) : [n, ...all(n.props?.children)]);
  const nodes = () => { at = 0; return all(Screen()); };
  const find = (pred: (p: any) => boolean) => nodes().find((n) => n.props && pred(n.props))?.props;
  const shows = (text: string) => nodes().some((n) => n.props?.children === text);
  const lookUp = async () => { find((p) => p.placeholder === 'connect.placeholder').onChangeText('ABC123'); await find((p) => p.title === 'connect.lookUp').onPress(); await tick(); };
  const confirm = () => find((p) => typeof p.title === 'string' && p.title.startsWith('connect.confirm'));
  return { find, shows, lookUp, confirm, connected, pushed };
}

const link = (over: any) => ({ id: 'l1', familyId: 'f1', orgId: 'o-abc', status: 'active', scopes: {}, guidance: '', createdAt: '2026-10-01T00:00:00Z', ...over });

test('the code of the family\'s current practice offers its page, not Connect', async () => {
  const s = mount([link({ kind: 'ongoing' })]);
  await s.lookUp();
  assert.equal(s.confirm(), undefined, 'no Connect for a practice already connected');
  assert.ok(s.shows('connect.already:Alpha'), 'says it is already connected');
  s.find((p) => p.title === 'connect.openPractice:Alpha').onPress();
  assert.deepEqual(s.pushed, [{ pathname: '/tools/professional/[orgId]', params: { orgId: 'o-abc' } }]);
  assert.deepEqual(s.connected, []);
});

test('a crisis-only or ended link to that practice still offers Connect', async () => {
  for (const l of [link({ kind: 'crisis' }), link({ kind: 'ongoing', status: 'revoked' })]) {
    const s = mount([l]);
    await s.lookUp();
    assert.equal(s.confirm()?.title, 'connect.confirm:Alpha', JSON.stringify(l));
  }
});

test('while the care team is unknown, a found practice isn\'t offered Connect', async () => {
  const s = mount([], false);
  await s.lookUp();
  assert.equal(s.confirm(), undefined);
  assert.ok(s.shows('connect.waitForTeam'));
});

test('offline connect keeps a live ongoing link\'s sharing; a revoked link takes the new choice', () => {
  const run = (existing: any) => {
    let state: any = { familyId: 'demo', members: [], care: { links: [existing], orgs: [ALPHA], staff: [], tasks: [], messages: [], sessions: [], access: [] } };
    const care = loadModule('src/store/useCare.ts', {
      react: { useCallback: (f: any) => f },
      '@/i18n': { __esModule: true, default: { t: (s: string) => s } },
      '@/lib/errors': { friendlyError: (m: string) => m }, '@/lib/id': { uid: () => 'id' }, '@/lib/scores': { canManageFamily: () => true },
      '@/lib/supabase': { supabase: null },
      '@/store/careMap': { DEFAULT_SCOPES: {}, isLinkLive: (l: any) => l.status === 'active', messageTo: () => null, serverNowMs: () => Date.now() },
      '@/lib/purchases': { buyCrisisSession: async () => false, getCrisisPackage: async () => null },
      '@/store/FamilyStore': { useFamily: () => ({ state, me: { id: 'm1' }, mode: 'demo', update: (fn: any) => { state = fn(state); }, refresh: async () => {}, poll: async () => {} }) },
    }).useCare();
    void care.connect('ABC123', { chat: true }, ALPHA);
    return state.care.links[0].scopes;
  };
  assert.deepEqual(run(link({ kind: 'ongoing', scopes: { chat: false } })), { chat: false });
  assert.deepEqual(run(link({ kind: 'ongoing', status: 'revoked', scopes: { chat: false } })), { chat: true });
});

test('the new strings exist in en and es', () => {
  for (const l of ['en', 'es']) {
    const c = JSON.parse(readFileSync(`src/locales/${l}/careTeam.json`, 'utf8')).connect;
    for (const k of ['already', 'openPractice', 'waitForTeam']) assert.ok(c[k], `${l} ${k}`);
  }
});
