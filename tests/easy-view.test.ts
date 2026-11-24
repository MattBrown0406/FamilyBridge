// Easy view (Matt, November 24): a per-person switch that makes the app simpler for family members who aren't
// comfortable with phones (mainly grandparents). Saved on the person's own account; offered at setup to grandparents;
// a simpler Home with four big buttons; three tabs; fewer reminders; and switching it off brings everything back.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { loadModule } from './helpers/module';
import { todayReminders } from './helpers/todayReminders';

const el = (type: any, props: any) => ({ type, props });
const all = (n: any): any[] => (!n || typeof n !== 'object' ? [] : Array.isArray(n) ? n.flatMap(all) : [n, ...all(n.props?.children)]);
const texts = (n: any): string[] => all(n).flatMap((x) => (typeof x.props?.children === 'string' ? [x.props.children] : Array.isArray(x.props?.children) ? x.props.children.filter((c: any) => typeof c === 'string') : []));
const ui = new Proxy({}, { get: (_o, k) => (k === '__esModule' ? true : String(k)) });
const tick = () => new Promise((r) => setTimeout(r, 0));
const settle = async () => { for (let i = 0; i < 6; i++) await tick(); };
const easyLib = loadModule('src/lib/easyView.ts', {});

function hooks() {
  const slots: any[] = []; let at = 0; const effects: (() => any)[] = [];
  const react = {
    useState: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = typeof init === 'function' ? init() : init; return [slots[k], (v: any) => (slots[k] = typeof v === 'function' ? v(slots[k]) : v)]; },
    useRef: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = { current: init }; return slots[k]; },
    useEffect: (fn: () => any, deps?: any[]) => { const k = at++; const old = slots[k]; if (!old || !deps || old.deps.some((d: any, i: number) => !Object.is(d, deps[i]))) { slots[k] = { deps }; effects.push(fn); } },
    useCallback: (f: any) => f,
    useMemo: (f: any) => f(),
    createContext: (v: any) => ({ Provider: 'Provider', _v: v }),
    useContext: (c: any) => c._v,
  };
  const run = <T,>(fn: () => T): T => { at = 0; const out = fn(); while (effects.length) effects.shift()!(); return out; };
  return { react, run };
}

function storage(start: Record<string, string> = {}) {
  const map = new Map(Object.entries(start));
  return { map, mod: { __esModule: true, default: { getItem: async (k: string) => map.get(k) ?? null, setItem: async (k: string, v: string) => { map.set(k, v); } } } };
}

/* ---------- 1. The switch, saved on the person's own account ---------- */

function provider(opts: { meta?: Record<string, unknown>; cache?: Record<string, string>; mode?: string; signedOut?: boolean; fail?: boolean } = {}) {
  const h = hooks();
  const store = storage(opts.cache);
  const sent: any[] = [];
  const net = { fail: !!opts.fail };
  const session = { user: { id: 'u1', user_metadata: { ...(opts.meta ?? {}) } as Record<string, unknown> } };
  let mode = opts.mode ?? 'synced';
  const supabase = {
    auth: {
      updateUser: async ({ data }: any) => {
        sent.push(data);
        if (net.fail) throw new Error('Network request failed');
        session.user.user_metadata = { ...session.user.user_metadata, ...data };
        return { error: null };
      },
      refreshSession: async () => ({}),
    },
  };
  const mod = loadModule('src/components/EasyView.tsx', {
    '@react-native-async-storage/async-storage': store.mod, '@expo/vector-icons': { Ionicons: 'I' }, 'expo-router': { router: { replace() {} } },
    react: h.react, 'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' }, 'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) },
    'react-native': { Pressable: 'P', Switch: 'Switch', Text: 'T', View: 'V' }, '@/lib/easyView': easyLib, '@/lib/supabase': { supabase },
    '@/store/FamilyStore': { useFamily: () => ({ mode, session: opts.signedOut ? null : { user: { ...session.user, user_metadata: { ...session.user.user_metadata } } } }) },
    '@/theme': { colors: {}, radius: {}, space: () => 0 },
  });
  const value = () => h.run(() => mod.EasyViewProvider({ children: null })).props.value;
  return { value, sent, store: store.map, net, setMode: (m: string) => { mode = m; } };
}

