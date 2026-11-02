// Drives the real Our Professionals screen (transpiled) with a small hook runner: the practice the screen offers to
// connect to is always the one connect_org is sent the code of.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deferred, loadModule, tick } from './helpers/module';

const ORGS: Record<string, any> = { ABC123: { id: 'o-abc', name: 'Alpha Recovery', kind: 'therapist' }, XYZ789: { id: 'o-xyz', name: 'Zeta Center', kind: 'treatment_center' } };

function mount() {
  const slots: any[] = []; let at = 0; let effects: any[] = []; const prev: Record<number, any[]> = {};
  const react = {
    useState: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = typeof init === 'function' ? init() : init; return [slots[k], (v: any) => { slots[k] = typeof v === 'function' ? v(slots[k]) : v; }]; },
    useRef: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = { current: init }; return slots[k]; },
    useEffect: (fn: any, deps?: any[]) => { effects.push({ k: at++, fn, deps }); },
  };
  const lookups: { code: string; answer: ReturnType<typeof deferred<void>> }[] = [];
  const connected: { code: string; org: string }[] = [];
  const care = { links: [], orgs: [], staff: [], sessions: [], tasks: [], messages: [], handoffs: [] };
  const el = (type: any, props: any) => ({ type, props });
  const { default: Screen } = loadModule('app/tools/professionals.tsx', {
    '@expo/vector-icons': { Ionicons: 'I' },
    '@/store/careMap': { hasCareJourney: () => false, isLinkLive: () => true },
    'expo-router': { Stack: { Screen: 'S' }, router: {}, useLocalSearchParams: () => ({}) },
    react, 'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' },
    'react-i18next': { useTranslation: () => ({ t: (k: string, o?: any) => (o?.name ? `${k}:${o.name}` : k) }) },
    'react-native': { Pressable: 'P', View: 'V' },
    '@/components/care/CareJourney': { CareJourney: 'CJ' }, '@/components/care/HandoffReview': { HandoffReview: 'HR' }, '@/components/care/ScopeToggles': { ScopeToggles: 'ST' },
    '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }),
    '@/lib/dates': { fmtWhen: () => '' }, '@/lib/handoffs': { familyPendingHandoffs: () => [] },
    '@/lib/links': { cleanCode: (c: string) => c.trim().toUpperCase().replace(/[^A-Z0-9]/g, '') },
    '@/lib/pendingConnect': { clearPendingConnect: async () => {}, readPendingConnect: async () => null },
    '@/store/FamilyStore': { useFamily: () => ({ mode: 'synced' }) },
    '@/store/useCare': { useCare: () => ({
      care, careKnown: true, canDecide: true, defaultScopes: {},
      previewOrg: (c: string) => { const answer = deferred<void>(); lookups.push({ code: c, answer }); return answer.promise.then(() => ({ org: ORGS[c] ?? null, error: null })); },
      connect: async (code: string, _s: unknown, org: any) => { connected.push({ code, org: org.name }); return null; },
    }) },
    '@/theme': { colors: {}, radius: {}, space: () => 0 },
  });
  const find = (n: any, pred: (p: any) => boolean): any => { if (!n || typeof n !== 'object') return null; if (Array.isArray(n)) { for (const x of n) { const r = find(x, pred); if (r) return r; } return null; } if (n.props && pred(n.props)) return n.props; return find(n.props?.children, pred); };
  const render = () => { at = 0; effects = []; const tree = Screen(); for (const e of effects) { const p = prev[e.k]; if (!e.deps || !p || e.deps.some((d: any, j: number) => d !== p[j])) { prev[e.k] = e.deps; e.fn(); } } return tree; };
  return {
    render, lookups, connected,
    field: () => find(render(), (p) => p.placeholder === 'connect.placeholder'),
    lookUpButton: () => find(render(), (p) => p.title === 'connect.lookUp'),
    confirm: () => find(render(), (p) => typeof p.title === 'string' && p.title.startsWith('connect.confirm')),
  };
}

test('editing the code while Look up runs never connects to a practice the screen did not show', async () => {
  const s = mount();
  s.render(); await tick();
  s.field().onChangeText('ABC123');
  const lookingUp = s.lookUpButton().onPress();
  assert.equal(s.field().editable, false, 'the code field is read-only while the lookup runs');
  assert.equal(s.lookUpButton().disabled, true);
  s.field().onChangeText('XYZ789'); // reached anyway (a paste, a keyboard that ignores editable)
  s.lookups[0].answer.resolve(); await lookingUp; await tick();
  assert.equal(s.confirm(), null, "Alpha's answer is dropped: the field no longer holds its code");
  assert.equal(s.field().editable, true);
  // Looking the field's code up offers that practice, and connects with that code.
  const again = s.lookUpButton().onPress();
  s.lookups[1].answer.resolve(); await again; await tick();
  assert.equal(s.confirm().title, 'connect.confirm:Zeta Center');
  await s.confirm().onPress(); await tick();
  assert.deepEqual(s.connected, [{ code: 'XYZ789', org: 'Zeta Center' }]);
});

test('Connect sends the code the shown practice was found by', async () => {
  const s = mount();
  s.render(); await tick();
  s.field().onChangeText('ABC123');
  const p = s.lookUpButton().onPress();
  s.lookups[0].answer.resolve(); await p; await tick();
  assert.equal(s.confirm().title, 'connect.confirm:Alpha Recovery');
  await s.confirm().onPress(); await tick();
  assert.deepEqual(s.connected, [{ code: 'ABC123', org: 'Alpha Recovery' }]);
});
