// AI consent sheet: when saving Agree fails, the sheet stays open with the reason (the action waits), Agree is
// disabled while it saves, and a retry that saves closes it and lets the action run.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadModule, tick } from './helpers/module';

function mount(results: ({ message: string } | null)[]) {
  const slots: any[] = []; let at = 0;
  const react = {
    createContext: (v: any) => ({ Provider: 'Provider', v }), useContext: () => null,
    useState: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = typeof init === 'function' ? init() : init; return [slots[k], (v: any) => { slots[k] = typeof v === 'function' ? v(slots[k]) : v; }]; },
    useRef: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = { current: init }; return slots[k]; },
    useEffect: () => { at++; }, useCallback: (f: any) => { at++; return f; }, useMemo: (f: any) => { at++; return f(); },
  };
  const el = (type: any, props: any) => ({ type, props });
  const updates: any[] = [];
  let gate: Promise<void> | null = null;
  const { AiConsentProvider } = loadModule('src/components/AiConsent.tsx', {
    '@react-native-async-storage/async-storage': { default: { getItem: async () => null, setItem: async () => {} } },
    '@expo/vector-icons': { Ionicons: 'I' }, react, 'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' },
    'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) },
    'react-native': { Linking: {}, Modal: 'Modal', Platform: { OS: 'web' }, ScrollView: 'SV', View: 'View' },
    '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }),
    '@/lib/authErrors': { friendlyAuthError: (m: string) => `friendly(${m})` }, '@/lib/legal': { PRIVACY_URL: 'p' },
    '@/lib/supabase': { supabase: { auth: {
      updateUser: async (u: any) => { updates.push(u); if (gate) await gate; return { error: results.shift() ?? null }; },
      refreshSession: async () => {},
    } } },
    '@/store/FamilyStore': { useFamily: () => ({ mode: 'synced', session: { user: { user_metadata: {} } } }) },
    '@/theme': { colors: {}, radius: {}, space: () => 0 },
  });
  const all = (n: any): any[] => (!n || typeof n !== 'object' ? [] : Array.isArray(n) ? n.flatMap(all) : [n, ...all(n.props?.children)]);
  const render = () => { at = 0; return all(AiConsentProvider({ children: null })); };
  const value = () => render().find((n) => n.type === 'Provider').props.value;
  const btn = (title: string) => render().find((n) => n.type === 'Button' && n.props.title === title);
  return { render, value, btn, updates, hold: () => { let open!: () => void; gate = new Promise((r) => { open = r; }); return () => { gate = null; open(); }; } };
}

test('a failed Agree keeps the sheet open with the reason; the retry saves, closes it and the action runs', async () => {
  const m = mount([{ message: 'Failed to fetch' }, null]);
  let answer: boolean | undefined;
  void m.value().request().then((v: boolean) => { answer = v; });
  assert.equal(m.render().find((n) => n.type === 'Modal').props.visible, true);
  await m.btn('agree').props.onPress(); await tick();
  let nodes = m.render();
  assert.equal(nodes.find((n) => n.type === 'Modal').props.visible, true, 'still open');
  assert.ok(nodes.some((n) => n.type === 'Small' && n.props.children === 'friendly(Failed to fetch)'));
  assert.equal(answer, undefined, 'the action is still waiting');
  await m.btn('agree').props.onPress(); await tick();
  nodes = m.render();
  assert.equal(nodes.find((n) => n.type === 'Modal').props.visible, false);
  assert.equal(answer, true);
  assert.equal(m.updates.length, 2);
});

test('Agree is disabled while it saves, and a second tap saves nothing more', async () => {
  const m = mount([null]);
  void m.value().request();
  const release = m.hold();
  const first = m.btn('agree').props.onPress();
  await tick();
  assert.equal(m.btn('agree').props.disabled, true);
  void m.btn('agree').props.onPress();
  release(); await first; await tick();
  assert.equal(m.updates.length, 1);
  assert.equal(m.render().find((n) => n.type === 'Modal').props.visible, false);
});
