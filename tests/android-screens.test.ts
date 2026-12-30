import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deferred, loadModule, tick } from './helpers/module';
import { miniReact, nodes, texts } from './helpers/miniReact';

function screens() {
  const m = miniReact();
  const events: string[] = [];
  const speech: Record<string, (e?: any) => void> = {};
  const state = { familyId: 'synthetic', boundaries: [] };
  let change: (next: string) => void = () => {};
  let leave = () => {};
  const appState = {
    currentState: 'active',
    addEventListener: (_: string, cb: typeof change) => { change = cb; return { remove() {} }; },
  };
  const background = () => {
    for (const s of ['background', 'active']) { appState.currentState = s; change(s); }
  };
  const mic = {
    requestPermissionsAsync: async () => ({ granted: true }),
    isRecognitionAvailable: () => true,
    supportsOnDeviceRecognition: () => true,
    start: () => { events.push('start'); },
    abort: () => { events.push('abort'); },
    stop: () => { events.push('stop'); },
  };
  const reply = deferred();
  const deps: Record<string, any> = {
    react: m.react, 'react/jsx-runtime': { jsx: m.jsx, jsxs: m.jsx, Fragment: 'F' },
    '@expo/vector-icons': { Ionicons: 'Icon' },
    'expo-router': {
      Stack: { Screen: 'Stack' }, useLocalSearchParams: () => ({ setting: 'phone' }),
      useFocusEffect: (cb: () => () => void) => m.react.useEffect(() => { leave = cb(); }, []),
    },
    'expo-router/react-navigation': { useHeaderHeight: () => 0 }, 'expo-keep-awake': { useKeepAwake() {} },
    'expo-speech-recognition': {
      ExpoSpeechRecognitionModule: mic,
      useSpeechRecognitionEvent: (name: string, cb: any) => { speech[name] = cb; },
    },
    'react-i18next': { useTranslation: () => ({ t: (key: string) => key }) },
    'react-native': {
      Platform: { OS: 'android', Version: 34 }, AppState: appState, StyleSheet: { create: (x: any) => x },
      View: 'View', Text: 'Text', TextInput: 'TextInput', Pressable: 'Pressable',
    },
    '@react-native-async-storage/async-storage': {
      getItem: async (k: string) => k.endsWith('liveConsent') ? 'yes' : null, setItem: async () => {},
    },
    '@/components/AiConsent': { useAiConsent: () => ({ request: async () => true }) },
    '@/components/PlusUpsell': { usePlus: () => true },
    '@/components/callNumber': { callNumber: (number: string) => events.push(number) },
    '@/components/ui': new Proxy({}, { get: (_, k) => String(k) }),
    '@/components/safety/CrisisNotice': { CrisisNotice: 'CrisisNotice' },
    '@/lib/limits': { clip: (x: string) => x }, '@/lib/dates': {}, '@/lib/id': {}, '@/lib/labels': {},
    '@/lib/talk': { readTalkPlan: async () => null, takeCarried: () => '' },
    '@/lib/coach': { looksLikeCrisis: (s: string) => s.includes('synthetic-escalation') },
    '@/lib/liveCoach': {}, '@/lib/familyGuard': {}, '@/i18n': { language: 'en' },
    '@/lib/scores': { answeringMembers: () => [], familyMembers: () => [], recoveryMember: () => null },
    '@/lib/earCue': {
      canSpeakCues: false, routeNow: () => ({ state: 'not_private' }), stopCue() {}, withoutSpoken: (s: string) => s,
    },
    '@/lib/practiceVoice': {
      playMp3: async () => events.push('mp3'), speakWithDevice: async () => events.push('speech'), stopVoice() {},
    },
    '@/lib/rehearse': {
      GENDERS: [], AGES: [], TEMPERAMENTS: [], MAX_TURNS: 8, guessAge() {}, guessGender() {},
      startPractice: async () => ({ sessionId: 'test' }), sendLine: () => reply.promise,
      fetchVoice: async () => { events.push('voice'); return { audio: 'fixture' }; },
    },
    '@/store/FamilyStore': { useFamily: () => ({
      mode: 'synced', state, me: { id: 'a', role: 'helper' }, session: { user: { id: 'a' } },
    }) },
    '@/theme': { colors: {}, radius: {}, space: () => 0, textColor: () => 'black' },
  };
  const open = (path: string, key = 'default') => {
    const Screen = loadModule(path, deps, { setInterval: () => 0, setTimeout: () => 0 })[key];
    const view = () => m.render(() => Screen());
    const press = (label: string) => {
      const button = nodes(view()).find(x => x.props?.title === label || x.props?.accessibilityLabel === label);
      assert.ok(button && !button.props.disabled, label);
      return button.props.onPress();
    };
    view();
    return { view, press };
  };
  return { open, events, mic, speech, background, blur: () => leave(), reply, deps };
}

