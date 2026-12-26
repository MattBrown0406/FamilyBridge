import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadModule } from './helpers/module';
import { miniReact, nodes, texts } from './helpers/miniReact';

const now = Date.parse('2026-12-20T10:00:00.000Z');
const update = {
  available: true,
  topic: 'appointments',
  code: 'appointment_scheduled',
  at: '2026-12-21T10:00:00.000Z',
  end: new Date(now + 5000).toISOString(),
  displayMs: 30000,
  notice: 'Required notice',
  scope: { topic: 'appointments', provider: 'Test', recipient: 'you', signer: 'Demo', purpose: 'Support' },
};

function mount() {
  const m = miniReact();
  let background!: (state: string) => void;
  let hide!: () => void;
  let finish!: (result: unknown) => void;
  let duration = 0;
  const { PrivateUpdates } = loadModule(
    'src/components/PrivateUpdates.tsx',
    {
      'expo-router': { useFocusEffect: (fn: () => void) => m.react.useEffect(fn, []) },
      react: m.react,
      'react/jsx-runtime': { jsx: m.jsx, jsxs: m.jsx, Fragment: 'fragment' },
      'react-i18next': {
        useTranslation: () => ({
          t: (k: string, v?: unknown) => (v ? k + JSON.stringify(v) : k),
          i18n: { language: 'es' },
        }),
      },
      'react-native': {
        AppState: {
          currentState: 'active',
          addEventListener: (_: string, f: typeof background) => {
            background = f;
            return { remove() {} };
          },
        },
        View: 'View',
      },
      '@/components/ui': new Proxy({}, { get: (_, k) => String(k) }),
      '@/lib/dates': { fmtDayYear: (s: string) => s, dayKey: () => '', fmtTime: (s: string) => s },
      '@/lib/serverClock': { serverNowMs: () => now },
      '@/lib/supabase': {
        supabase: {
          functions: {
            invoke: (name: string, args: unknown) => {
              assert.equal(name, 'clinical-updates');
              assert.deepEqual(args, { body: { release: 'release-1', topic: 'appointments' } });
              return new Promise((resolve) => {
                finish = resolve;
              });
            },
          },
        },
      },
      '@/theme': { space: (n: number) => n },
    },
    {
      setTimeout: (f: () => void, t: number) => {
        hide = f;
        duration = t;
      },
      clearTimeout: () => {},
    },
  );
  const render = () =>
    m.render(() =>
      PrivateUpdates({ release: { id: 'release-1', info: ['substance_use', 'appointments', 'billing'] } }),
    );
  const open = () =>
    nodes(render())
      .find((n) => n.props?.title === 'release.info.appointments')
      .props.onPress();
  const reply = (values: Record<string, unknown> = {}) => finish({ data: { ...update, ...values } });
  return {
    open,
    reply,
    text: () => texts(render()),
    background: () => background('background'),
    expire: () => hide(),
    duration: () => duration,
  };
}

test('private update shows the approved scope and closes by the earlier release deadline', async () => {
  const screen = mount();
  assert(!screen.text().some((t) => /billing|substance_use/.test(t)));
  const task = screen.open();
  screen.reply();
  await task;
  assert(screen.text().includes(update.notice));
  assert(screen.text().some((t) => t.includes('Support')));
  assert(screen.duration() > 0 && screen.duration() <= 5000);
  screen.expire();
  assert(!screen.text().includes(update.notice));
});

test('backgrounding hides a private update and discards a response still in flight', async () => {
  const screen = mount();
  const first = screen.open();
  screen.background();
  screen.reply();
  await first;
  assert(!screen.text().includes(update.notice));
  const second = screen.open();
  screen.reply();
  await second;
  assert(screen.text().includes(update.notice));
  screen.background();
  assert(!screen.text().includes(update.notice));
});

test('expired, incomplete and mismatched private updates are never rendered', async () => {
  for (const patch of [
    { end: new Date(now - 1).toISOString() },
    { code: 'phase_completed' },
    { at: undefined },
    { at: 'bad date' },
    { notice: {} },
    { scope: { ...update.scope, recipient: 'other' } },
  ]) {
    const screen = mount();
    const task = screen.open();
    screen.reply(patch);
    await task;
    assert(screen.text().includes('privateUpdates.closed'), JSON.stringify(patch));
    assert(!screen.text().includes('privateUpdates.appointments'));
  }
});
