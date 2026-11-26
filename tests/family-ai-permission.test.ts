// The family decides, per practice, whether AI may be used on what they share (off by default). Family side: a switch
// in Privacy for approvers. Practice side: a calm "this family hasn't turned AI on", from the link or from the server's
// family_ai_off, never a generic error.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { deferred, loadModule } from './helpers/module';
import { miniReact, nodes, texts } from './helpers/miniReact';
import { ALL_ON, mountFile } from './helpers/familyFile';

function familyScreen(o: { aiAllowed?: boolean; canDecide?: boolean; setLinkAi?: (id: string, on: boolean) => Promise<string | null>; expired?: boolean } = {}) {
  const m = miniReact();
  const link = { id: 'l1', orgId: 'o1', status: 'active', kind: 'ongoing', scopes: {}, guidance: '', aiAllowed: o.aiAllowed };
  const care = { links: [link], orgs: [{ id: 'o1', name: 'Alpha', kind: 'therapist' }], staff: [], messages: [], tasks: [], sessions: [], access: [], handoffs: [] };
  const { default: Screen } = loadModule('app/tools/professional/[orgId].tsx', {
    '@expo/vector-icons': { Ionicons: 'I' }, '@/store/careMap': { isLinkLive: () => !o.expired, serverNowMs: (n = Date.now()) => n },
    'expo-router': { Stack: { Screen: 'S' }, router: {}, useLocalSearchParams: () => ({ orgId: 'o1' }) },
    react: m.react, 'react/jsx-runtime': { jsx: m.jsx, jsxs: m.jsx, Fragment: 'F' },
    'react-i18next': { useTranslation: () => ({ t: (k: string, a?: any) => (a?.name ? `${k}:${a.name}` : k) }) }, 'react-native': { Switch: 'Switch', View: 'V' },
    '@/components/care/Segmented': { Segmented: 'Seg' }, '@/components/care/ScopeToggles': { ScopeToggles: 'ST' }, '@/components/care/TaskList': { TaskList: 'TL' }, '@/components/care/Thread': { Thread: 'TH' },
    '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }),
    '@/lib/dates': { fmtWhen: () => '', relTime: () => '' }, '@/lib/errors': { friendlyError: () => 'auth:errors.generic' },
    '@/lib/handoffs': { familyPendingHandoffs: () => [] }, '@/lib/signals': { medianReplyHours: () => null }, '@/lib/useNow': { useNow: () => Date.now() },
    '@/store/FamilyStore': { useFamily: () => ({ member: () => undefined, me: { id: 'm1' } }) }, '@/components/care/HandoffReview': { HandoffReview: 'HR' },
    '@/store/useCare': { useCare: () => ({ care, canDecide: o.canDecide ?? true, sendMessage: async () => 'saved', toggleTask: async () => null, canToggleTask: () => false, setScopes: async () => null, setLinkAi: o.setLinkAi ?? (async () => null), disconnect: async () => null }) },
    '@/theme': { colors: {}, space: () => 0 },
  });
  const view = () => m.render(() => Screen());
  nodes(view()).find((n) => n.type === 'Seg').props.onChange('privacy');
  return { view, sw: () => nodes(view()).find((n) => n.type === 'Switch') };
}

test('family: the switch is off by default and calls set_link_ai through the store', async () => {
  const calls: any[] = []; const save = deferred<string | null>();
  const s = familyScreen({ setLinkAi: (id, on) => { calls.push([id, on]); return save.promise; } });
  assert.equal(s.sw().props.value, false);
  assert.equal(s.sw().props.accessibilityLabel, 'aiPermission.title');
  assert.ok(texts(s.view()).includes('aiPermission.body:Alpha'), 'the copy names the practice');
  const changing = s.sw().props.onValueChange(true);
  assert.equal(s.sw().props.value, true, 'shows what it is going to');
  assert.equal(s.sw().props.disabled, true, 'one save at a time');
  save.resolve(null); await changing;
  assert.deepEqual(calls, [['l1', true]]);
  assert.equal(s.sw().props.disabled, false);
});

test('family: only approvers can change it, an ended session can\'t, and a refusal says so and shows the link\'s own value', async () => {
  assert.equal(familyScreen({ canDecide: false, aiAllowed: true }).sw().props.disabled, true);
  assert.equal(familyScreen({ canDecide: false, aiAllowed: true }).sw().props.value, true);
  const s = familyScreen({ setLinkAi: async () => 'nope' });
  await s.sw().props.onValueChange(true);
  assert.equal(s.sw().props.value, false);
  assert.ok(texts(s.view()).includes('nope'));
});

