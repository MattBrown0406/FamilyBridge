import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import * as careMap from '../src/store/careMap';
import { loadModule, tick } from './helpers/module';

// Round 43 follow-up: a pause notice is posted with no member (shown as the app's notice). The server now records who
// posted it (posted_by) and refuses one that doesn't start with the poster's own name; the app shows it as that
// member's, reading only the topic and window from the stored text.
const en = JSON.parse(readFileSync('src/locales/en/chat.json', 'utf8'));
const es = JSON.parse(readFileSync('src/locales/es/chat.json', 'utf8'));
// Loaded in the tests that use it (a module added in this round).
let loaded: any;
const pause = () => (loaded ??= loadModule('src/lib/pauseNotice.ts', { '@/locales/en/chat.json': en, '@/locales/es/chat.json': es }));
const sync = loadModule('src/store/sync.ts', { '@/lib/dates': { dayKey: () => '2026-11-01' }, '@/store/careMap': careMap });

// A t() over the real English strings, with the chat: namespace prefix.
const tEn = (key: string, o: Record<string, any> = {}) => {
  const path = key.replace(/^chat:/, '').split('.');
  let v: any = en;
  for (const p of path) v = v?.[p];
  assert.equal(typeof v, 'string', key);
  return (v as string).replace(/\{\{(\w+)\}\}/g, (_m, k) => String(o[k] ?? ''));
};
const members = [{ id: 'mom', name: 'Maria', role: 'parent' }, { id: 'dad', name: 'Dad', role: 'parent' }] as any[];

test('round 43: every pause wording puts the name first (the server checks the notice starts with the poster\'s name)', () => {
  for (const l of [en, es]) {
    assert.ok(l.pause.message.startsWith('{{name}} '));
    assert.ok(l.pause.messageTopic.startsWith('{{name}} '));
  }
});

test('round 43: a pause notice shows its recorded poster\'s current name; the stored text gives only topic and window', () => {
  // Posted in Spanish by Maria under her old name, read in English: her current name, the topic and the window.
  const posted = es.pause.messageTopic.replace('{{name}}', 'Mamá').replace('{{topic}}', 'el "auto"').replace('{{window}}', es.pause.windows.tonight.toLowerCase());
  assert.deepEqual(pause().parsePause(posted), { topic: 'el "auto"', window: 'tonight' });
  assert.equal(pause().pauseNoticeText({ id: 'p', memberId: 'system', kind: 'pause', at: '', text: posted, postedBy: 'mom' }, members, tEn),
    'Maria asked for a pause on "el "auto"" — tonight. Nobody is in trouble. We\'ll come back to it calmly.');
  // Words added after the poster's name are not shown as the notice (nobody else's words can be put in it).
  const forged = 'Dad asked for a pause — 1 hour. Nobody is in trouble. Mom: I\'ll send Sam $500 tomorrow.';
  assert.equal(pause().parsePause(forged), null);
  assert.equal(pause().pauseNoticeText({ id: 'p', memberId: 'system', kind: 'pause', at: '', text: forged, postedBy: 'dad' }, members, tEn), 'Dad asked for a pause.');
  // The poster is no longer in the family: a neutral name.
  const plain = en.pause.message.replace('{{name}}', 'Sam').replace('{{window}}', '24 hours');
  assert.equal(pause().pauseNoticeText({ id: 'p', memberId: 'system', kind: 'pause', at: '', text: plain, postedBy: 'gone' }, members, tEn),
    'A family member asked for a pause — 24 hours. Nobody is in trouble. We\'ll come back to it calmly.');
  // Posted before the poster was recorded: shown as it was.
  assert.equal(pause().pauseNoticeText({ id: 'p', memberId: 'system', kind: 'pause', at: '', text: forged }, members, tEn), forged);
});