test('turning Easy view on saves it on the person\'s account (and this phone), so it follows them to another phone', async () => {
  const p = provider();
  p.value();
  await settle();
  assert.equal(p.value().on, false, 'off until they choose it');
  assert.equal(await p.value().set(true), null);
  await settle();
  assert.deepEqual(p.sent, [{ easy_view: true }], 'saved on their own account');
  assert.equal(p.value().on, true);
  assert.equal(p.value().scale > 1, true, 'bigger text');
  assert.deepEqual(JSON.parse(p.store.get('familybridge:easyView:u1')!), { on: true, pending: false });
  // Another phone signed in to the same account opens in Easy view, with nothing on that phone yet.
  const other = provider({ meta: { easy_view: true } });
  other.value();
  await settle();
  assert.equal(other.value().on, true);
});

test('offline: the choice holds on this phone and goes to the account the next time it can', async () => {
  const p = provider({ fail: true });
  p.value();
  await settle();
  assert.equal(await p.value().set(true), 'offline');
  assert.equal(p.value().on, true, 'a lost connection never undoes the choice');
  assert.deepEqual(JSON.parse(p.store.get('familybridge:easyView:u1')!), { on: true, pending: true });
  // Next launch, back online: sent again.
  const again = provider({ cache: { 'familybridge:easyView:u1': JSON.stringify({ on: true, pending: true }) } });
  again.value();
  await settle();
  again.value();
  await settle();
  assert.deepEqual(again.sent, [{ easy_view: true }]);
  assert.deepEqual(JSON.parse(again.store.get('familybridge:easyView:u1')!), { on: true, pending: false });
  assert.equal(again.value().on, true);
});

test('Easy view is a family\'s own app only (not a practice\'s hub), and the demo keeps it on the phone', async () => {
  const pro = provider({ meta: { easy_view: true }, mode: 'pro' });
  pro.value();
  await settle();
  assert.equal(pro.value().on, false);
  const demo = provider({ mode: 'demo', signedOut: true });
  demo.value();
  await settle();
  await demo.value().set(true);
  assert.equal(demo.value().on, true);
  assert.deepEqual(demo.sent, [], 'no account to save to');
  assert.ok(demo.store.has('familybridge:easyView:demo'));
});

test('the settings switch turns it on and off and says what happened', async () => {
  const h = hooks();
  const sets: boolean[] = [];
  let on = false;
  const mod = loadModule('src/components/EasyView.tsx', {
    '@react-native-async-storage/async-storage': storage().mod, '@expo/vector-icons': { Ionicons: 'I' }, 'expo-router': { router: { replace() {} } },
    react: { ...h.react, useContext: () => ({ on, scale: on ? 1.25 : 1, set: async (v: boolean) => { sets.push(v); on = v; return null; } }) },
    'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' }, 'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) },
    'react-native': { Pressable: 'P', Switch: 'Switch', Text: 'T', View: 'V' }, '@/lib/easyView': easyLib, '@/lib/supabase': { supabase: null },
    '@/store/FamilyStore': { useFamily: () => ({ mode: 'synced' }) }, '@/theme': { colors: {}, radius: {}, space: () => 0 },
  });
  const render = () => h.run(() => mod.EasyViewSwitch());
  const sw = () => all(render()).find((n) => n.type === 'Switch');
  assert.equal(sw().props.value, false);
  assert.ok(texts(render()).includes('settings.title'));
  sw().props.onValueChange(true);
  await settle();
  assert.equal(sw().props.value, true);
  assert.ok(texts(render()).includes('settings.turnedOn'));
  sw().props.onValueChange(false);
  await settle();
  assert.deepEqual(sets, [true, false]);
  assert.ok(texts(render()).includes('settings.turnedOff'));
});

/* ---------- 2. Offered at setup to grandparents ---------- */