test('the consent copy names Anthropic in both languages', () => {
  for (const l of ['en', 'es']) {
    const c = JSON.parse(readFileSync(`src/locales/${l}/careTeam.json`, 'utf8')).aiPermission;
    assert.match(c.body, /Anthropic/);
    assert.match(c.body, /\{\{name\}\}/);
    assert.ok(c.title);
  }
});

function useCareWith(mode: string, rpc: (n: string, a: any) => Promise<any>) {
  let state: any = { care: { links: [{ id: 'l1', aiAllowed: false }], orgs: [], staff: [], tasks: [], messages: [], sessions: [], access: [] } };
  let refreshed = 0;
  const care = loadModule('src/store/useCare.ts', {
    react: { useCallback: (f: any) => f }, '@/i18n': { t: (s: string) => s }, '@/lib/errors': { friendlyError: (s: string) => `friendly:${s}` }, '@/lib/id': { uid: () => 'id' },
    '@/lib/scores': { canManageFamily: () => true }, '@/lib/supabase': { supabase: { rpc } }, '@/store/careMap': { DEFAULT_SCOPES: {}, isLinkLive: () => true, messageTo: (x: any) => x, serverNowMs: () => 0 },
    '@/lib/purchases': { buyCrisisSession: async () => false, getCrisisPackage: async () => null },
    '@/store/FamilyStore': { useFamily: () => ({ state, me: { id: 'm1' }, mode, update: (fn: any) => { state = fn(state); }, save: async () => null, refresh: async () => { refreshed++; }, poll: async () => {} }) },
  }).useCare();
  return { care, state: () => state, refreshed: () => refreshed };
}

test('useCare.setLinkAi: the RPC with its contract\'s arguments, then a read; a refusal comes back friendly; the demo changes locally', async () => {
  const calls: any[] = [];
  let u = useCareWith('synced', async (n, a) => { calls.push([n, a]); return { error: null }; });
  assert.equal(await u.care.setLinkAi('l1', true), null);
  assert.deepEqual(calls, [['set_link_ai', { p_link: 'l1', p_allowed: true }]]);
  assert.equal(u.refreshed(), 1);
  u = useCareWith('synced', async () => ({ error: { message: 'only a parent' } }));
  assert.equal(await u.care.setLinkAi('l1', true), 'friendly:only a parent');
  assert.equal(u.refreshed(), 0);
  u = useCareWith('demo', async () => { throw new Error('the demo reaches no server'); });
  assert.equal(await u.care.setLinkAi('l1', true), null);
  assert.equal(u.state().care.links[0].aiAllowed, true);
});

test('askProAssistant surfaces family_ai_off as a code; other failures stay plain', async () => {
  const fail = (status: number, body: any) => ({ data: null, error: { context: new Response(JSON.stringify(body), { status }) } });
  let answer: any = fail(403, { error: 'family_ai_off' });
  const lib = loadModule('src/lib/proAssistant.ts', {
    '@/i18n': { default: { t: (k: string) => k, language: 'en' }, __esModule: true },
    '@/lib/errors': loadModule('src/lib/errors.ts', { '@/i18n': { default: { t: (k: string) => k }, __esModule: true } }),
    '@/lib/supabase': { supabase: { functions: { invoke: async () => answer } } },
  });
  const e: any = await lib.askProAssistant('f', 'summary').catch((x: unknown) => x);
  assert.equal(e.code, lib.FAMILY_AI_OFF);
  assert.equal(e.message, 'pro:familyAiOff');
  answer = fail(500, { error: 'boom' });
  const other: any = await lib.askProAssistant('f', 'summary').catch((x: unknown) => x);
  assert.equal(other.code, undefined);
  assert.equal(other.message, 'common:errors.aiUnavailable');
});

