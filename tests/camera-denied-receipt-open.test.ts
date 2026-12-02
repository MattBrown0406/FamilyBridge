// L2: camera access refused is said (allow it in Settings), not taken for a cancel, for receipts and documents.
// L3: a receipt photo opened after its signed address (an hour) has run out gets a new one first.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadModule } from './helpers/module';

const denied = { UIImagePickerPreferredAssetRepresentationMode: { Compatible: 'compatible' }, requestCameraPermissionsAsync: async () => ({ granted: false }), launchCameraAsync: async () => { throw new Error('not reached'); }, launchImageLibraryAsync: async () => ({ canceled: true, assets: [] }) };
const el = (type: any, props: any) => ({ type, props });
const all = (n: any): any[] => (!n || typeof n !== 'object' ? [] : Array.isArray(n) ? n.flatMap(all) : [n, ...all(n.props?.children)]);

test('pickReceipt and pickPhotos throw camera-denied when camera access is refused', async () => {
  const receipts = loadModule('src/lib/receipts.ts', { 'expo-image-picker': denied, 'react-native': { Platform: { OS: 'ios' } }, '@/lib/webImagePick': { pickWebImages: async () => [] }, '@/lib/supabase': { supabase: null } });
  await assert.rejects(receipts.pickReceipt('camera'), /camera-denied/);
  assert.equal(await receipts.pickReceipt('library'), null, 'a cancel is still a cancel');
  const doc = loadModule('src/lib/docAi.ts', {
    'expo-document-picker': {}, 'expo-file-system/legacy': {}, 'expo-image-picker': denied, 'react-native': { Platform: { OS: 'ios' } },
    '@/i18n': { __esModule: true, default: { t: (k: string) => k, language: 'en' } }, '@/lib/errors': { aiFailureText: () => 'x', functionFailure: async () => ({}) }, '@/lib/supabase': { supabase: null },
  });
  await assert.rejects(doc.pickPhotos(true), /camera-denied/);
});

function hooks() {
  const slots: any[] = []; let at = 0; const effects: (() => void)[] = [];
  return {
    reset: () => { at = 0; }, flush: () => { while (effects.length) effects.shift()!(); },
    react: {
      useState: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = init; return [slots[k], (v: any) => (slots[k] = typeof v === 'function' ? v(slots[k]) : v)]; },
      useRef: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = { current: init }; return slots[k]; },
      useEffect: (fn: () => any, deps: any[]) => { const k = at++; if (!slots[k] || slots[k].deps.some((d: any, i: number) => d !== deps[i])) { slots[k] = { deps }; effects.push(fn); } },
    },
  };
}
// The receipt (or bill) photo and its opening moved into MoneyFile (proof for money requests); the tests below mount it.
function receiptCard(request: any, io: { pick?: () => Promise<any>; sign: () => Promise<string | null>; opened: string[]; os?: string; window?: any }) {
  const h = hooks();
  const { MoneyFile } = loadModule('src/components/MoneyFile.tsx', {
    react: h.react, 'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' }, 'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) },
    'react-native': { Image: 'Image', Linking: { openURL: async (u: string) => { io.opened.push(u); } }, Platform: { OS: io.os ?? 'ios' }, Pressable: 'Pressable', View: 'View' },
    '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }),
    '@/lib/receipts': { receiptShown: (p: any) => !!p, receiptUrl: () => io.sign() },
    '@/store/FamilyStore': { useFamily: () => ({ state: { familyId: 'f1' }, mode: 'synced' }) }, '@/theme': { colors: {}, radius: {} },
  }, io.window ? { window: io.window } : {});
  const render = () => { h.reset(); const out = all(MoneyFile({ path: request.receiptPath, label: 'openPhoto' })); h.flush(); return out; };
  return { render };
}
function receiptAttach(request: any, io: { pick: () => Promise<any> }) {
  const h = hooks();
  const me = { id: 'jo', role: 'recovery', userId: 'u' };
  const { ReceiptAttach } = loadModule('src/components/ReceiptAttach.tsx', {
    react: h.react, 'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' }, 'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) },
    'react-native': { Platform: { OS: 'ios' }, View: 'View' }, '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }),
    '@/components/MoneyCheckNote': { MoneyCheckNote: 'MoneyCheckNote' }, '@/components/MoneyFile': { MoneyFile: 'MoneyFile' },
    '@/lib/dates': { dayKey: () => '2026-11-02' }, '@/lib/errors': { friendlyError: (m: string) => m }, '@/lib/familyGuard': { forFamily: (_f: any, fn: any) => fn },
    '@/lib/receipts': { pickMoneyFile: io.pick, requestMoneyCheck: async () => true, checkOnce: async () => true, checkWithRetry: async () => true, markSaving: () => {}, uploadReceipt: async () => 'p' }, '@/lib/scores': { moneyApprovers: () => [] }, '@/lib/supabase': { supabase: null },
    '@/store/FamilyStore': { useFamily: () => ({ state: { familyId: 'f1', members: [me], financeRequests: [request], financeRules: {} }, me, member: () => me, mode: 'synced', update: () => {}, save: async () => null, poll: async () => {} }) },
    '@/theme': { colors: {} },
  });
  const render = () => { h.reset(); const out = all(ReceiptAttach({ request })); h.flush(); return out; };
  return { render };
}
const tick = () => new Promise((r) => setTimeout(r, 0));

