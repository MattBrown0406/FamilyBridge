import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as careMap from '../src/store/careMap';
import { loadModule } from './helpers/module';

// Round 44 follow-up to d24f15e. The admin member.remove released before this deleted only the member's row, leaving
// their chat posts with member_id null (no staff member, no practice). Those are a former family member's, not a
// former team member's: the server sets org_id on every professional's post. And in the practice's own view a removed
// professional from another practice is that practice's, not "your former team member".
const sync = loadModule('src/store/sync.ts', { '@/lib/dates': { dayKey: () => '2026-11-01' }, '@/store/careMap': careMap });

function db(tables: Record<string, any[]>) {
  return {
    rpc: async () => ({ data: [], error: null }),
    from(t: string) {
      const rowsOf = () => tables[t] ?? [];
      const q: any = {
        select: () => q, eq: () => q, in: () => q, order: () => q, limit: () => q, range: () => q, or: () => q, gt: () => q, gte: () => q, lt: () => q, neq: () => q, is: () => q,
        single: async () => ({ data: rowsOf()[0] ?? null, error: null }),
        maybeSingle: async () => ({ data: rowsOf()[0] ?? null, error: null }),
        then: (ok: any, bad: any) => Promise.resolve({ data: rowsOf(), error: null }).then(ok, bad),
      };
      return q;
    },
  } as any;
}
const row = (id: string, x: any) => ({ id, family_id: 'f', member_id: null, kind: 'message', text: id, at: '2026-10-20T10:00:00Z', sender_staff_id: null, org_id: null, reply_to: null, posted_by: null, ...x });

test('round 44: a sender-less chat post with no practice is a former family member\'s; with a practice, a former team member\'s', async () => {
  const chat = [row('legacy', {}), row('staff', { org_id: 'o' }), row('pause', { kind: 'pause' }), row('mine', { member_id: 'dana', posted_by: 'dana' })];
  const s = await sync.loadFamily(db({ families: [{ id: 'f', name: 'F' }], family_members: [{ id: 'dana', name: 'Dana', role: 'parent', status: 'active', user_id: 'u1' }], chat_messages: chat }), 'f', 'u1', { coach: [], chatBlockedCount: 0 });
  const by = (id: string) => s.chat.find((m: any) => m.id === id);
  assert.equal(by('legacy').memberId, careMap.FORMER_MEMBER_ID);
  assert.equal(by('legacy').senderStaffId, undefined, 'not a practice post');
  assert.ok(careMap.isFormerStaff(by('staff').senderStaffId));
  assert.equal(by('staff').memberId, 'system');
  assert.equal(by('pause').memberId, 'system');
  assert.equal(by('pause').senderStaffId, undefined);
  assert.equal(by('mine').memberId, 'dana');
});

function mount(load: () => any, extra: Record<string, unknown>) {
  const slots: any[] = [];
  let at = 0;
  const react = {
    useState: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = typeof init === 'function' ? init() : init; return [slots[k], (v: any) => (slots[k] = typeof v === 'function' ? v(slots[k]) : v)]; },
    useRef: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = { current: init }; return slots[k]; },
    useEffect: () => { at++; },
  };
  const el = (type: any, props: any) => ({ type, props });
  const deps = {
    '@expo/vector-icons': { Ionicons: 'Ionicons' }, 'expo-router': { router: { push: () => {} }, useLocalSearchParams: () => ({}) },
    react, 'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'Fragment' },
    'expo-router/react-navigation': { useHeaderHeight: () => 0 },
    'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) },
    'react-native': { FlatList: 'FlatList', KeyboardAvoidingView: 'KAV', Platform: { OS: 'web' }, Pressable: 'Pressable', StyleSheet: { create: (s: any) => s }, Text: 'Text', TextInput: 'TextInput', View: 'View' },
    '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }),
    '@/lib/dates': { dayKey: () => '2026-11-01', fmtDay: () => '', fmtTime: () => '' },
    '@/lib/errors': { friendlyError: (m: string) => m },
    '@/lib/familyGuard': { forFamily: (_f: any, fn: any) => fn },
    '@/lib/id': { uid: () => 'new-id' },
    '@/lib/limits': { LIMITS: { message: 4000 }, limitTyped: (_a: string, b: string) => b, overLimit: () => false },
    '@/components/safety/CrisisNotice': { CrisisNotice: 'CrisisNotice' }, '@/lib/coach': { looksLikeCrisis: () => false },
    '@/lib/moderation': { moderate: () => ({ level: 'ok', reasons: [] }) },
    '@/lib/refusedDraft': { restoreDraft: (_now: string, typed: string) => typed },
    '@/lib/pauseNotice': { pauseNoticeText: (m: any) => m.text },
    '@/store/careMap': careMap,
    '@/theme': { colors: {}, radius: {}, space: () => 0 },
    ...extra,
  };
  const Comp = load.call(null)(deps);
  const texts = (node: any): string[] => (typeof node === 'string' ? [node] : !node || typeof node !== 'object' ? [] : Array.isArray(node) ? node.flatMap(texts) : texts(node.props?.children));
  return { render: (props?: any) => { at = 0; return Comp(props); }, texts };
}