function onboarding() {
  const h = hooks();
  const sets: boolean[] = [];
  const { default: Onboarding } = loadModule('app/onboarding.tsx', {
    'react-native-keyboard-controller': { KeyboardAwareScrollView: 'KASV' }, '@expo/vector-icons': { Ionicons: 'I' }, '@/components/AccountSection': { AccountSection: 'AS' }, react: h.react,
    'react-native': { StyleSheet: { create: (s: any) => s }, Text: 'Text', View: 'View' }, 'react-native-safe-area-context': { SafeAreaView: 'SA' },
    'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) }, 'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' }, '@/components/ui': ui,
    '@/lib/dates': { addDays: (d: Date, n: number) => new Date(d.getTime() + n * 864e5), dayKey: (d: Date = new Date()) => d.toISOString().slice(0, 10) },
    '@/lib/pendingRequest': { takeEndedRequest: async () => null },
    '@/lib/pendingConnect': { clearPendingConnect: async () => {}, clearPendingInvite: async () => {}, markFreshFamily: async () => {}, readPendingConnect: async () => null, readPendingInvite: async () => null, savePendingConnect: async () => {} },
    '@/lib/onboardingForm': loadModule('src/lib/onboardingForm.ts', {}),
    '@/store/FamilyStore': { useFamily: () => ({ syncError: null, mode: 'noFamily', createFamily: async () => ({ error: null, created: true, familyId: 'fam' }), joinFamily: async () => null, createOrg: async () => null, joinOrg: async () => null }) },
    '@/theme': { colors: {}, radius: {}, space: () => 0 }, '@/components/ChoicePressable': { ChoicePressable: 'CP' },
    '@/components/EasyView': { useEasyView: () => ({ on: false, scale: 1, set: async (v: boolean) => { sets.push(v); return null; } }) },
  });
  const render = () => h.run(() => all(Onboarding()));
  const easyChips = () => render().find((n) => n.type === 'Chips' && n.props.options?.includes?.('yes'));
  const start = (role: string) => {
    render().filter((n) => n.type === 'CP')[0].props.onPress();
    render().filter((n) => n.type === 'Chips')[0].props.onChange(role);
    render().find((n) => n.type === 'Field' && n.props.label === 'onboarding.familyName').props.onChangeText('The Lees');
    render().find((n) => n.type === 'Field' && n.props.label === 'onboarding.firstName').props.onChangeText('Rose');
  };
  const submit = async () => { await render().find((n) => n.type === 'Button' && n.props.title === 'onboarding.createSubmit').props.onPress(); await settle(); };
  return { render, easyChips, start, submit, sets };
}

test('a grandparent starting a family is asked "Use Easy view?", on unless they say no, and it is saved once the family is made', async () => {
  const m = onboarding();
  m.start('grandparent');
  assert.ok(m.easyChips(), 'offered');
  assert.equal(m.easyChips().props.value, 'yes', 'on by default for grandparents');
  assert.ok(texts(m.render()).includes('easy:setup.question'));
  assert.ok(texts(m.render()).includes('easy:setup.body'));
  await m.submit();
  assert.deepEqual(m.sets, [true]);
});

test('a grandparent who says no gets the full app; anyone else is not asked at setup', async () => {
  const no = onboarding();
  no.start('grandparent');
  no.easyChips().props.onChange('no');
  await no.submit();
  assert.deepEqual(no.sets, []);
  const parent = onboarding();
  parent.start('parent');
  assert.equal(parent.easyChips(), undefined);
  await parent.submit();
  assert.deepEqual(parent.sets, []);
});

/* ---------- 3. Easy view's Home ---------- */

const chatSeen = (seen: string | null) => loadModule('src/lib/chatSeen.ts', { '@react-native-async-storage/async-storage': storage(seen ? { 'familybridge:chatSeen:fam:gran': seen } : {}).mod });

function easyHome(opts: { me?: any; careTeam?: any[]; status?: any[]; chat?: any[]; seen?: string | null; voice?: Promise<string>; startPending?: boolean } = {}) {
  const h = hooks();
  const pushed: any[] = [];
  const called: string[] = [];
  const sets: boolean[] = [];
  const spoken: any[] = [];
  const speech = { stops: 0 };
  let leave: (() => void) | undefined;
  const me = opts.me ?? { id: 'gran', name: 'Rose Lee', role: 'grandparent' };
  const state = {
    familyId: 'fam', familyName: 'The Lees', chat: opts.chat ?? [], careTeam: opts.careTeam ?? [],
    members: [me, { id: 'jordan', name: 'Jordan', role: 'recovery' }],
  };
  const { EasyHome } = loadModule('src/components/EasyHome.tsx', {
    '@expo/vector-icons': { Ionicons: 'I' }, 'expo-speech': { stop() { speech.stops++; }, speak: (text: string, o: any) => spoken.push({ text, o }) },
    'expo-router': { router: { push: (r: any) => pushed.push(r) }, useFocusEffect: (fn: () => any) => { leave = fn(); } }, react: h.react,
    'react-i18next': { useTranslation: () => ({ t: (k: string, o?: any) => (o?.name ? `${k}:${o.name}` : o?.count !== undefined ? `${k}:${o.count}` : k), i18n: { language: 'es' } }) },
    'react-native': { Platform: { OS: 'ios' }, Pressable: 'P', StyleSheet: { create: (s: any) => s }, Text: 'T', View: 'V' },
    'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' },
    '@/components/callNumber': { callNumber: (n: string) => called.push(n) },
    '@/components/EasyView': { useEasyView: () => ({ on: true, scale: 1.25, set: async (v: boolean) => { sets.push(v); return null; } }) },
    '@/components/ui': ui, '@/lib/chatSeen': chatSeen(opts.seen ?? null), '@/lib/earCue': { bestVoice: () => opts.voice ?? Promise.resolve('voice') },
    '@/components/FirstStepCard': { FirstStepCard: 'FirstStepCard' }, '@/components/InviteNextCard': { InviteNextCard: 'InviteNextCard' },
    '@/components/intake/IntakeParts': { IntakePrompt: 'IntakePrompt' }, '@/components/reports/ReportParts': { AuthorizationPrompt: 'AuthorizationPrompt' },
    '@/components/StartDetailsCard': { StartDetailsCard: 'StartDetailsCard', useStartDetails: (helper: boolean) => ({ pending: !!opts.startPending && helper, finish() {} }) },
    '@/lib/easyStatus': { easyStatus: () => opts.status ?? [{ key: 'neutral' }] }, '@/lib/easyView': easyLib,
    '@/lib/scores': { recoveryMember: (s: any) => s.members.find((m: any) => m.role === 'recovery') },
    '@/store/FamilyStore': { useFamily: () => ({ state, me }) }, '@/theme': { colors: {}, radius: {}, space: () => 0 },
  });
  const render = () => h.run(() => EasyHome());
  const buttons = () => all(render()).filter((n) => n.type === 'P');
  const titled = (title: string) => buttons().find((b) => texts(b).includes(title));
  return { render, buttons, titled, pushed, called, sets, spoken, speech, leave: () => leave?.() };
}