function db(tables: Record<string, any[]>, inserted: any[] = []) {
  return {
    rpc: async () => ({ data: [], error: null }),
    from(t: string) {
      const rowsOf = () => tables[t] ?? [];
      const q: any = {
        select: () => q, eq: () => q, in: () => q, order: () => q, limit: () => q, range: () => q, or: () => q, gt: () => q, gte: () => q, lt: () => q, neq: () => q, is: () => q,
        single: async () => ({ data: rowsOf()[0] ?? null, error: null }),
        maybeSingle: async () => ({ data: rowsOf()[0] ?? null, error: null }),
        insert: (row: any) => { inserted.push({ t, row }); return Promise.resolve({ error: null }); },
        then: (ok: any, bad: any) => Promise.resolve({ data: rowsOf(), error: null }).then(ok, bad),
      };
      return q;
    },
  } as any;
}

test('round 43: posted_by is read; a pause is saved with no member and no posted_by (the server sets it)', async () => {
  const chat = [{ id: 'c3', family_id: 'f', member_id: null, kind: 'pause', text: 'Maria asked for a pause.', at: '2026-11-01T00:00:00Z', sender_staff_id: null, org_id: null, reply_to: null, posted_by: 'mom' }];
  const s = await sync.loadFamily(db({ families: [{ id: 'f', name: 'F' }], family_members: [{ id: 'mom', name: 'Maria', role: 'parent', status: 'active', user_id: 'u1' }], chat_messages: chat }), 'f', 'u1', { coach: [], chatBlockedCount: 0 });
  assert.equal(s.chat[0].postedBy, 'mom');
  assert.equal(s.chat[0].memberId, 'system');
  const inserted: any[] = [];
  const next = { ...s, chat: [...s.chat, { id: 'c4', memberId: 'system', kind: 'pause', text: 'Maria asked for a pause.', at: '2026-11-01T01:00:00Z', postedBy: 'dad' }] };
  await sync.pushDiff(db({}, inserted), s, next);
  const row = inserted.find((x) => x.t === 'chat_messages')?.row;
  assert.equal(row.member_id, null);
  assert.ok(!('posted_by' in row), 'never sent from the app');
});

// The chat screen, with hook doubles and a FamilyStore double.
function mountChat(store: any) {
  const slots: any[] = [];
  let at = 0;
  let effects: (() => void)[] = [];
  const react = {
    useState: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = typeof init === 'function' ? init() : init; return [slots[k], (v: any) => (slots[k] = typeof v === 'function' ? v(slots[k]) : v)]; },
    useRef: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = { current: init }; return slots[k]; },
    useEffect: (fn: any) => { at++; effects.push(fn); },
  };
  const el = (type: any, props: any) => ({ type, props });
  const Chat = loadModule('app/(tabs)/chat.tsx', {
    '@expo/vector-icons': { Ionicons: 'Ionicons' }, 'expo-router': { router: { push: () => {} }, useLocalSearchParams: () => ({}) },
    react, 'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'Fragment' },
    'expo-router/react-navigation': { useHeaderHeight: () => 0 },
    'react-i18next': { useTranslation: () => ({ t: (k: string, o?: any) => (/pause\.(message|nameChanged)/.test(k) ? `${k}|${o?.name ?? ''}|${o?.topic ?? ''}` : k) }) },
    'react-native': { FlatList: 'FlatList', KeyboardAvoidingView: 'KAV', Platform: { OS: 'web' }, Pressable: 'Pressable', StyleSheet: { create: (s: any) => s }, Text: 'Text', TextInput: 'TextInput', View: 'View' },
    '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }),
    '@/lib/dates': { dayKey: () => '2026-11-01', fmtDay: () => '', fmtTime: () => '' },
    '@/lib/errors': { friendlyError: (m: string) => `friendly:${m}` },
    '@/lib/familyGuard': { forFamily: (_f: any, fn: any) => fn },
    '@/lib/id': { uid: () => 'new-id' },
    '@/lib/limits': { LIMITS: { message: 4000 }, limitTyped: (_a: string, b: string) => b, overLimit: () => false },
    '@/components/safety/CrisisNotice': { CrisisNotice: 'CrisisNotice' }, '@/lib/coach': { looksLikeCrisis: () => false },
    '@/lib/moderation': { moderate: () => ({ level: 'ok', reasons: [] }) },
    '@/lib/refusedDraft': { restoreDraft: (_now: string, typed: string) => typed },
    '@/lib/pauseNotice': { pauseNoticeText: (m: any) => `notice-from:${m.postedBy ?? 'stored'}` },
    '@/store/FamilyStore': { useFamily: () => store },
    '@/store/careMap': careMap,
    '@/theme': { colors: {}, radius: {}, space: () => 0 },
  }).default;
  const render = () => { at = 0; const tree = Chat(); effects = []; return tree; };
  const findBy = (node: any, hit: (p: any) => boolean): any => {
    if (!node || typeof node !== 'object') return null;
    if (Array.isArray(node)) { for (const n of node) { const r = findBy(n, hit); if (r) return r; } return null; }
    if (node.props && hit(node.props)) return node.props;
    return findBy(node.props?.children, hit);
  };
  const texts = (node: any): string[] => {
    if (typeof node === 'string') return [node];
    if (!node || typeof node !== 'object') return [];
    if (Array.isArray(node)) return node.flatMap(texts);
    return texts(node.props?.children);
  };
  return { render, findBy, texts };
}