test('Android Live Coaching rejects a delayed permission after blur or interruption', async () => {
  for (const reason of ['blur', 'background'] as const) {
    const h = screens();
    const permission = deferred();
    h.mic.requestPermissionsAsync = () => permission.promise;
    const { press, view } = h.open('app/tools/live-coach.tsx', 'LiveSession');
    await tick();
    assert.ok(texts(view()).includes('android.visual'));
    const starting = press('start');
    await tick();
    h[reason]();
    permission.resolve({ granted: true });
    await starting;
    assert.deepEqual(h.events, []);
  }
});

test('Android Live Coaching retains crisis controls and requires explicit resume after background', async () => {
  const h = screens();
  const { press, view } = h.open('app/tools/live-coach.tsx', 'LiveSession');
  await tick();
  await Promise.all([press('start'), press('start')]);
  h.speech.result({ results: [{ transcript: 'synthetic-escalation' }], isFinal: true });
  assert.ok(texts(view()).includes('crisisCue'));
  press('911');
  press('988');
  h.background();
  h.speech.end();
  assert.deepEqual(h.events, ['start', '911', '988', 'abort']);
  press('stopped.keep');
  assert.equal(h.events.at(-1), 'start');
  h.blur();
  h.speech.end();
  assert.deepEqual(h.events, ['start', '911', '988', 'abort', 'start', 'abort']);
});

test('Android rehearsal ignores late dictation and leaves a delayed reply readable without starting audio', async () => {
  const h = screens();
  const { press, view } = h.open('app/tools/rehearse.tsx');
  await press('start');
  const input = () => nodes(view()).find(n => n.type === 'TextInput').props;
  await press('micStart');
  h.speech.result({ results: [{ transcript: 'draft' }] });
  h.background();
  h.speech.result({ results: [{ transcript: 'stale' }] });
  assert.equal(input().value, 'draft');
  const sending = press('send');
  h.background();
  h.reply.resolve({ reply: 'synthetic response', turnsLeft: 7 });
  await sending;
  await tick();
  assert.ok(texts(view()).includes('synthetic response'));
  assert.deepEqual(h.events, ['start', 'abort']);
});

test('Android rehearsal keeps typed input usable on microphone failure', async () => {
  const h = screens();
  h.mic.start = () => { throw Error('unavailable'); };
  const { press, view } = h.open('app/tools/rehearse.tsx');
  await press('start');
  await press('micStart');
  assert.ok(texts(view()).includes('errors.micUnavailable'));
  const input = () => nodes(view()).find(n => n.type === 'TextInput').props;
  input().onChangeText('typed');
  assert.equal(input().value, 'typed');
});

test('Android practice billing shows owner status with refresh and no store or checkout action', async () => {
  for (const owner of [true, false]) {
    const h = screens();
    const record = (s: string) => { h.events.push(s); };
    // miniReact's default useCallback always returns a new function. Match React's
    // dependency comparison so rendering a button doesn't itself fetch a plan.
    const hooks = h.deps.react;
    h.deps.react = {
      ...hooks,
      useCallback(fn: () => unknown, dependencies: unknown[]) {
        const saved = hooks.useRef(null);
        const prior = saved.current?.dependencies;
        if (!prior || prior.length !== dependencies.length || dependencies.some((v, i) => !Object.is(v, prior[i]))) {
          saved.current = { fn, dependencies };
        }
        return saved.current.fn;
      },
    };
    Object.assign(h.deps, {
      '@/lib/legal': {}, '@/lib/dates': {}, '@/lib/billingPhase': { billingPhase: () => 'trial', renewsOnSquare: () => false },
      '@/store/ProStore': { usePro: () => ({
        pro: { org: { id: 'fixture' } }, me: { role: owner ? 'owner' : 'member' }, refresh: async () => record('refresh'),
      }) },
      '@/lib/practiceBilling': {
        billingStatus: async (id: string) => { record('status:' + id); return { plan: 'none' }; },
        startCheckout: async () => record('checkout'),
      },
      '@/lib/purchases': { purchasesAvailable: true, getPracticeProducts: async () => { record('products'); return []; } },
      '@/types': { PLAN_PRICES: { solo: { monthly: 1 } }, PLAN_LIMITS: { solo: 1 }, PERIOD_MONTHS: { monthly: 1 }, BILLING_PERIODS: ['monthly'] },
    });
    const { press, view } = h.open('app/pro/billing.tsx');
    await tick();
    assert.ok(texts(view()).includes(owner ? 'billing.android.info' : 'billing.ownerOnly'));
    assert.ok(!texts(view()).some(v => ['billing.checkout', 'billing.restore'].includes(v)));
    assert.deepEqual(h.events, owner ? ['status:fixture'] : []);
    if (owner) {
      const refresh = nodes(view()).find(n => n.props?.title === 'billing.android.refresh').props.onPress;
      await Promise.all([refresh(), refresh()]);
    }
    assert.deepEqual(h.events, owner ? ['status:fixture', 'status:fixture', 'refresh'] : []);
  }
});