test('ReceiptAttach: camera refused says to allow it in Settings', async () => {
  const c = receiptAttach({ id: 'r1', requesterId: 'jo', status: 'approved', receiptOwed: true, category: 'fuel', amount: 60 }, { pick: async () => { throw new Error('camera-denied'); } });
  await c.render().find((n) => n.props?.title === 'takePhoto').props.onPress();
  assert.ok(c.render().some((n) => n.props?.children === 'cameraDenied'));
});

test('MoneyFile (receipt): an address older than 50 minutes is signed again before it opens; a fresh one opens as is', async (t) => {
  let n = 0; const opened: string[] = [];
  let now = Date.parse('2026-11-02T10:00:00Z');
  t.mock.method(Date, 'now', () => now);
  const c = receiptCard({ id: 'r1', receiptPath: 'f1/r1.jpg' }, { sign: async () => `https://s/${++n}`, opened });
  c.render(); await tick();
  const press = () => c.render().find((x) => x.props?.accessibilityLabel === 'openPhoto').props.onPress();
  await press();
  assert.deepEqual(opened, ['https://s/1'], 'a fresh address opens at once');
  now += 61 * 60e3;
  await press();
  assert.deepEqual(opened, ['https://s/1', 'https://s/2'], 'an expired one is signed again first');
  assert.equal(n, 2);
});

test('MoneyFile (receipt): a failed re-sign says so', async (t) => {
  let now = Date.parse('2026-11-02T10:00:00Z');
  t.mock.method(Date, 'now', () => now);
  let ok = true; const opened: string[] = [];
  const c = receiptCard({ id: 'r1', receiptPath: 'f1/r1.jpg' }, { sign: async () => (ok ? 'https://s/1' : null), opened });
  c.render(); await tick();
  ok = false; now += 61 * 60e3;
  await c.render().find((x) => x.props?.accessibilityLabel === 'openPhoto').props.onPress();
  assert.deepEqual(opened, []);
  assert.ok(c.render().some((x) => x.props?.children === 'openFailed'));
});

// Round 61: on the web, an expired address is signed again with a window already opened in the tap (a window opened
// after the wait is blocked); the window is sent there, or closed if signing fails.
function fakeWindow() {
  const wins: any[] = [];
  return { wins, window: { open: (u: string, target: string) => { const w: any = { u, target, opener: 'me', closed: false, location: { href: '' }, close() { w.closed = true; } }; wins.push(w); return w; } } };
}
test('MoneyFile (receipt) on the web: an expired address opens a window in the tap, then sends it to the new address', async (t) => {
  let now = Date.parse('2026-11-02T10:00:00Z');
  t.mock.method(Date, 'now', () => now);
  let n = 0; const opened: string[] = []; const fw = fakeWindow();
  let release: () => void = () => {};
  const c = receiptCard({ id: 'r1', receiptPath: 'f1/r1.jpg' }, { os: 'web', window: fw.window, opened, sign: async () => { if (++n > 1) await new Promise<void>((r) => { release = r; }); return `https://s/${n}`; } });
  c.render(); await tick();
  now += 61 * 60e3;
  const done = c.render().find((x) => x.props?.accessibilityLabel === 'openPhoto').props.onPress();
  assert.equal(fw.wins.length, 1, 'the window is opened in the tap, before the new address is made');
  assert.equal(fw.wins[0].opener, null);
  release(); await done;
  assert.equal(fw.wins[0].location.href, 'https://s/2');
  assert.deepEqual(opened, [], 'no second window');
});
test('MoneyFile (receipt) on the web: a failed re-sign closes the window it opened and says so', async (t) => {
  let now = Date.parse('2026-11-02T10:00:00Z');
  t.mock.method(Date, 'now', () => now);
  let ok = true; const fw = fakeWindow();
  const c = receiptCard({ id: 'r1', receiptPath: 'f1/r1.jpg' }, { os: 'web', window: fw.window, opened: [], sign: async () => (ok ? 'https://s/1' : null) });
  c.render(); await tick();
  ok = false; now += 61 * 60e3;
  await c.render().find((x) => x.props?.accessibilityLabel === 'openPhoto').props.onPress();
  assert.equal(fw.wins[0].closed, true);
  assert.ok(c.render().some((x) => x.props?.children === 'openFailed'));
});
test('MoneyFile (receipt): when the first signing failed, the grey square is a button that signs again', async () => {
  let ok = false; const opened: string[] = [];
  const c = receiptCard({ id: 'r1', receiptPath: 'f1/r1.jpg' }, { opened, sign: async () => (ok ? 'https://s/2' : null) });
  c.render(); await tick();
  const square = () => c.render().find((x) => x.type === 'Pressable' && x.props?.accessibilityLabel === 'openPhoto');
  assert.ok(square(), 'pressable with a label');
  await square().props.onPress();
  assert.ok(c.render().some((x) => x.props?.children === 'openFailed'), 'a second failure says so');
  ok = true;
  await square().props.onPress();
  assert.deepEqual(opened, ['https://s/2']);
  assert.ok(c.render().some((x) => x.type === 'Image'), 'the photo shows once signed');
});

test('DocSource shows the camera line; the keys are in en and es', () => {
  assert.match(readFileSync('src/components/docs/DocSource.tsx', 'utf8'), /m === 'camera-denied' \? t\('source\.cameraDenied'\)/);
  for (const l of ['en', 'es']) {
    const r = JSON.parse(readFileSync(`src/locales/${l}/receipts.json`, 'utf8'));
    const a = JSON.parse(readFileSync(`src/locales/${l}/aftercare.json`, 'utf8'));
    assert.ok(r.cameraDenied && r.openFailed && a.source.cameraDenied, l);
  }
});
