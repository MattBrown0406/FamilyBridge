// Outreach, web "Send from my phone": with no share sheet the message is copied and the screen says to paste it into
// their messages (or that it couldn't be copied); a copy alone isn't logged as reaching out. A share that is closed,
// refused or fails isn't logged either; one that goes through is.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { loadModule, tick } from './helpers/module';

const source = (p: string) => (process.env.AUDIT_BASELINE ? execFileSync('git', ['show', `${process.env.AUDIT_BASELINE}:${p}`], { encoding: 'utf8' }) : readFileSync(p, 'utf8'));

function mount() {
  const slots: any[] = []; let at = 0;
  const react = {
    useState: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = typeof init === 'function' ? init() : init; return [slots[k], (v: any) => (slots[k] = typeof v === 'function' ? v(slots[k]) : v)]; },
    useRef: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = { current: init }; return slots[k]; },
    useEffect: () => {},
  };
  const el = (type: any, props: any, key?: any) => ({ type, props, key });
  const me = { id: 'dana', name: 'Dana', role: 'parent' };
  let state: any = { familyId: 'f1', members: [me], outreach: [], conversations: [], outreachRotation: {} };
  const deps: Record<string, any> = {};
  for (const m of source('app/tools/outreach.tsx').matchAll(/from '([^']+)'/g)) deps[m[1]] = new Proxy({}, { get: (_o, k) => String(k) });
  Object.assign(deps, {
    react, 'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' }, 'react-i18next': { useTranslation: () => ({ t: (k: string) => k, i18n: { language: 'en' } }) },
    'expo-router': { Stack: { Screen: 'S' }, router: {} },
    'react-native': { Platform: { OS: 'web' }, Pressable: 'Pressable', Share: {}, StyleSheet: { create: (x: any) => x }, Switch: 'Switch', Text: 'Text', View: 'View' },
    '@/components/AiConsent': { useAiConsent: () => ({}) }, '@/components/PlusUpsell': { FreeLeft: 'FL', PlusUpsell: 'PU', usePlus: () => true },
    '@/lib/coach': { looksLikeCrisis: () => false }, '@/components/safety/CrisisNotice': { CrisisNotice: 'CrisisNotice' },
    '@/lib/freeAi': { useFreeAi: () => ({ checkUsedUp: async () => false, left: null }) }, '@/components/together/useTogether': { useTogether: () => ({ lovedName: 'Jo', helper: true }) },
    '@/lib/dates': { dayKey: () => '2026-11-02', relTime: () => '' }, '@/lib/id': { uid: () => 'o1' }, '@/lib/limits': { clip: (x: string) => x },
    '@/lib/safety': { contactLoad: () => ({ busy: false }), contactsSince: () => [], onDuty: () => undefined, textTips: () => [] },
    '@/store/FamilyStore': { useFamily: () => ({ state, me, member: () => me, update: (fn: any) => { state = fn(state); }, save: async (fn: any) => { state = fn(state); return null; }, mode: 'synced' }) },
    '@/theme': { colors: {}, radius: {}, space: () => 0 },
  });
  const { default: Outreach } = loadModule('app/tools/outreach.tsx', deps);
  const all = (n: any): any[] => (!n || typeof n !== 'object' ? [] : Array.isArray(n) ? n.flatMap(all) : [n, ...all(n.props?.children)]);
  const render = () => { at = 0; return all(Outreach()); };
  const type = (v: string) => render().find((n) => n.type === 'Field' && n.props.placeholder === 'outreach.placeholder').props.onChangeText(v);
  const send = async () => { await render().find((n) => n.type === 'Button' && n.props.title === 'outreach.send').props.onPress(); await tick(); };
  const shows = (k: string) => render().some((n) => n.type === 'Small' && n.props.children === k);
  return { type, send, shows, outreach: () => state.outreach };
}
function withNavigator(nav: any, fn: () => Promise<void>) {
  const before = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', { value: nav, configurable: true, writable: true });
  return fn().finally(() => { if (before) Object.defineProperty(globalThis, 'navigator', before); else delete (globalThis as any).navigator; });
}

test('no share sheet: copied, says to paste it, and nothing is logged as sent', () => withNavigator({ clipboard: { writeText: async () => {} } }, async () => {
  const m = mount();
  m.type('Thinking of you today.');
  await m.send();
  assert.ok(m.shows('outreach.copied'));
  assert.ok(!m.shows('outreach.sent'));
  assert.deepEqual(m.outreach(), []);
}));

test('no share sheet and the copy fails: says so, nothing logged', () => withNavigator({ clipboard: { writeText: async () => { throw new Error('denied'); } } }, async () => {
  const m = mount();
  m.type('Thinking of you today.');
  await m.send();
  assert.ok(m.shows('outreach.copyFailed'));
  assert.ok(!m.shows('outreach.copied') && !m.shows('outreach.sent'));
  assert.deepEqual(m.outreach(), []);
}));

test('a share that fails for any reason is not logged; one that goes through is', () => withNavigator({ share: async () => { throw Object.assign(new Error('x'), { name: 'NotAllowedError' }); } }, async () => {
  const m = mount();
  m.type('Thinking of you today.');
  await m.send();
  assert.deepEqual(m.outreach(), []);
  assert.ok(!m.shows('outreach.sent'));
  (globalThis as any).navigator = { share: async () => {} };
  await m.send();
  assert.equal(m.outreach().length, 1);
  assert.ok(m.shows('outreach.sent'));
}));

test('en and es have the copy notes', () => {
  for (const l of ['en', 'es']) {
    const o = JSON.parse(source(`src/locales/${l}/safety.json`)).outreach;
    assert.ok(o.copied && o.copyFailed, l);
  }
});