test('round 44: the family chat names a deleted member\'s old post neutrally, as a member\'s, not a notice or a practice\'s', () => {
  const me = { id: 'mom', name: 'Maria', role: 'parent' };
  const chat = [{ id: 'legacy', memberId: careMap.FORMER_MEMBER_ID, kind: 'message', text: 'I am scared', at: '2026-10-20T10:00:00Z' }];
  const store = { state: { familyId: 'f', chat, members: [me], care: undefined }, me, member: (id: string) => (id === 'mom' ? me : undefined), update: () => {}, save: async () => null };
  const c = mount(() => (deps: any) => loadModule('app/(tabs)/chat.tsx', deps).default, { '@/store/FamilyStore': { useFamily: () => store } });
  const tree = c.render();
  const find = (node: any): any => (!node || typeof node !== 'object' ? null : Array.isArray(node) ? node.map(find).find(Boolean) ?? null : typeof node.props?.renderItem === 'function' ? node.props : find(node.props?.children));
  const list = find(tree);
  const shown = c.texts(list.renderItem({ item: chat[0], index: 0 }));
  assert.ok(shown.includes('common:formerMember'), 'named as a former family member');
  assert.ok(!shown.includes('common:formerStaff'));
  assert.ok(!shown.includes('professional'));
});

test('round 44: the practice\'s chat view names a removed professional as its own former team member only when that post was its own', () => {
  const f = { familyName: 'F', members: [{ id: 'dana', name: 'Dana', role: 'parent' }], chat: [
    { id: 'ours', memberId: 'system', senderStaffId: careMap.FORMER_STAFF_ID, orgId: 'org-a', kind: 'message', text: 'from us', at: '2026-10-20T10:00:00Z' },
    { id: 'theirs', memberId: 'system', senderStaffId: careMap.FORMER_STAFF_ID, orgId: 'org-b', kind: 'message', text: 'from them', at: '2026-10-20T11:00:00Z' },
    { id: 'legacy', memberId: careMap.FORMER_MEMBER_ID, kind: 'message', text: 'from a deleted member', at: '2026-10-20T12:00:00Z' },
  ] };
  const c = mount(() => (deps: any) => loadModule('src/components/pro/ProChat.tsx', deps).ProChat, {
    '@/store/FamilyStore': { useFamily: () => ({ mode: 'pro' }) },
    '@/store/ProStore': { usePro: () => ({ pro: { meId: 'st-me', org: { id: 'org-a' } }, update: () => {}, poll: () => {}, staffName: () => '' }) },
  });
  const tree = c.render({ row: { c: { link: { id: 'l', scopes: { chat: true } }, family: f } } });
  const lines = c.texts(tree);
  assert.equal(lines.filter((x) => x === 'common:formerStaff').length, 1, 'only our own removed colleague');
  assert.equal(lines.filter((x) => x === 'chat.otherPractice').length, 1, 'the other practice\'s removed professional');
  assert.ok(lines.includes('common:formerMember'));
});