function assistant(o: { aiAllowed: boolean; mode?: string; ask?: () => Promise<string> }) {
  const m = miniReact();
  const rows = [{ c: { link: { familyId: 'A', aiAllowed: o.aiAllowed }, family: { familyName: 'A' } } }];
  const pro: any = { assistant: [], org: { plan: 'solo', planUntil: '2099-01-01' } };
  let asked = 0; let refreshed = 0; let consent = 0;
  const { default: Assistant } = loadModule('app/pro/(tabs)/assistant.tsx', {
    '@expo/vector-icons': { Ionicons: 'I' }, '@/components/AiConsent': { useAiConsent: () => ({ request: async () => { consent++; return true; } }) },
    'expo-router': { router: { setParams: () => {}, push: () => {} }, useLocalSearchParams: () => ({}) },
    react: m.react, 'expo-router/react-navigation': { useHeaderHeight: () => 0 }, 'react/jsx-runtime': { jsx: m.jsx, jsxs: m.jsx, Fragment: 'F' },
    'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) },
    'react-native': { ActivityIndicator: 'AI', KeyboardAvoidingView: 'K', Platform: { OS: 'ios' }, Pressable: 'P', ScrollView: 'SV', StyleSheet: { create: (x: any) => x }, Text: 'T', TextInput: 'TI', View: 'V' },
    '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }), '@/lib/brief': { buildBrief: () => '' }, '@/lib/id': { uid: () => Math.random().toString() }, '@/lib/serverClock': { serverNowMs: () => Date.now() },
    '@/lib/proAssistant': { FAMILY_AI_OFF: 'family_ai_off', askProAssistant: async () => { asked++; return o.ask ? o.ask() : 'ok'; } },
    '@/store/FamilyStore': { useFamily: () => ({ mode: o.mode ?? 'pro' }) },
    '@/store/ProStore': { usePro: () => ({ pro, me: { role: 'owner' }, logView: () => {}, update: (fn: any) => { Object.assign(pro, fn(pro)); }, refresh: async () => { refreshed++; } }) },
    '@/store/useCaseload': { useCaseload: () => ({ rows }) }, '@/theme': { colors: {}, radius: {}, space: () => 0 },
  });
  const view = () => m.render(() => Assistant());
  return { view, pro, asked: () => asked, refreshed: () => refreshed, consent: () => consent, task: () => nodes(view()).find((n) => n.props?.title === 'aiTasks.summary').props };
}

test('assistant: family hasn\'t turned AI on: a calm note, the tasks and composer are off, nothing is sent or asked', async () => {
  const a = assistant({ aiAllowed: false });
  a.view();
  assert.ok(texts(a.view()).includes('familyAiOffBody'));
  assert.equal(a.task().disabled, true);
  assert.equal(nodes(a.view()).find((n) => n.props?.accessibilityLabel === 'common:actions.send').props.disabled, true);
  await a.task().onPress();
  assert.equal(a.asked(), 0);
  assert.equal(a.consent(), 0, 'no AI consent sheet for something that can\'t run');
});

test('assistant: the server\'s family_ai_off (they turned it off since the last read) reads as the note, not an error', async () => {
  const a = assistant({ aiAllowed: true, ask: async () => { throw Object.assign(new Error('x'), { code: 'family_ai_off' }); } });
  a.view();
  assert.equal(a.task().disabled, false);
  await a.task().onPress();
  await new Promise((r) => setImmediate(r));
  assert.equal(a.pro.assistant.at(-1).text, 'familyAiOff');
  assert.equal(a.refreshed(), 1, 'reads the link again');
  assert.ok(!a.pro.assistant.some((m: any) => m.text === 'aiError'));
});

test('assistant: a family with AI on works as before, and the demo (no AI) isn\'t blocked', async () => {
  const on = assistant({ aiAllowed: true });
  on.view();
  await on.task().onPress();
  assert.equal(on.asked(), 1);
  assert.ok(!texts(on.view()).includes('familyAiOffBody'));
  const demo = assistant({ aiAllowed: false, mode: 'proDemo' });
  assert.ok(!texts(demo.view()).includes('familyAiOffBody'));
});

test('family file overview: AI shortcuts only for a family with AI on (the demo is not blocked)', () => {
  const titles = (o: any) => { const f = mountFile(o); return texts(f.view()); };
  const off = titles({ link: { scopes: ALL_ON, aiAllowed: false } });
  assert.ok(off.includes('familyAiOffBody'));
  assert.ok(!off.includes('aiTasks.summary'));
  const on = titles({ link: { scopes: ALL_ON, aiAllowed: true } });
  assert.ok(on.includes('aiTasks.summary'));
  assert.ok(!on.includes('familyAiOffBody'));
  assert.ok(titles({ mode: 'proDemo', link: { scopes: ALL_ON } }).includes('aiTasks.summary'));
});
