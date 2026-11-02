// The welcome screen's Sign in / Create account switch and its Terms and Privacy links can be reached by keyboard on
// the web: the switch is two Pressables (role tab, aria-selected) in a tablist, and the links are real <a> links.
// Text with onPress gets no tab stop from react-native-web, so a keyboard user could never reach Sign in.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { loadModule } from './helpers/module';

const el = (type: any, props: any) => ({ type, props });
const all = (n: any, out: any[] = []): any[] => { if (!n || typeof n !== 'object') return out; if (Array.isArray(n)) { n.forEach((x) => all(x, out)); return out; } if (n.props) out.push(n); all(n.props?.children, out); return out; };

function welcome(os: string) {
  const slots: any[] = []; let at = 0; const opened: string[] = [];
  const react = {
    useState: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = init; return [slots[k], (v: any) => { slots[k] = typeof v === 'function' ? v(slots[k]) : v; }]; },
    useRef: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = { current: init }; return slots[k]; },
    useEffect: () => {},
  };
  const { default: Welcome } = loadModule('app/welcome.tsx', { 'react-native-keyboard-controller': { KeyboardAwareScrollView: 'KASV' },
    'expo-linear-gradient': { LinearGradient: 'LG' }, react, 'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' },
    'expo-linking': { createURL: () => '' },
    '@/components/ChoicePressable': { ChoicePressable: 'P' }, 'react-native': { Image: 'Img', Linking: { openURL: async (u: string) => { opened.push(u); } }, Platform: { OS: os }, Pressable: 'P', ScrollView: 'SV', StyleSheet: { create: (x: any) => x }, Text: 'T', View: 'V' },
    'react-native-safe-area-context': { SafeAreaView: 'SA' }, 'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) },
    '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }), '@/lib/legal': { PRIVACY_URL: 'https://x/privacy', TERMS_URL: 'https://x/terms' },
    '@/lib/links': { APP_STORE_URL: 'https://x/app' }, '@/lib/pendingConnect': { readPendingInvite: async () => null, readPendingConnect: async () => null }, '@/lib/authErrors': { CONFIRM_EMAIL: 'c', friendlyAuthError: (m: string) => m },
    '@/lib/supabase': { supabase: { auth: {} } },
    '@/store/FamilyStore': { useFamily: () => ({ signIn: async () => null, signUp: async () => null, startDemo: () => {} }) },
    '@/theme': { colors: {}, radius: {}, space: () => 0 }, '../assets/logo.png': 1,
  });
  return { render: () => { at = 0; return all(Welcome()); }, opened };
}

test('the sign-up / sign-in switch is a tablist of Pressable tabs with aria-selected', () => {
  const w = welcome('web');
  let nodes = w.render();
  assert.ok(nodes.some((n) => n.type === 'V' && n.props.role === 'tablist'));
  let tabs = nodes.filter((n) => n.props.role === 'tab');
  assert.deepEqual(tabs.map((n) => [n.type, n.props['aria-selected']]), [['P', true], ['P', false]]);
  assert.equal(nodes.some((n) => n.type === 'T' && n.props.onPress), false, 'no Text with onPress left');
  tabs[1].props.onPress();
  nodes = w.render();
  tabs = nodes.filter((n) => n.props.role === 'tab');
  assert.deepEqual(tabs.map((n) => n.props['aria-selected']), [false, true]);
  assert.ok(nodes.some((n) => n.props.title === 'welcome.forgot'), 'Sign in (and Forgot password) reached');
});

test('Terms and Privacy are links: an <a href> on the web, a tap that opens the browser on a phone', () => {
  const links = (os: string) => welcome(os).render().filter((n) => n.props.role === 'link');
  const web = links('web');
  assert.deepEqual(web.map((n) => n.props.href), ['https://x/terms', 'https://x/privacy']);
  for (const n of web) { assert.equal(n.props.hrefAttrs.target, '_blank'); assert.equal(n.props.onPress, undefined, 'no second open'); }
  const w = welcome('ios');
  const phone = w.render().filter((n) => n.props.role === 'link');
  phone[0].props.onPress();
  assert.deepEqual(w.opened, ['https://x/terms']);
  assert.equal(phone[0].props.href, undefined);
});

test('react-native-web renders those as keyboard-reachable elements', () => {
  const req = createRequire(import.meta.url);
  const React = req('react');
  const { renderToStaticMarkup } = req('react-dom/server');
  const { Pressable, Text, View } = req('react-native-web/dist/cjs/index.js');
  const h = React.createElement;
  const tabs = renderToStaticMarkup(h(View, { role: 'tablist' }, h(Pressable, { role: 'tab', 'aria-selected': true, onPress: () => {} }, h(Text, null, 'Sign in'))));
  assert.match(tabs, /role="tablist"/);
  assert.match(tabs, /role="tab" aria-selected="true" tabindex="0"/);
  const link = renderToStaticMarkup(h(Text, { role: 'link', href: 'https://x/terms', hrefAttrs: { target: '_blank', rel: 'noopener noreferrer' } }, 'Terms'));
  assert.match(link, /^<a [^>]*href="https:\/\/x\/terms"/);
  assert.match(link, /target="_blank"/);
  // What the old switch rendered: a div with no tab stop.
  assert.doesNotMatch(renderToStaticMarkup(h(Text, { accessibilityRole: 'tab', onPress: () => {} }, 'Sign in')), /tabindex/);
});
