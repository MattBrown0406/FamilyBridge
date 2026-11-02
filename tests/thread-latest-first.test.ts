// A long care conversation opens on its latest messages (right above the box) with "Show earlier" for the rest,
// instead of every message oldest-first down the page; a sent message joins the latest.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadModule } from './helpers/module';

function mount() {
  const slots: any[] = []; let at = 0;
  const react = {
    useState: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = typeof init === 'function' ? init() : init; return [slots[k], (v: any) => (slots[k] = typeof v === 'function' ? v(slots[k]) : v)]; },
    useRef: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = { current: init }; return slots[k]; },
  };
  const el = (type: any, props: any, key?: any) => ({ type, props, key });
  const { Thread } = loadModule('src/components/care/Thread.tsx', {
    '@expo/vector-icons': { Ionicons: 'I' }, react, 'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' },
    'react-i18next': { useTranslation: () => ({ t: (k: string, o?: any) => (o && 'count' in o ? `${k}#${o.count}` : k) }) },
    'react-native': { Pressable: 'P', StyleSheet: { create: (s: any) => s }, Text: 'Text', TextInput: 'TextInput', View: 'View' },
    '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }),
    '@/lib/dates': { fmtTime: () => '', relTime: () => '' },
    '@/lib/limits': { LIMITS: { message: 4000 }, limitTyped: (_a: string, b: string) => b, overLimit: () => false },
    '@/lib/moderation': { moderate: () => null },
    '@/store/careMap': { isFormerStaff: () => false, serverNowMs: () => Date.now() },
    '@/theme': { colors: {}, radius: {}, space: () => 0 },
  });
  const all = (n: any): any[] => (!n || typeof n !== 'object' ? [] : Array.isArray(n) ? n.flatMap(all) : [n, ...all(n.props?.children)]);
  const render = (messages: any[]) => { at = 0; return all(Thread({ messages, mineIs: 'family', nameOf: () => 'Ana', onSend: () => {}, placeholder: '', empty: '' })); };
  const texts = (messages: any[]) => render(messages).filter((n) => n.type === 'Text').map((n) => n.props.children);
  const earlier = (messages: any[]) => render(messages).find((n) => n.type === 'Button' && String(n.props.title).startsWith('showEarlier'))?.props;
  return { texts, earlier };
}
const msgs = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `m${i}`, familyId: 'f', orgId: 'o', senderMemberId: 'mom', text: `msg ${i}`, at: new Date(Date.UTC(2026, 9, 1) + i * 60e3).toISOString() }));

test('a 120-message thread shows the latest 50, then 50 more per "Show earlier"', () => {
  const m = mount(); const list = msgs(120);
  const first = m.texts(list);
  assert.equal(first.length, 50);
  assert.equal(first[0], 'msg 70');
  assert.equal(first[49], 'msg 119', 'the newest is last, right above the box');
  assert.equal(m.earlier(list).title, 'showEarlier#50');
  m.earlier(list).onPress();
  assert.equal(m.texts(list)[0], 'msg 20');
  assert.equal(m.earlier(list).title, 'showEarlier#20');
  m.earlier(list).onPress();
  assert.equal(m.texts(list).length, 120);
  assert.equal(m.earlier(list), undefined);
  const sent = [...list, { ...list[0], id: 'new', text: 'just sent', at: new Date(Date.UTC(2026, 10, 1)).toISOString() }];
  assert.equal(m.texts(sent).at(-1), 'just sent');
});

test('a short thread shows everything with no "Show earlier"', () => {
  const m = mount();
  assert.equal(m.texts(msgs(3)).length, 3);
  assert.equal(m.earlier(msgs(3)), undefined);
  for (const l of ['en', 'es']) {
    const c = JSON.parse(readFileSync(`src/locales/${l}/careTeam.json`, 'utf8'));
    assert.ok(c.showEarlier_one && c.showEarlier_other, l);
  }
});