test('Android Plus ignores stale refreshes, rejects overlap, and shows a failure only to the current viewer', async () => {
  const h = screens();
  const first = deferred(), second = deferred();
  let account = 'A';
  h.deps['@/lib/purchases'] = loadModule('src/lib/purchases.android.ts', {});
  h.deps['@/lib/serverClock'] = { serverNowMs: () => 1 };
  h.deps['@/lib/legal'] = {};
  h.deps['@/lib/chatRelease'] = { licensedPractice: () => false };
  h.deps['@/store/FamilyStore'] = { useFamily: () => ({
    mode: 'synced', session: { user: { id: account } }, state: { familyId: 'family-' + account },
    refresh: async () => {
      h.events.push(account);
      const failure = await (h.events.length === 1 ? first : second).promise;
      if (failure) throw Error('fixture');
    },
  }) };
  const { view, press } = h.open('app/tools/subscription.tsx');
  const stale = nodes(view()).find(n => n.props?.title === 'androidRefresh').props.onPress;
  const pending = stale();
  await stale();
  account = 'B';
  view();
  account = 'A';
  view();
  await stale();
  const current = press('androidRefresh');
  first.resolve(true);
  await pending;
  assert.ok(!texts(view()).includes('androidRefreshError'));
  assert.ok(nodes(view()).find(n => n.props?.title === 'androidRefresh').props.disabled);
  second.resolve(true);
  await current;
  assert.ok(texts(view()).includes('androidRefreshError'));
  assert.deepEqual(h.events, ['A', 'A']);
});

test('Android SOS requires a confirmed credit, retries unknown status and rechecks before using it', async () => {
  const h = screens();
  const valid = { configured: true, premium: false, credits: 1, includedRemaining: 0 };
  let status: any = null;
  const crisisStatus = async () => status;
  h.deps['@/lib/purchases'] = { getCrisisPackage: () => { throw Error('no packages'); } };
  h.deps['@/lib/useNow'] = { useNow: () => 0 };
  h.deps['@/lib/errors'] = {};
  h.deps['@/components/care/HandoffReview'] = {};
  h.deps['@/store/careMap'] = {};
  h.deps['expo-router'].router = { push: (href: any) => h.events.push(href.params.orgId) };
  h.deps['@/store/useCare'] = { useCare: () => ({
    care: { links: [], orgs: [], staff: [] }, crisisStatus,
    startCrisis: async () => { h.events.push('start'); return { orgId: 'test-org' }; },
    creditArrived() {}, buyExtraSession: async () => h.events.push('purchase'),
  }) };
  const { view, press } = h.open('src/components/care/CrisisReach.tsx', 'CrisisReach');
  await tick();
  assert.ok(texts(view()).includes('sos.androidUnknown'));
  assert.ok(!texts(view()).includes('sos.founderButton'));
  status = valid;
  press('sos.androidRefresh');
  await tick();
  assert.ok(texts(view()).includes('sos.usesCredit'));
  assert.deepEqual(h.events, []);
  status = { ...valid, credits: 0 };
  await press('sos.founderButton');
  assert.ok(texts(view()).includes('sos.androidUnavailable'));
  assert.deepEqual(h.events, []);
  status = valid;
  press('sos.androidRefresh');
  await tick();
  assert.deepEqual(h.events, []);
  await press('sos.founderButton');
  assert.deepEqual(h.events, ['start', 'test-org']);
});