test('Easy Home for a helper: a greeting by first name, how the loved one is doing, and the big buttons', () => {
  const m = easyHome();
  const words = texts(m.render());
  assert.ok(words.some((w) => /^greeting\.(morning|afternoon|evening):Rose$/.test(w)), 'their first name');
  assert.ok(words.includes('status.title:Jordan') && words.includes('status.neutral:Jordan'), 'a gentle neutral line when there is nothing to say');
  m.titled('buttons.asked:Jordan').props.onPress();
  m.titled('buttons.message').props.onPress();
  m.titled('buttons.help').props.onPress();
  assert.deepEqual(m.pushed, ['/tools/ask', '/chat', '/tools/crisis']);
  assert.equal(m.titled('buttons.call'), undefined, 'no care contacts with a phone: no "Call someone"');
});

test('"Call someone" shows only with care contacts that have a phone, and lists them as big call buttons', () => {
  const m = easyHome({ careTeam: [{ id: 'c1', name: 'Rachel', role: 'Coach', phone: '503-555-0142' }, { id: 'c2', name: 'No phone', role: 'Therapist' }] });
  const call = m.titled('buttons.call');
  assert.ok(call);
  assert.equal(m.titled('buttons.callPerson:Rachel'), undefined, 'closed until tapped');
  call.props.onPress();
  m.titled('buttons.callPerson:Rachel').props.onPress();
  assert.deepEqual(m.called, ['503-555-0142']);
  assert.equal(m.titled('buttons.callPerson:No phone'), undefined);
});

test('the person in recovery gets their check-in, meetings, the family chat and help (no "asked me for something", no status card)', () => {
  const m = easyHome({ me: { id: 'jordan', name: 'Jordan', role: 'recovery' }, status: [{ key: 'days', count: 9 }] });
  const words = texts(m.render());
  assert.ok(!words.some((w) => w.startsWith('buttons.asked')));
  assert.ok(!words.some((w) => w.startsWith('status.')));
  for (const b of ['buttons.checkIn', 'buttons.meetings', 'buttons.message', 'buttons.help']) m.titled(b).props.onPress();
  assert.deepEqual(m.pushed, ['/tools/check-in', '/tools/meetings', '/chat', '/tools/crisis']);
});

test('"Message the family" counts messages from others since the chat was last opened on this phone', async () => {
  const chat = [
    { id: '1', memberId: 'dana', text: 'old', at: '2026-11-20T10:00:00Z' },
    { id: '2', memberId: 'dana', text: 'new', at: '2026-11-22T10:00:00Z' },
    { id: '3', memberId: 'gran', text: 'mine', at: '2026-11-22T11:00:00Z' },
    { id: '4', memberId: 'mike', text: 'new too', at: '2026-11-23T10:00:00Z' },
  ];
  const m = easyHome({ chat, seen: '2026-11-21T00:00:00Z' });
  m.render();
  await settle();
  assert.ok(texts(m.render()).includes('buttons.unread:2'));
  const never = easyHome({ chat });
  never.render();
  await settle();
  assert.ok(!texts(never.render()).some((w) => w.startsWith('buttons.unread')), 'never opened here: no count');
});

