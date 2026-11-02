// Deleting the account: if the server finished but its answer was lost, a retry gets 401 (the user is gone).
// The screen then asks the auth server and, only when it says the user doesn't exist, signs out as after a delete.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadModule } from './helpers/module';

const gone = { name: 'AuthApiError', status: 403, code: 'user_not_found', message: 'User from sub claim in JWT does not exist' };
const offline = { name: 'AuthRetryableFetchError', status: 0, message: 'Failed to fetch' };

function setup(invoke: () => Promise<any>, getUser: () => Promise<any>) {
  const slots: any[] = []; let at = 0;
  const react = { useState: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = init; return [slots[k], (v: any) => (slots[k] = typeof v === 'function' ? v(slots[k]) : v)]; } };
  const el = (type: any, props: any) => ({ type, props });
  const signOuts: any[] = [];
  const marks: string[] = [];
  let marked = false;
  const authErrors = loadModule('src/lib/authErrors.ts', { '@/i18n': { default: { t: (k: string) => k } } });
  const { AccountSection } = loadModule('src/components/AccountSection.tsx', {
    react, 'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) }, 'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' },
    'react-native': { Linking: {}, Switch: 'Switch', View: 'View' }, '@/components/AiConsent': { useAiConsent: () => ({ granted: false }) },
    '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }), '@/lib/authErrors': authErrors,
    '@/lib/errors': { functionFailure: async (e: any) => ({ status: e?.context?.status ?? 0, error: null, code: null }) },
    '@/lib/legal': { PRIVACY_URL: '', TERMS_URL: '' }, '@/theme': { colors: {}, space: () => 0 },
    '@/lib/supabase': { supabase: { functions: { invoke }, auth: { getUser } } },
    '@/store/FamilyStore': { useFamily: () => ({ mode: 'synced', signOut: async (o: any) => { signOuts.push(o); },
      markDeletion: async () => { marks.push('mark'); marked = true; return 'u1'; },
      unmarkDeletion: async (uid: string) => { marks.push(`unmark ${uid}`); marked = false; },
      forgetDeleted: async (uid: string) => { marks.push(`forget ${uid}`); const was = marked; marked = false; return was; } }) },
  });
  const all = (n: any): any[] => (!n || typeof n !== 'object' ? [] : Array.isArray(n) ? n.flatMap(all) : [n, ...all(n.props?.children)]);
  const render = () => { at = 0; return all(AccountSection()); };
  const confirm = () => render().find((n) => n.props?.title === 'delete.confirm').props.onPress();
  const errText = () => render().filter((n) => n.type === 'Small').map((n) => n.props.children).find((c) => c === 'delete.failed') ?? null;
  return { confirm, errText, signOuts, marks };
}
const status = (s: number) => ({ error: { context: { status: s } } });

test('a retry after a lost answer gets 401, the user no longer exists: treated as deleted and signed out', async () => {
  const s = setup(async () => status(401), async () => ({ data: { user: null }, error: gone }));
  await s.confirm();
  assert.deepEqual(s.signOuts, [{ forget: true }]);
  assert.equal(s.errText(), null);
});

test('the answer itself was lost (network error) and the user is gone: signed out', async () => {
  const s = setup(async () => { throw new Error('network'); }, async () => ({ data: { user: null }, error: gone }));
  await s.confirm();
  assert.deepEqual(s.signOuts, [{ forget: true }]);
});

test('getUser itself failing on the network, or the user still there, is not a delete', async () => {
  for (const getUser of [async () => ({ data: { user: null }, error: offline }), async () => { throw new Error('offline'); }, async () => ({ data: { user: { id: 'u1' } }, error: null })]) {
    const s = setup(async () => status(0), getUser);
    await s.confirm();
    assert.deepEqual(s.signOuts, [], 'stays signed in');
    assert.equal(s.errText(), 'delete.failed');
  }
});

test('a 500 from the function is a failure without asking the auth server', async () => {
  let asked = 0;
  const s = setup(async () => status(500), async () => (asked++, { data: { user: null }, error: gone }));
  await s.confirm();
  assert.equal(asked, 0);
  assert.deepEqual(s.signOuts, []);
  assert.equal(s.errText(), 'delete.failed');
});

// Round 57: the answer was lost and the token then expired: auth-js's refresh failed and removed the session, so the
// app's own sign-out kept the account's private data, and a retry got "session missing" and said delete.failed.
// A marker set before asking makes such a sign-out remove the data; a definite "not deleted" answer clears it.
const missing = { name: 'AuthSessionMissingError', status: 400, message: 'Auth session missing!' };
const noRefresh = { name: 'AuthApiError', status: 400, code: 'refresh_token_not_found', message: 'Invalid Refresh Token: Refresh Token Not Found' };

test('round 57: the deletion is marked before the server is asked', async () => {
  const s = setup(async () => ({ error: null }), async () => ({ data: { user: null }, error: gone }));
  await s.confirm();
  assert.equal(s.marks[0], 'mark');
  assert.deepEqual(s.signOuts, [{ forget: true }]);
});

test('round 57: a lost answer and then no session to ask with: the data goes and the screen signs out', async () => {
  for (const error of [missing, noRefresh]) {
    const s = setup(async () => status(0), async () => ({ data: { user: null }, error }));
    await s.confirm();
    assert.deepEqual(s.marks, ['mark', 'forget u1']);
    assert.deepEqual(s.signOuts, [{ forget: true }]);
    assert.equal(s.errText(), null);
  }
});

test('round 57: a definite "not deleted" answer clears the marker; a lost one or a 401 keeps it', async () => {
  for (const [st, kept] of [[500, false], [409, false], [400, false], [0, true], [401, true]] as const) {
    const s = setup(async () => status(st), async () => ({ data: { user: { id: 'u1' } }, error: null }));
    await s.confirm();
    assert.deepEqual(s.marks, kept ? ['mark'] : ['mark', 'unmark u1'], `status ${st}`);
    assert.equal(s.errText(), 'delete.failed');
  }
});
