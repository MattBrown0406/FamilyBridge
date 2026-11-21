// A referral to a practice the family already works with: Accept writes the toggles over that practice's scopes, so
// they start from what it can see now (not the sender's), and the card says it already works with the family.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadModule } from './helpers/module';

const ALL = { money: true, meetings: true, appointments: true, meds: true, tests: true, plan: true, checkins: true, chat: true };
const B = { ...ALL, money: false, meds: false, tests: false, checkins: false, chat: false };
const DEF = { ...ALL, money: false };
const link = (orgId: string, scopes: any, extra: any = {}) => ({ id: `l-${orgId}`, familyId: 'f', orgId, status: 'active', kind: 'ongoing', scopes, guidance: '', createdAt: '', ...extra });
const h = { id: 'h1', familyId: 'f', fromOrgId: 'A', toOrgId: 'B', fromOrgName: 'Practice A', toOrgName: 'Practice B', toOrgKind: 'interventionist', note: '', includeHistory: true, includeNotes: false, endMyCare: false, status: 'pending', createdAt: '' };

function mount(care: any, handoff: any = h) {
  const slots: any[] = []; let at = 0;
  const react = { useEffect: () => {}, useState: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = init; return [slots[k], (v: any) => (slots[k] = typeof v === 'function' ? v(slots[k]) : v)]; } };
  const el = (type: any, props: any) => ({ type, props });
  const calls: any[] = [];
  const { HandoffReview } = loadModule('src/components/care/HandoffReview.tsx', {
    '@expo/vector-icons': { Ionicons: 'I' }, 'expo-router': { router: {} }, react, 'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' },
    'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) }, 'react-native': { Pressable: 'P', View: 'V' },
    '@/components/care/ScopeToggles': { ScopeToggles: 'ST' }, '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }),
    '@/store/careMap': { isLinkLive: (l: any) => l.status === 'active' && (!l.expiresAt || l.expiresAt > '2026-11-01') },
    '@/store/useCare': { useCare: () => ({ care, canDecide: true, defaultScopes: DEF, decideHandoff: async (...a: any[]) => { calls.push(a); return null; } }) },
    '@/theme': { colors: {}, radius: {}, space: () => 0 },
  });
  const all = (n: any): any[] => (!n || typeof n !== 'object' ? [] : Array.isArray(n) ? n.flatMap(all) : [n, ...all(n.props?.children)]);
  const render = () => { at = 0; return all(HandoffReview({ h: handoff })); };
  const toggles = () => render().find((n) => n.type === 'ST').props;
  const says = () => render().some((n) => n.props?.children === 'handoff.alreadyWorks');
  const accept = () => render().find((n) => n.props?.title === 'handoff.accept' || n.props?.title === 'invite.accept').props.onPress();
  return { toggles, says, accept, calls };
}

test('the family already works with B (fewer scopes): toggles start from B\'s, the card says so, Accept keeps them', async () => {
  const m = mount({ links: [link('A', ALL), link('B', B)] });
  assert.deepEqual(m.toggles().value, B);
  assert.ok(m.says());
  await m.accept();
  assert.deepEqual(m.calls[0][2], B, 'B keeps what it could see');
});

test('no live ongoing link to B: toggles start from the sender\'s scopes and nothing extra is said', () => {
  for (const other of [[], [link('B', B, { status: 'revoked' })], [link('B', B, { kind: 'crisis' })], [link('B', B, { expiresAt: '2026-10-01' })]]) {
    const m = mount({ links: [link('A', ALL), ...other] });
    assert.deepEqual(m.toggles().value, ALL);
    assert.equal(m.says(), false);
  }
});

test('a toggle change is kept; the links loading later still set the starting point before that', () => {
  const care: any = { links: [link('A', ALL)] };
  const m = mount(care);
  care.links = [link('A', ALL), link('B', B)];
  assert.deepEqual(m.toggles().value, B, 'follows the family\'s links as they load');
  m.toggles().onChange({ ...B, chat: true });
  assert.deepEqual(m.toggles().value, { ...B, chat: true });
});

test('an invitation to a practice the family already works with starts from that practice\'s scopes too', () => {
  const m = mount({ links: [link('B', B)] }, { ...h, kind: 'invite', fromOrgId: undefined });
  assert.deepEqual(m.toggles().value, B);
});