test('"Read to me" reads the screen aloud with the phone\'s voice, in Spanish when the app is in Spanish', async () => {
  const m = easyHome();
  m.titled('readToMe').props.onPress();
  await settle();
  assert.equal(m.spoken.length, 1);
  assert.match(m.spoken[0].text, /greeting\..*status\.title:Jordan.*buttons\.message/);
  assert.equal(m.spoken[0].o.language, 'es-US');
  assert.equal(m.spoken[0].o.voice, 'voice');
});

test('Easy Home always shows a way out: Settings, and "Switch to the full app" with where to turn it back on', async () => {
  const m = easyHome();
  assert.ok(texts(m.render()).includes('fullAppNote'));
  m.titled('settingsLink').props.onPress();
  assert.deepEqual(m.pushed, ['/tools/family']);
  await m.titled('fullApp').props.onPress();
  assert.deepEqual(m.sets, [false], 'one tap turns it off');
});

test('the settings screen has the switch: first on the screen in Easy view, beside the language otherwise', () => {
  const src = readFileSync('app/tools/family.tsx', 'utf8');
  assert.match(src, /<Stack\.Screen options=\{\{ title: t\('title'\) \}\} \/>\s*\{easy \? <EasyViewSwitch \/> : null\}/);
  assert.match(src, /<LanguagePicker \/>\s*<\/Section>\s*\{easy \? null : \(\s*<View[^>]*>\s*<EasyViewSwitch \/>/);
});

/* ---------- 4. Three tabs; other screens keep working with a way Home ---------- */

function tabs(on: boolean) {
  const T = Object.assign(Object.create(null), { Screen: 'Screen' });
  const marked: any[] = [];
  const { default: Layout } = loadModule('app/(tabs)/_layout.tsx', {
    '@expo/vector-icons': { Ionicons: 'I' }, 'expo-router': { Tabs: Object.assign(function TabsNav() {}, T) },
    'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) }, 'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' },
    '@/components/BrandTitle': { BrandTitle: 'BT' }, '@/components/HeaderMe': { HeaderMe: 'HM' },
    '@/components/EasyView': { useEasyView: () => ({ on, scale: on ? 1.25 : 1, set: async () => null }) },
    '@/lib/chatSeen': { markChatSeen: (...a: any[]) => marked.push(a) }, '@/lib/easyView': easyLib,
    '@/store/FamilyStore': { useFamily: () => ({ state: { familyId: 'fam', chat: [] }, me: { id: 'gran' } }) }, '@/theme': { colors: {} },
  });
  const screens = all(Layout()).filter((n) => n.type === 'Screen');
  const shown = screens.filter((s) => s.props.options.href !== null).map((s) => s.props.name);
  const titles = Object.fromEntries(screens.map((s) => [s.props.name, s.props.options.title]));
  return { shown, titles, screens, marked };
}

test('Easy view shows three tabs (Home, Family, Help); the others stay as routes; off, every tab is back', () => {
  const easy = tabs(true);
  assert.deepEqual(easy.shown, ['index', 'chat', 'help']);
  assert.equal(easy.titles.index, 'easy:tabs.home');
  assert.equal(easy.titles.chat, 'easy:tabs.family');
  assert.equal(easy.titles.help, 'easy:tabs.help');
  assert.equal(easy.screens.length, 6, 'hidden, not removed: links and notifications still open them');
  const full = tabs(false);
  assert.deepEqual(full.shown, ['index', 'plan', 'chat', 'coach', 'tools']);
  assert.equal(full.titles.index, 'common:tabs.today');
  // Opening the chat marks it seen (Easy Home's count).
  full.screens.find((s) => s.props.name === 'chat').props.listeners.focus();
  assert.equal(full.marked.length, 1);
});

test('the Help tab is Crisis & Safety; a screen opened from a notification or link in Easy view has a big Home button', () => {
  assert.match(readFileSync('app/(tabs)/help.tsx', 'utf8'), /import Crisis from '\.\.\/tools\/crisis';[\s\S]*<Crisis inTab \/>/);
  const layout = readFileSync('app/_layout.tsx', 'utf8');
  assert.match(layout, /easy && route\.name\.startsWith\('tools\/'\) \? \{ headerRight: \(\) => <EasyHomeButton \/> \}/);
  assert.match(layout, /<EasyViewProvider>[\s\S]*<Gate \/>[\s\S]*<NotificationTaps \/>[\s\S]*<\/EasyViewProvider>/, 'the gate and notification taps see it');
  assert.deepEqual(easyLib.FULL_TABS.filter((n: string) => easyLib.tabShown(n, true)), ['index', 'chat']);
});

/* ---------- 5. Switching off restores everything ---------- */

test('Home is Easy Home while it is on and Today exactly as before when it is off', () => {
  let on = true;
  const names = () => new Proxy({}, { get: (_o, k) => (k === '__esModule' ? true : String(k)) });
  const base: Record<string, any> = {
    'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' }, 'react-native': { StyleSheet: { create: (s: any) => s } },
    '@/theme': { colors: names(), radius: names(), space: (n: number) => n, textColor: (c: string) => c },
    '@/components/EasyView': { useEasyView: () => ({ on }) }, '@/components/EasyHome': { EasyHome: 'EasyHome' },
  };
  const mod = loadModule('app/(tabs)/index.tsx', new Proxy(base, { has: () => true, get: (o, k) => (k in o ? o[k as string] : names()) }));
  assert.equal(mod.default().type, 'EasyHome');
  on = false;
  assert.equal(mod.default().type, mod.Today, 'the full Today, untouched');
});

test('fewer reminders in Easy view (only their own doses and appointments); off, every reminder is back', async () => {
  const scheduled: any[] = [];
  const dayKeys = loadModule('src/lib/dayKeys.ts', {});
  const R = loadModule('src/lib/reminders.ts', {
    'expo-notifications': {
      getPermissionsAsync: async () => ({ granted: true }), cancelAllScheduledNotificationsAsync: async () => { scheduled.length = 0; },
      scheduleNotificationAsync: async (n: any) => { scheduled.push(n); }, SchedulableTriggerInputTypes: { DAILY: 'daily', DATE: 'date', WEEKLY: 'weekly' },
    },
    'react-native': { Platform: { OS: 'ios' } }, '@/lib/dates': { ...dayKeys, daysBetween: () => 0 }, '@/lib/safety': { myDays: () => [2] },
    '@/lib/todayReminders': todayReminders(),
  });
  const soon = new Date(Date.now() + 5 * 3600e3).toISOString();
  const exp = dayKeys.dayKey(new Date(Date.now() + 30 * 864e5));
  const state: any = {
    familyId: 'f', outreachRotation: true,
    members: [{ id: 'mom', name: 'Mom', role: 'parent', userId: 'u1' }, { id: 'gran', name: 'Gran', role: 'grandparent' }, { id: 'son', name: 'Son', role: 'recovery', userId: 'u2' }],
    medications: [
      { id: 'own', memberId: 'mom', name: 'Mine', dose: '1', times: ['08:00'], shareWithFamily: false },
      { id: 'theirs', memberId: 'gran', name: 'Grans', dose: '1', times: ['09:00'], shareWithFamily: false },
    ],
    appointments: [
      { id: 'a1', memberId: 'mom', kind: 'medical', title: 'Mine', provider: '', status: 'upcoming', at: soon },
      { id: 'a2', memberId: 'gran', kind: 'medical', title: 'Grans', provider: '', status: 'upcoming', at: soon },
    ],
    naloxoneKits: [{ id: 'k', location: 'kitchen', kind: 'nasal', createdAt: '', expiresOn: exp, createdBy: 'mom' }],
  };
  const text = {
    doseTitle: (m: string) => m, doseBody: () => '', apptTitle: (t: string) => t, apptBody: () => '', forSomeoneBody: () => '',
    kitTitle: () => 'kit', kitBody: () => '', outreachTitle: () => 'outreach', outreachBody: () => '',
  };
  const routes = () => scheduled.map((n) => `${n.content.data.route}:${n.content.title}`).sort();
  await R.syncReminders(state, 'mom', text, { synced: true, demo: false, easy: true });
  assert.deepEqual(routes(), ['/tools/appointments:Mine', '/tools/medications:Mine']);
  await R.syncReminders(state, 'mom', text, { synced: true, demo: false, easy: false });
  assert.deepEqual(routes(), ['/tools/appointments:Grans', '/tools/appointments:Mine', '/tools/medications:Grans', '/tools/medications:Mine', '/tools/naloxone:kit', '/tools/naloxone:kit', '/tools/outreach:outreach']);
});

/* ---------- The status card's rules, and the words ---------- */

test('"How Jordan is doing" uses only what Today and What changed already work out; nothing to say: a neutral line', () => {
  const S = (over: any) => loadModule('src/lib/easyStatus.ts', {
    '@/lib/recoveryDays': { daysInRecovery: () => over.days ?? null },
    '@/lib/safety': { lowerTolerance: () => over.tolerance ?? null, radar: () => ({ level: over.radar ?? 'calm' }) },
    '@/lib/shifts': { familyShifts: () => ({ trajectory: over.trend ?? 'unknown' }) },
    '@/lib/together': { helpRequest: () => over.help },
  }).easyStatus({} as any, new Date());
  assert.deepEqual(S({}), [{ key: 'neutral' }]);
  assert.deepEqual(S({ days: 12 }), [{ key: 'days', count: 12 }]);
  assert.deepEqual(S({ trend: 'steady', days: 12 }), [{ key: 'trend', trend: 'steady' }, { key: 'days', count: 12 }]);
  assert.deepEqual(S({ tolerance: { reason: 'cameHome' }, radar: 'huddle', trend: 'slipping', days: 3 }), [{ key: 'tolerance' }, { key: 'trend', trend: 'slipping' }], 'the most important first, two at most');
  assert.deepEqual(S({ radar: 'huddle' }), [{ key: 'huddle' }]);
  assert.deepEqual(S({ help: { id: 'a' } }), [{ key: 'askedForHelp' }]);
});

test('every Easy view string is in English and Spanish (tú), with no jargon and the namespace registered', () => {
  const en = JSON.parse(readFileSync('src/locales/en/easy.json', 'utf8'));
  const es = JSON.parse(readFileSync('src/locales/es/easy.json', 'utf8'));
  const keys = (o: any, p = ''): string[] => Object.entries(o).flatMap(([k, v]) => (v && typeof v === 'object' ? keys(v, `${p}${k}.`) : [`${p}${k}`]));
  assert.deepEqual(keys(es).sort(), keys(en).sort());
  const esText = JSON.stringify(es);
  assert.doesNotMatch(esText, /\busted\b/i);
  assert.doesNotMatch(JSON.stringify(en) + esText, /Alignment|Insights|doctor|médico/i);
  assert.match(readFileSync('src/i18n/index.ts', 'utf8'), /'talk', 'easy'\] as const/);
  for (const lang of ['en', 'es']) assert.match(JSON.parse(readFileSync(`src/locales/${lang}/family.json`, 'utf8')).shareMessageLink, lang === 'en' ? /Easy view/ : /Vista fácil/);
});

