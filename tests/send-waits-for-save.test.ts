// Message boxes clear only once the message is saved: the care-team Thread (family and practice side) and the family
// chat keep the text, with the reason, when the store refuses it; Send is disabled while it waits; and a send that
// answers after more was typed doesn't wipe the new text.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as careMap from '../src/store/careMap';
import { loadModule, tick } from './helpers/module';

const el = (type: any, props: any) => ({ type, props });
const all = (n: any): any[] => (!n || typeof n !== 'object' ? [] : Array.isArray(n) ? n.flatMap(all) : [n, ...all(n.props?.children)]);
const hooks = () => {
  const slots: any[] = []; let at = 0;
  return {
    reset: () => { at = 0; },
    react: {
      useState: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = typeof init === 'function' ? init() : init; return [slots[k], (v: any) => (slots[k] = typeof v === 'function' ? v(slots[k]) : v)]; },
      useRef: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = { current: init }; return slots[k]; },
      useEffect: () => { at++; },
    },
  };
};
const deferred = <T,>() => { let resolve!: (v: T) => void; const p = new Promise<T>((r) => (resolve = r)); return { p, resolve }; };

function mountThread(onSend: (text: string) => any) {
  const h = hooks();
  const { Thread } = loadModule('src/components/care/Thread.tsx', {
    '@expo/vector-icons': { Ionicons: 'I' }, react: h.react, 'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' },
    'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) },
    'react-native': { Pressable: 'Pressable', StyleSheet: { create: (s: any) => s }, Text: 'Text', TextInput: 'TextInput', View: 'View' },
    '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }), '@/lib/dates': { fmtTime: () => '', relTime: () => '' },
    '@/lib/limits': { LIMITS: { message: 4000 }, limitTyped: (_a: string, b: string) => b, overLimit: () => false },
    '@/lib/moderation': { moderate: () => ({ level: 'ok', reasons: [] }) }, '@/theme': { colors: {}, radius: {}, space: () => 0 },
    '@/store/careMap': { isFormerStaff: () => false, serverNowMs: () => Date.now() },
  });
  const render = () => { h.reset(); return all(Thread({ messages: [], mineIs: 'family', nameOf: () => '', onSend, placeholder: 'p', empty: 'e' })); };
  const box = () => render().find((n) => n.type === 'TextInput');
  const sendBtn = () => render().find((n) => n.type === 'Pressable' && n.props.accessibilityLabel === 'common:actions.send');
  const smalls = () => render().filter((n) => n.type === 'Small').map((n) => n.props.children);
  return { box, sendBtn, smalls };
}

test('Thread: a refused send keeps the text and says it was not sent, with the reason', async () => {
  const m = mountThread(async () => ({ refused: true, reason: 'You are offline.' }));
  m.box().props.onChangeText('See you Tuesday');
  await m.sendBtn().props.onPress(); await tick();
  assert.equal(m.box().props.value, 'See you Tuesday');
  assert.ok(m.smalls().includes('notSent You are offline.'));
  assert.equal(m.sendBtn().props.disabled, false, 'Send works again');
});

test('Thread: Send is disabled while it waits; the box clears once it saved, but not text typed meanwhile', async () => {
  const d = deferred<null>();
  let sends = 0;
  const m = mountThread(() => { sends++; return d.p; });
  m.box().props.onChangeText('Hello');
  const pressed = m.sendBtn().props.onPress();
  assert.equal(m.sendBtn().props.disabled, true);
  assert.equal(m.box().props.value, 'Hello', 'not cleared before the save answers');
  m.sendBtn().props.onPress();
  d.resolve(null); await pressed; await tick();
  assert.equal(sends, 1);
  assert.equal(m.box().props.value, '');
  // Typed again while the second message is out: that text stays.
  const d2 = deferred<null>();
  const m2 = mountThread(() => d2.p);
  m2.box().props.onChangeText('First');
  const p2 = m2.sendBtn().props.onPress();
  m2.box().props.onChangeText('First, and more');
  d2.resolve(null); await p2; await tick();
  assert.equal(m2.box().props.value, 'First, and more');
});

function mountChat(answer: () => Promise<string | null>) {
  const h = hooks();
  const me = { id: 'mom', name: 'Maria', role: 'parent' };
  const store: any = { state: { familyId: 'f', members: [me], chat: [], chatBlockedCount: 0, care: null }, me, member: () => me };
  store.save = async (fn: any) => { const before = store.state; store.state = fn(store.state); const r = await answer(); if (r) store.state = before; return r; };
  store.update = (fn: any) => { void store.save(fn); };
  const Chat = loadModule('app/(tabs)/chat.tsx', {
    '@expo/vector-icons': { Ionicons: 'I' }, 'expo-router': { router: { push: () => {} } },
    react: h.react, 'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' },
    '@react-navigation/elements': { useHeaderHeight: () => 0 },
    'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) },
    'react-native': { FlatList: 'FlatList', KeyboardAvoidingView: 'KAV', Platform: { OS: 'web' }, Pressable: 'Pressable', StyleSheet: { create: (s: any) => s }, Text: 'Text', TextInput: 'TextInput', View: 'View' },
    '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }),
    '@/lib/dates': { dayKey: () => '2026-11-01', fmtDay: () => '', fmtTime: () => '' },
    '@/lib/errors': { friendlyError: (m: string) => `friendly:${m}` },
    '@/lib/familyGuard': { forFamily: (_f: any, fn: any) => fn }, '@/lib/id': { uid: () => 'new-id' },
    '@/lib/limits': { LIMITS: { message: 4000 }, limitTyped: (_a: string, b: string) => b, overLimit: () => false },
    '@/lib/moderation': { moderate: () => ({ level: 'ok', reasons: [] }) },
    '@/lib/pauseNotice': { pauseNoticeText: () => '' },
    '@/store/FamilyStore': { useFamily: () => store }, '@/store/careMap': careMap,
    '@/theme': { colors: {}, radius: {}, space: () => 0, textColor: (c: string) => c },
  }).default;
  const render = () => { h.reset(); return all(Chat()); };
  const box = () => render().find((n) => n.type === 'TextInput' && n.props.placeholder === 'placeholder');
  const sendBtn = () => render().find((n) => n.type === 'Pressable' && n.props.accessibilityLabel === 'common:actions.send');
  return { box, sendBtn, render, store };
}

test('family chat: a refused message stays in the box with the reason; a saved one clears it', async () => {
  let refuse: string | null = 'offline';
  const m = mountChat(async () => refuse);
  m.box().props.onChangeText('Dinner at 6?');
  await m.sendBtn().props.onPress(); await tick();
  assert.equal(m.box().props.value, 'Dinner at 6?');
  assert.ok(m.render().some((n) => n.type === 'Small' && n.props.children === 'friendly:offline'));
  assert.deepEqual(m.store.state.chat, []);
  refuse = null;
  await m.sendBtn().props.onPress(); await tick();
  assert.equal(m.box().props.value, '');
  assert.equal(m.store.state.chat.length, 1);
});

test('family chat: Send is disabled while it waits, and a second tap posts nothing more', async () => {
  const d = deferred<null>();
  const m = mountChat(() => d.p);
  m.box().props.onChangeText('Hi');
  const pressed = m.sendBtn().props.onPress();
  assert.equal(m.sendBtn().props.disabled, true);
  assert.equal(m.box().props.value, 'Hi');
  m.sendBtn().props.onPress();
  d.resolve(null); await pressed; await tick();
  assert.equal(m.store.state.chat.length, 1);
});