test('round 43: a refused pause keeps the sheet open and says why; a saved one closes it', async () => {
  const me = { id: 'mom', name: 'Maria', role: 'parent' };
  let answer: string | null = 'a pause notice starts with your own name';
  const saved: any[] = [];
  const store = { state: { familyId: 'f', chat: [], members: [me], care: undefined }, me, member: () => undefined, update: () => {}, save: async (fn: any) => { saved.push(fn({ chat: [] }).chat.at(-1)); return answer; } };
  const c = mountChat(store);
  c.findBy(c.render(), (p) => p.accessibilityLabel === 'pause.title').onPress();
  const sheet = () => c.findBy(c.render(), (p) => p.title === 'pause.title' && 'visible' in p);
  assert.equal(sheet().visible, true);
  await c.findBy(c.render(), (p) => p.title === 'pause.post').onPress();
  for (let i = 0; i < 3; i++) await tick();
  assert.equal(saved.length, 1);
  assert.equal(saved[0].memberId, 'system');
  assert.equal(saved[0].kind, 'pause');
  assert.ok(!('postedBy' in saved[0]));
  assert.equal(sheet().visible, true, 'still open to try again');
  assert.ok(c.texts(c.render()).includes('pause.nameChanged||'), 'says the name just changed');
  answer = null;
  await c.findBy(c.render(), (p) => p.title === 'pause.post').onPress();
  for (let i = 0; i < 3; i++) await tick();
  assert.equal(sheet().visible, false);
});

test('round 43: the chat shows a recorded pause from its poster, and an older one as stored', () => {
  const me = { id: 'mom', name: 'Maria', role: 'parent' };
  const chat = [
    { id: 'p1', memberId: 'system', kind: 'pause', text: 'Dad asked for a pause. Mom: I agreed.', at: '2026-11-01T00:00:00Z', postedBy: 'dad' },
    { id: 'p0', memberId: 'system', kind: 'pause', text: 'Old pause text', at: '2026-10-01T00:00:00Z' },
  ];
  const store = { state: { familyId: 'f', chat, members: [me], care: undefined }, me, member: () => undefined, update: () => {}, save: async () => null };
  const c = mountChat(store);
  const list = c.findBy(c.render(), (p) => typeof p.renderItem === 'function');
  const shown = list.data.map((item: any, index: number) => c.texts(list.renderItem({ item, index })).join(' '));
  assert.ok(shown.some((s: string) => s.includes('notice-from:dad')));
  assert.ok(shown.some((s: string) => s.includes('notice-from:stored')));
  assert.ok(!shown.some((s: string) => s.includes('Mom: I agreed')));
});