/* ---------- Audit round 1 ---------- */

test('audit 1: a choice made offline wins over the account\'s older answer on the next launch, and is sent', async () => {
  // Easy view was on (the account says so); offline she switched to the full app: the phone holds it, not yet sent.
  const off = provider({ meta: { easy_view: true }, cache: { 'familybridge:easyView:u1': JSON.stringify({ on: false, pending: true }) } });
  for (let i = 0; i < 3; i++) { off.value(); await settle(); }
  assert.equal(off.value().on, false, 'her offline choice holds');
  assert.deepEqual(off.sent, [{ easy_view: false }], 'and goes to the account');
  assert.deepEqual(JSON.parse(off.store.get('familybridge:easyView:u1')!), { on: false, pending: false });
  // And the other way round.
  const on = provider({ meta: { easy_view: false }, cache: { 'familybridge:easyView:u1': JSON.stringify({ on: true, pending: true }) } });
  for (let i = 0; i < 3; i++) { on.value(); await settle(); }
  assert.equal(on.value().on, true);
  assert.deepEqual(on.sent, [{ easy_view: true }]);
  // A copy that was already sent gives way to the account (changed on another phone).
  const other = provider({ meta: { easy_view: false }, cache: { 'familybridge:easyView:u1': JSON.stringify({ on: true, pending: false }) } });
  for (let i = 0; i < 3; i++) { other.value(); await settle(); }
  assert.equal(other.value().on, false);
  assert.deepEqual(other.sent, []);
});

