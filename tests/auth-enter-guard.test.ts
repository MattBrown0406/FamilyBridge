// Enter in the password field (welcome) or the confirm field (reset password) goes through the same checks as the
// button: one request at a time, and nothing for a form that isn't valid yet.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deferred, loadModule, tick } from './helpers/module';

const hooks = () => {
  const slots: any[] = []; let at = 0; let effects: any[] = []; const prev: Record<number, any[]> = {};
  const react = {
    useState: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = typeof init === 'function' ? init() : init; return [slots[k], (v: any) => { slots[k] = typeof v === 'function' ? v(slots[k]) : v; }]; },
    useRef: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = { current: init }; return slots[k]; },
    useEffect: (fn: any, deps?: any[]) => { effects.push({ k: at++, fn, deps }); },
  };
  const run = (C: () => any) => { at = 0; effects = []; const tree = C(); for (const e of effects) { const p = prev[e.k]; if (!e.deps || !p || e.deps.some((d: any, j: number) => d !== p[j])) { prev[e.k] = e.deps; e.fn(); } } return tree; };
  return { react, run };
};
const el = (type: any, props: any) => ({ type, props });
const find = (n: any, pred: (p: any) => boolean): any => { if (!n || typeof n !== 'object') return null; if (Array.isArray(n)) { for (const x of n) { const r = find(x, pred); if (r) return r; } return null; } if (n.props && pred(n.props)) return n.props; return find(n.props?.children, pred); };

test('welcome: a double Enter signs up once, and Enter with a short password does nothing', async () => {
  const h = hooks();
  const answer = deferred<string | null>();
  const signUps: string[] = [];
  const { default: Welcome } = loadModule('app/welcome.tsx', { 'react-native-keyboard-controller': { KeyboardAwareScrollView: 'KASV' },
    'expo-linear-gradient': { LinearGradient: 'LG' }, react: h.react, 'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' },
    'expo-linking': { createURL: () => '' },
    '@/components/ChoicePressable': { ChoicePressable: 'P' }, 'react-native': { Image: 'Img', Linking: {}, Platform: { OS: 'ios' }, Pressable: 'P', ScrollView: 'SV', StyleSheet: { create: (x: any) => x }, Text: 'T', View: 'V' },
    'react-native-safe-area-context': { SafeAreaView: 'SA' }, 'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) },
    '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }), '@/lib/legal': { PRIVACY_URL: 'p', TERMS_URL: 't' },
    '@/lib/links': { APP_STORE_URL: 'https://x/app' }, '@/lib/pendingConnect': { readPendingInvite: async () => null, readPendingConnect: async () => null }, '@/lib/authErrors': { CONFIRM_EMAIL: 'confirm', friendlyAuthError: (m: string) => m },
    '@/lib/supabase': { supabase: { auth: {} } },
    '@/store/FamilyStore': { useFamily: () => ({ signIn: async () => null, signUp: async (e: string) => { signUps.push(e); return answer.promise; }, startDemo: () => {} }) },
    '@/theme': { colors: {}, radius: {}, space: () => 0 }, '../assets/logo.png': 1,
  });
  const render = () => h.run(Welcome);
  const field = (label: string) => find(render(), (p) => p.label === label);
  field('welcome.email').onChangeText('ann@example.org');
  field('welcome.password').onChangeText('short');
  await field('welcome.password').onSubmitEditing();
  assert.deepEqual(signUps, [], 'a password under 8 characters is not sent');
  field('welcome.password').onChangeText('long enough');
  const pw = field('welcome.password');
  const first = pw.onSubmitEditing();
  const second = pw.onSubmitEditing(); // a second Enter before the re-render
  await field('welcome.password').onSubmitEditing(); // and one after
  assert.deepEqual(signUps, ['ann@example.org'], 'one sign-up');
  answer.resolve(null); await first; await second; await tick();
  assert.equal(find(render(), (p) => p.title === 'welcome.createAccount').disabled, false);
});

test('reset password: a double Enter updates the password once', async () => {
  const h = hooks();
  const update = deferred<any>();
  const updates: string[] = [];
  const nav: string[] = [];
  const { default: Reset } = loadModule('app/reset-password.tsx', {
    'expo-linking': { useLinkingURL: () => 'x', getLinkingURL: () => 'x' },
    'expo-router': { router: { replace: (r: string) => nav.push(r) }, useNavigation: () => ({ setParams: () => {} }), Stack: { Screen: 'S' } },
    react: h.react, 'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' },
    'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) }, 'react-native': { ActivityIndicator: 'AI', Platform: { OS: 'ios' } },
    '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }), '@/lib/authErrors': { friendlyAuthError: (m: string) => m },
    '@/lib/resetLink': { ...loadModule('src/lib/resetLink.ts', {}), pickResetLink: () => ({}), resetLinkKey: () => 'k', sessionFromResetLink: async () => ({ user: { id: 'u1', email: 'ann@example.org' } }) },
    '@/lib/supabase': { supabase: { auth: { getSession: async () => ({ data: { session: { user: { id: 'u1' } } } }), updateUser: (a: any) => { updates.push(a.password); return update.promise; } } } },
    '@/store/FamilyStore': { useFamily: () => ({ signIn: async () => null }) },
    '@/theme': { colors: {}, space: () => 0 },
  });
  const render = () => h.run(Reset);
  render(); await tick(); await tick();
  find(render(), (p) => p.label === 'reset.new').onChangeText('new password');
  find(render(), (p) => p.label === 'reset.confirm').onChangeText('new password');
  const confirm = find(render(), (p) => p.label === 'reset.confirm');
  const a = confirm.onSubmitEditing();
  const b = confirm.onSubmitEditing();
  await find(render(), (p) => p.label === 'reset.confirm').onSubmitEditing();
  await tick(); // the save first checks that the link's account is still the one signed in
  assert.deepEqual(updates, ['new password']);
  update.resolve({ error: null }); await a; await b; await tick();
  assert.deepEqual(nav, ['/']);
});
