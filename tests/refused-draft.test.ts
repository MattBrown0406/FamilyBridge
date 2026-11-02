// A refused or offline save used to throw away what was typed: the field cleared at once, the store rolled the edit
// back, and the text was gone. Every composer now goes by the save's own outcome, as GuidanceCard does.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadModule } from './helpers/module';
import { miniReact, nodes, texts } from './helpers/miniReact';
import * as refusedDraft from '../src/lib/refusedDraft';

const ui = new Proxy({}, { get: (_o, k) => String(k) });
const i18n = { useTranslation: () => ({ t: (k: string) => k }) };
const native = { ActivityIndicator: 'AI', Pressable: 'Pressable', Switch: 'Switch', StyleSheet: { create: (s: any) => s }, Text: 'Text', TextInput: 'TextInput', View: 'View' };
const limits = { LIMITS: { message: 4000, testNote: 500 }, limitTyped: (_a: string, b: string) => b, overLimit: () => false };
const later = () => { let resolve!: (v: any) => void; const promise = new Promise((r) => { resolve = r; }); return { promise, resolve }; };
const tick = () => new Promise((r) => setImmediate(r));

test('restoreDraft: the refused text comes back; anything typed since stays under it', () => {
  assert.equal(refusedDraft.restoreDraft('', 'first'), 'first');
  assert.equal(refusedDraft.restoreDraft('  ', 'first'), 'first');
  assert.equal(refusedDraft.restoreDraft('second', 'first'), 'first\nsecond');
});

function mountThread(onSend: (text: string) => any) {
  const m = miniReact();
  const { Thread } = loadModule('src/components/care/Thread.tsx', {
    '@expo/vector-icons': { Ionicons: 'I' }, react: m.react, 'react/jsx-runtime': { jsx: m.jsx, jsxs: m.jsx, Fragment: 'F' },
    'react-i18next': i18n, 'react-native': native, '@/components/ui': ui, '@/lib/dates': { fmtTime: () => '', relTime: () => '' },
    '@/lib/limits': limits, '@/lib/moderation': { moderate: () => null }, '@/lib/refusedDraft': refusedDraft,
    '@/store/careMap': { isFormerStaff: () => false, serverNowMs: () => 0 }, '@/theme': { textColor: (c: string) => c, colors: {}, radius: {}, space: () => 0 },
  });
  const view = () => nodes(m.render(() => Thread({ messages: [], mineIs: 'pro', nameOf: () => '', onSend, placeholder: 'p', empty: 'e' })));
  return {
    type: (v: string) => view().find((n) => n.type === 'TextInput').props.onChangeText(v),
    value: () => view().find((n) => n.type === 'TextInput').props.value,
    send: () => view().find((n) => n.type === 'Pressable').props.onPress(),
    says: (s: string) => texts(view()[0]).includes(s),
  };
}

test('Thread: refused puts the message back and says so; typing clears the note', async () => {
  const save = later(); const sent: string[] = [];
  const t = mountThread((x) => { sent.push(x); return save.promise; });
  t.type('hello');
  const sending = t.send();
  assert.equal(t.value(), '', 'clears for the next message');
  save.resolve('refused'); await sending;
  assert.deepEqual(sent, ['hello']);
  assert.equal(t.value(), 'hello');
  assert.ok(t.says('notSentKept'));
  t.type('hello!');
  assert.ok(!t.says('notSentKept'));
});

test('Thread: refused keeps what was typed meanwhile too; saved leaves the box as it is', async () => {
  const save = later();
  let t = mountThread(() => save.promise);
  t.type('first');
  const sending = t.send();
  t.type('second');
  save.resolve('refused'); await sending;
  assert.equal(t.value(), 'first\nsecond');
  t = mountThread(async () => 'saved');
  t.type('ok');
  await t.send();
  assert.equal(t.value(), '');
  assert.ok(!t.says('notSentKept'));
});

test('Thread on the family side: a void onSend still sends and clears, and a failed send keeps the text', async () => {
  let t = mountThread(() => undefined);
  t.type('from a family');
  await t.send();
  assert.equal(t.value(), '');
  t = mountThread(() => Promise.reject(new Error('offline')));
  t.type('from a family');
  await t.send();
  assert.equal(t.value(), 'from a family');
});

test('useCare.sendMessage answers refused when the family\'s save was refused', async () => {
  let refusal: string | null = 'permission denied';
  const care = loadModule('src/store/useCare.ts', {
    react: { useCallback: (f: any) => f }, '@/i18n': { t: (s: string) => s }, '@/lib/errors': { friendlyError: (s: string) => s }, '@/lib/id': { uid: () => 'id' },
    '@/lib/scores': { canManageFamily: () => true }, '@/lib/supabase': { supabase: null }, '@/store/careMap': { DEFAULT_SCOPES: {}, isLinkLive: () => true, messageTo: (x: any) => x, serverNowMs: () => 0 },
    '@/lib/purchases': { buyCrisisSession: async () => false, getCrisisPackage: async () => null },
    '@/store/FamilyStore': { useFamily: () => ({ state: {}, me: { id: 'm1' }, mode: 'synced', update: () => {}, save: async () => refusal, refresh: async () => {}, poll: async () => {} }) },
  }).useCare();
  assert.equal(await care.sendMessage('o', 'hi'), 'refused');
  refusal = null;
  assert.equal(await care.sendMessage('o', 'hi'), 'saved');
});