test('audit 2 and 7: Easy Home shows a practice\'s waiting request, and a new family\'s invite, questions and first step, above the buttons', () => {
  const m = easyHome({ startPending: true });
  const tree = all(m.render());
  const at = (type: string) => tree.findIndex((n) => n.type === type);
  for (const type of ['IntakePrompt', 'AuthorizationPrompt', 'InviteNextCard', 'StartDetailsCard', 'FirstStepCard']) assert.ok(at(type) >= 0, type);
  const firstButton = tree.findIndex((n) => n.type === 'P' && texts(n).includes('buttons.message'));
  assert.ok(at('FirstStepCard') < firstButton && at('InviteNextCard') < firstButton, 'above the four buttons');
  assert.deepEqual(tree.find((n) => n.type === 'FirstStepCard').props, { helper: true, hold: true }, 'the first step waits for the questions, as on Today');
  // Not pending: no questions card, and the first step isn't held.
  const later = all(easyHome().render());
  assert.equal(later.some((n) => n.type === 'StartDetailsCard'), false);
  assert.deepEqual(later.find((n) => n.type === 'FirstStepCard').props, { helper: true, hold: false });
  // The person in recovery: their authorization prompt shows too (each prompt decides for whom).
  assert.ok(all(easyHome({ me: { id: 'jordan', name: 'Jordan', role: 'recovery' } }).render()).some((n) => n.type === 'AuthorizationPrompt'));
});

