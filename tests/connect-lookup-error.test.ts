// A failed practice lookup (offline, timed out) says so, instead of "No practice matches that code" for a correct code.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadModule, tick } from './helpers/module';

const careWith = (rpc: (fn: string, args: any) => Promise<any>, mode = 'synced') =>
  loadModule('src/store/useCare.ts', {
    react: { useCallback: (f: any) => f },
    '@/i18n': { __esModule: true, default: { t: (s: string) => s } },
    '@/lib/errors': { friendlyError: (m: string) => `friendly:${m}` },
    '@/lib/id': { uid: () => 'id' },
    '@/lib/scores': { canManageFamily: () => true },
    '@/lib/supabase': { supabase: { rpc } },
    '@/store/careMap': { DEFAULT_SCOPES: {}, isLinkLive: () => true, messageTo: () => null },
    '@/lib/purchases': { buyCrisisSession: async () => false, getCrisisPackage: async () => null },
    '@/store/FamilyStore': { useFamily: () => ({ state: { members: [] }, me: { id: 'm1' }, mode, update: () => {}, refresh: async () => {}, poll: async () => {} }) },
  }).useCare();

test('previewOrg: a found practice, a real no-match, an error answer and a thrown call', async () => {
  const found = careWith(async () => ({ data: [{ id: 'o1', name: 'Alpha', kind: 'therapist' }], error: null }));
  assert.deepEqual(await found.previewOrg(' abc123 '), { org: { id: 'o1', name: 'Alpha', kind: 'therapist' }, error: null });
  const none = careWith(async () => ({ data: [], error: null }));
  assert.deepEqual(await none.previewOrg('ABC123'), { org: null, error: null });
  const failed = careWith(async () => ({ data: null, error: { message: 'Failed to fetch' } }));
  assert.deepEqual(await failed.previewOrg('ABC123'), { org: null, error: 'friendly:Failed to fetch' });
  const thrown = careWith(async () => { throw new Error('timeout'); });
  assert.deepEqual(await thrown.previewOrg('ABC123'), { org: null, error: 'friendly:timeout' });
});

test('Our Professionals: a failed lookup shows why and keeps the code to try again; a no-match still says not found', async () => {
  const slots: any[] = []; let at = 0; let effects: any[] = []; const prev: Record<number, any[]> = {};
  const react = {
    useState: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = typeof init === 'function' ? init() : init; return [slots[k], (v: any) => { slots[k] = typeof v === 'function' ? v(slots[k]) : v; }]; },
    useRef: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = { current: init }; return slots[k]; },
    useEffect: (fn: any, deps?: any[]) => { effects.push({ k: at++, fn, deps }); },
  };
  const answers: { org: any; error: string | null }[] = [
    { org: null, error: 'offline' },
    { org: null, error: null },
    { org: { id: 'o1', name: 'Alpha', kind: 'therapist' }, error: null },
  ];
  const care = { links: [], orgs: [], staff: [], sessions: [], tasks: [], messages: [], handoffs: [] };
  const el = (type: any, props: any) => ({ type, props });
  const { default: Screen } = loadModule('app/tools/professionals.tsx', {
    '@expo/vector-icons': { Ionicons: 'I' },
    '@/store/careMap': { hasCareJourney: () => false, isLinkLive: () => true },
    'expo-router': { Stack: { Screen: 'S' }, router: {}, useLocalSearchParams: () => ({ code: 'ABC123' }) },
    react, 'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' },
    'react-i18next': { useTranslation: () => ({ t: (k: string, o?: any) => (o?.name ? `${k}:${o.name}` : k) }) },
    'react-native': { Pressable: 'P', View: 'V' },
    '@/components/care/CareJourney': { CareJourney: 'CJ' }, '@/components/care/HandoffReview': { HandoffReview: 'HR' }, '@/components/care/ScopeToggles': { ScopeToggles: 'ST' },
    '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }),
    '@/lib/dates': { fmtWhen: () => '' }, '@/lib/handoffs': { familyPendingHandoffs: () => [] },
    '@/lib/links': { cleanCode: (c: string) => c.trim().toUpperCase().replace(/[^A-Z0-9]/g, '') },
    '@/lib/pendingConnect': { clearPendingConnect: async () => {}, readPendingConnect: async () => null },
    '@/store/FamilyStore': { useFamily: () => ({ mode: 'synced' }) },
    '@/store/useCare': { useCare: () => ({ care, careKnown: true, canDecide: true, defaultScopes: {}, previewOrg: async () => answers.shift()!, connect: async () => null }) },
    '@/theme': { colors: {}, radius: {}, space: () => 0 },
  });
  const find = (n: any, pred: (p: any) => boolean): any => { if (!n || typeof n !== 'object') return null; if (Array.isArray(n)) { for (const x of n) { const r = find(x, pred); if (r) return r; } return null; } if (n.props && pred(n.props)) return n.props; return find(n.props?.children, pred); };
  const render = () => { at = 0; effects = []; const tree = Screen(); for (const e of effects) { const p = prev[e.k]; if (!e.deps || !p || e.deps.some((d: any, j: number) => d !== p[j])) { prev[e.k] = e.deps; e.fn(); } } return tree; };
  const shown = (text: string) => !!find(render(), (p) => p.children === text);
  render(); await tick(); await tick(); // the prefilled code is looked up by itself, and that lookup fails
  assert.ok(shown('offline'), 'the failure says why');
  assert.ok(!shown('connect.notFound'), 'not "no practice matches" for a lookup that failed');
  const field = find(render(), (p) => p.placeholder === 'connect.placeholder');
  assert.equal(field.value, 'ABC123', 'the code stays to try again');
  await find(render(), (p) => p.title === 'connect.lookUp').onPress(); await tick();
  assert.ok(shown('connect.notFound'), 'a real no-match still says not found');
  await find(render(), (p) => p.title === 'connect.lookUp').onPress(); await tick();
  assert.ok(find(render(), (p) => p.title === 'connect.confirm:Alpha'));
});