test('ProChat: a refused post puts back the text and the reply it was answering', async () => {
  const m = miniReact(); const save = later();
  const quoted = { id: 'c1', memberId: 'a', text: 'hi', at: '2026-10-01T00:00:00Z' };
  const row: any = { c: { link: { id: 'l1', scopes: { chat: true } }, family: { familyName: 'F', chat: [quoted], members: [{ id: 'a', name: 'Ana' }] } } };
  const { ProChat } = loadModule('src/components/pro/ProChat.tsx', {
    '@expo/vector-icons': { Ionicons: 'I' }, react: m.react, 'react/jsx-runtime': { jsx: m.jsx, jsxs: m.jsx, Fragment: 'F' },
    'react-i18next': i18n, 'react-native': native, '@/components/ui': ui, '@/lib/dates': { dayKey: () => 'd', fmtDay: () => '', fmtTime: () => '' }, '@/lib/id': { uid: () => 'id' },
    '@/lib/limits': limits, '@/lib/moderation': { moderate: () => ({ level: 'ok' }) }, '@/lib/refusedDraft': refusedDraft, '@/lib/pauseNotice': { pauseNoticeText: () => '' },
    '@/store/FamilyStore': { useFamily: () => ({ mode: 'demo' }) }, '@/store/ProStore': { usePro: () => ({ pro: { meId: 's1', org: { id: 'o1' } }, update: () => save.promise, poll: () => {}, staffName: () => '' }) },
    '@/store/careMap': { isFormerMember: () => false, isFormerStaff: () => false }, '@/theme': { textColor: (c: string) => c, colors: {}, radius: {}, space: () => 0 },
  });
  const view = () => m.render(() => ProChat({ row }));
  nodes(view()).find((n) => n.props?.accessibilityHint === 'chat.tapToReply').props.onPress();
  nodes(view()).find((n) => n.type === 'TextInput').props.onChangeText('see you Tuesday');
  const sending = nodes(view()).find((n) => n.props?.title === 'chat.post').props.onPress();
  assert.equal(nodes(view()).find((n) => n.type === 'TextInput').props.value, '');
  assert.ok(!texts(view()).includes('chat.replyingTo'), 'the reply is cleared meanwhile');
  save.resolve('refused'); await sending;
  assert.equal(nodes(view()).find((n) => n.type === 'TextInput').props.value, 'see you Tuesday');
  assert.ok(texts(view()).includes('chat.replyingTo'), 'still answering the same message');
  assert.ok(texts(view()).includes('notSavedKept'));
});

function mountTests(update: (fn: any) => any) {
  const m = miniReact();
  const row: any = { c: { link: { id: 'l1', scopes: { tests: true } }, family: { members: [{ id: 'r1', name: 'Sam' }], drugTests: [], labKits: [] } }, lovedOne: { id: 'r1', name: 'Sam' } };
  const { ProTests } = loadModule('src/components/pro/ProTests.tsx', {
    react: m.react, 'react/jsx-runtime': { jsx: m.jsx, jsxs: m.jsx, Fragment: 'F' }, 'react-i18next': i18n, 'react-native': native,
    '@/components/ConfirmButton': { ConfirmButton: 'CB' }, '@/components/ui': ui,
    '@/lib/dates': { addDays: (d: Date) => d, dayKey: () => '2026-11-01', fmtDay: () => '' }, '@/lib/limits': limits,
    '@/lib/drugTests': { negativeStreak: () => 0, newestFirst: () => 0, practiceCanCorrect: () => true, RESULT_COLOR: {}, SUBSTANCES: ['opioids'], testLogger: () => ({ by: 'staff', name: 'Kim' }) },
    '@/lib/scores': { recoveryMemberIds: () => ['r1'] }, '@/lib/id': { uid: () => 'new' }, '@/store/ProStore': { usePro: () => ({ pro: { org: { id: 'o1' }, meId: 's1' }, update, staffName: () => 'Kim' }) },
    '@/theme': { colors: {}, space: () => 0, textColor: (c: string) => c },
  });
  const view = () => nodes(m.render(() => ProTests({ row })));
  const sheet = () => view().find((n) => n.type === 'Sheet').props;
  return { view, sheet, press: (title: string) => view().find((n) => n.props?.title === title).props.onPress() };
}

test('ProTests: a refused test keeps the sheet and what\'s in it; it closes once the server has it', async () => {
  const save = later();
  let t = mountTests(() => save.promise);
  t.press('logProgramTest');
  t.view().find((n) => n.props?.label === 'sheet.note').props.onChangeText('collected at 9');
  const saving = t.press('saveResult');
  assert.equal(t.view().find((n) => n.props?.title === 'common:actions.oneMoment').props.disabled, true, 'one save at a time');
  save.resolve('refused'); await saving;
  assert.equal(t.sheet().visible, true);
  assert.equal(t.view().find((n) => n.props?.label === 'sheet.note').props.value, 'collected at 9');
  assert.ok(texts(t.view()[0]).includes('notSavedKept'));
  t = mountTests(async () => 'saved');
  t.press('logProgramTest');
  await t.press('saveResult');
  assert.equal(t.sheet().visible, false);
});

test('ProTests: a sheet closed while its save was on its way isn\'t reopened or cleared by the answer', async () => {
  const save = later();
  const t = mountTests(() => save.promise);
  t.press('logProgramTest');
  t.view().find((n) => n.props?.label === 'sheet.note').props.onChangeText('typed');
  const saving = t.press('saveResult');
  t.sheet().onClose();
  save.resolve('refused'); await saving; await tick();
  assert.equal(t.sheet().visible, false);
  assert.ok(!texts(t.view()[0]).includes('notSavedKept'));
});