test('audit 3: "Read to me" stops when Home is left or another screen opens, and a Stop while the voice loads never speaks', async () => {
  const left = easyHome();
  left.titled('readToMe').props.onPress();
  await settle();
  assert.equal(left.spoken.length, 1);
  const before = left.speech.stops;
  left.leave();
  assert.ok(left.speech.stops > before, 'leaving Home (tabs keep it open) stops the voice');
  const nav = easyHome();
  const stops = nav.speech.stops;
  nav.titled('buttons.message').props.onPress();
  assert.ok(nav.speech.stops > stops, 'opening another screen stops it');
  let resolve!: (v: string) => void;
  const slow = easyHome({ voice: new Promise<string>((r) => { resolve = r; }) });
  slow.titled('readToMe').props.onPress();
  await settle();
  slow.titled('stopReading').props.onPress();
  resolve('voice');
  await settle();
  assert.deepEqual(slow.spoken, [], 'stopped before it started: never speaks');
});

test('audit 4: a new family\'s empty chat is marked when opened, so its first messages are counted', async () => {
  const store = storage();
  const C = loadModule('src/lib/chatSeen.ts', { '@react-native-async-storage/async-storage': store.mod });
  const at = await C.markChatSeen('fam', 'gran', [], new Date('2026-11-24T10:00:00Z'));
  assert.equal(at, '2026-11-24T10:00:00.000Z');
  const seen = await C.readChatSeen('fam', 'gran');
  assert.equal(C.unreadCount([{ id: '1', memberId: 'dana', text: 'hi', at: '2026-11-24T11:00:00Z' }], 'gran', seen), 1);
});

test('audit 5: signing out and forgetting (or deleting the account) removes Easy view\'s marks from the phone', () => {
  const src = readFileSync('src/store/FamilyStore.tsx', 'utf8');
  const fn = src.match(/export function privateKeysToForget[\s\S]*?\n}\n/)![0];
  const js = ts.transpileModule(fn.replace('export ', ''), { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  const forget = new Function('localKey', `${js}; return privateKeysToForget;`)((uid: string) => `familybridge:local:${uid}`);
  const keys = ['familybridge:chatSeen:fam:gran', 'familybridge:chatSeen:fam:dana', 'familybridge:other'];
  const out = forget(keys, 'u1', 'gran', 'fam');
  assert.ok(out.includes('familybridge:easyView:u1'));
  assert.ok(out.includes('familybridge:chatSeen:fam:gran'));
  assert.ok(!out.includes('familybridge:chatSeen:fam:dana'), 'someone else\'s mark stays');
  assert.ok(forget(keys, 'u1').includes('familybridge:chatSeen:fam:dana'), 'whose unknown: every mark goes');
});

test('audit 6: on the website\'s demo, Easy view isn\'t kept for the next visit', async () => {
  const was = process.env.EXPO_PUBLIC_DEMO_SITE;
  process.env.EXPO_PUBLIC_DEMO_SITE = '1';
  try {
    const demo = provider({ mode: 'demo', signedOut: true, cache: { 'familybridge:easyView:demo': JSON.stringify({ on: true, pending: false }) } });
    demo.value();
    await settle();
    assert.equal(demo.value().on, false, 'an earlier visit\'s choice is not read back');
    await demo.value().set(true);
    assert.equal(demo.value().on, true, 'still works during the visit');
    assert.equal(demo.store.get('familybridge:easyView:demo'), JSON.stringify({ on: true, pending: false }), 'and nothing new is written');
  } finally {
    if (was === undefined) delete process.env.EXPO_PUBLIC_DEMO_SITE;
    else process.env.EXPO_PUBLIC_DEMO_SITE = was;
  }
});
