// The reset page signs its link in, and that loads the account behind it. For a practice account, or a family with a
// white label, the app's stack is keyed by the brand (BrandProvider), so every screen was started over a moment later:
// the reset page, started over, had forgotten the link it had just used (a one-time code, already taken out of the
// address) and said "this link is invalid". No practice professional could set a new password.
// Two fixes, both tested here: the stack keeps its key while such a page is in front, and what the page read is kept
// outside the screen, so a screen started over anyway picks up the same sign-in.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { deferred, loadModule, tick } from './helpers/module';

/** One mounted screen: its own hook state (a second one is the same screen started over). */
const hooks = () => {
  const slots: any[] = []; let at = 0; let effects: any[] = []; const prev: Record<number, any[]> = {}; const cleanups: (() => void)[] = [];
  const react = {
    useState: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = typeof init === 'function' ? init() : init; return [slots[k], (v: any) => { slots[k] = typeof v === 'function' ? v(slots[k]) : v; }]; },
    useRef: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = { current: init }; return slots[k]; },
    useMemo: (f: any) => f(),
    createContext: () => ({ Provider: 'Provider' }), useContext: () => null,
    useEffect: (fn: any, deps?: any[]) => { effects.push({ k: at++, fn, deps }); },
  };
  const run = (C: () => any) => { at = 0; effects = []; const tree = C(); for (const e of effects) { const p = prev[e.k]; if (!e.deps || !p || e.deps.some((d: any, j: number) => d !== p[j])) { prev[e.k] = e.deps; const c = e.fn(); if (typeof c === 'function') cleanups.push(c); } } return tree; };
  return { react, run, unmount: () => cleanups.splice(0).forEach((c) => c()) };
};
const el = (type: any, props: any) => ({ type, props });
const find = (n: any, pred: (p: any) => boolean): any => { if (!n || typeof n !== 'object') return null; if (Array.isArray(n)) { for (const x of n) { const r = find(x, pred); if (r) return r; } return null; } if (n.props && pred(n.props)) return n.props; return find(n.props?.children, pred); };
const texts = (n: any, out: string[] = []): string[] => { if (typeof n === 'string') out.push(n); else if (Array.isArray(n)) n.forEach((x) => texts(x, out)); else if (n && typeof n === 'object') texts(n.props?.children, out); return out; };

/** A browser address bar: the page's link, until the page takes it out. */
const browser = (href: string) => {
  const u = new URL(href);
  const location = { get href() { return u.href; }, get hash() { return u.hash; }, get search() { return u.search; }, get pathname() { return u.pathname; } };
  return { location, history: { state: null, replaceState: (_s: unknown, _t: string, path: string) => { u.hash = ''; u.search = ''; u.pathname = path; } } };
};

const RESET_URL = 'https://app.familybridgeapp.com/reset-password?token_hash=abc123DEF456&type=recovery';

function resetPage(window: ReturnType<typeof browser>, o: { verify: () => Promise<any>; signedIn?: () => string | null; url?: () => string }) {
  const verifies: any[] = [];
  const updates: string[] = [];
  const signOuts: string[] = [];
  const nav: string[] = [];
  const cleared: string[][] = []; // what the page took off its own route (so the router can't put the link back)
  const resetLink = loadModule('src/lib/resetLink.ts', {}); // loaded once: what it keeps outlives a screen
  const auth = {
    setSession: async () => ({ data: { session: null }, error: new Error('no') }),
    exchangeCodeForSession: async () => ({ data: { session: null }, error: new Error('no') }),
    verifyOtp: (p: any) => { verifies.push(p); return o.verify(); },
    getSession: async () => { const id = (o.signedIn ?? (() => 'staff-1'))(); return { data: { session: id ? { user: { id } } : null } }; },
    updateUser: async (a: any) => { updates.push(a.password); return { error: null }; },
    signOut: async (a: any) => { signOuts.push(a?.scope); return { error: null }; },
  };
  const mount = () => {
    const h = hooks();
    const { default: Reset } = loadModule('app/reset-password.tsx', {
      // As expo-linking on the web: the address as it is now.
      'expo-linking': { useLinkingURL: () => (o.url ? o.url() : h.react.useState(() => window.location.href)[0]), getLinkingURL: () => window.location.href, openURL: async () => {} },
      'expo-router': { router: { replace: (r: string) => nav.push(r) }, useNavigation: () => ({ setParams: (p: Record<string, undefined>) => { cleared.push(Object.keys(p)); } }), Stack: { Screen: 'S' } },
      react: h.react, 'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' },
      'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) }, 'react-native': { ActivityIndicator: 'AI', Platform: { OS: 'web' } },
      '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }), '@/lib/authErrors': { friendlyAuthError: (m: string) => m },
      '@/lib/resetLink': resetLink,
      '@/lib/supabase': { supabase: { auth } },
      '@/store/FamilyStore': { useFamily: () => ({ signIn: async () => null }) },
      '@/theme': { colors: {}, space: () => 0 },
    }, { window });
    return { render: () => h.run(Reset), unmount: h.unmount };
  };
  return { mount, verifies, updates, signOuts, nav, cleared, resetLink };
}
const staffSession = { data: { session: { user: { id: 'staff-1', email: 'pat@practice.example' } } }, error: null };

test('the app stack keeps its key while a link page is in front, and takes the brand\'s key once the person moves on', () => {
  let mode = 'signedOut';
  let at = 'reset-password';
  const h = hooks();
  const { BrandProvider, stackKey } = loadModule('src/components/BrandProvider.tsx', {
    react: h.react, 'react/jsx-runtime': { jsx: (_t: any, p: any) => p, jsxs: (_t: any, p: any) => p },
    'expo-router': { useSegments: () => [at] },
    '@/lib/brand': { brandFor: () => null, familyBrand: (c: any) => c?.brand ?? null },
    '@/store/FamilyStore': { useFamily: () => ({ state: { care: mode === 'synced' ? { brand: { orgId: 'o1', primary: '#123456' } } : undefined }, mode }) },
    '@/store/ProStore': { usePro: () => ({ pro: mode === 'pro' ? { org: { id: 'o1' } } : null }) },
    '@/theme': { applyBrandColors: () => {} },
  });
  const key = () => { let k = ''; h.run(() => BrandProvider({ children: (x: string) => { k = x; return null; } })); return k; };
  // The reset link signs a practice account in: signed out → loading → practice, on the reset page throughout.
  assert.equal(key(), 'familybridge');
  mode = 'loading';
  assert.equal(key(), 'familybridge');
  mode = 'pro';
  assert.equal(key(), 'familybridge', 'not redrawn under the reset page');
  // The password is saved and the person goes on into the app: now the practice's key.
  at = 'pro';
  assert.equal(key(), 'pro');
  // A family with a white label, on the confirmation page and the payment return.
  at = 'email-confirmed';
  mode = 'synced';
  assert.equal(key(), 'pro', 'held as it was');
  at = '(tabs)';
  assert.equal(key(), 'o1:#123456');
  // Everywhere else the key follows the brand at once, as before.
  mode = 'pro';
  assert.equal(key(), 'pro');
  assert.equal(stackKey('pro', 'familybridge', 'welcome'), 'pro');
  assert.equal(stackKey('pro', undefined, 'reset-password'), 'pro', 'the first key is the brand\'s');
  assert.equal(stackKey('pro', 'familybridge', 'billing-complete'), 'familybridge');
});

test('reset page: a link that arrives with an error is cleaned from the address and stays invalid, also after an earlier good link', async () => {
  // An earlier link signed in fine and is kept (the form was open in this tab).
  const good = browser(RESET_URL);
  const p = resetPage(good, { verify: async () => staffSession });
  const first = p.mount();
  first.render(); await tick(); await tick();
  assert.ok(find(first.render(), (x) => x.label === 'reset.new'), 'the form');
  assert.deepEqual(p.cleared.at(-1), ['token_hash', 'type', '#'], 'the link came off the screen\'s own route too');
  first.unmount();
  // Then an expired link is opened: its error used to stay in the address bar (the page returned before cleaning).
  const dead = browser('https://app.familybridgeapp.com/reset-password#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid');
  // The same kept link as the first page (one browser tab): the module that keeps it is shared.
  const again = (window: ReturnType<typeof browser>) => {
    const h = hooks();
    const { default: Reset } = loadModule('app/reset-password.tsx', {
      'expo-linking': { useLinkingURL: () => window.location.href, getLinkingURL: () => window.location.href, openURL: async () => {} },
      'expo-router': { router: { replace: () => {} }, useNavigation: () => ({ setParams: () => {} }), Stack: { Screen: 'S' } },
      react: h.react, 'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' },
      'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) }, 'react-native': { ActivityIndicator: 'AI', Platform: { OS: 'web' } },
      '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }), '@/lib/authErrors': { friendlyAuthError: (m: string) => m },
      '@/lib/resetLink': p.resetLink,
      '@/lib/supabase': { supabase: { auth: { verifyOtp: async () => staffSession, getSession: async () => ({ data: { session: null } }) } } },
      '@/store/FamilyStore': { useFamily: () => ({ signIn: async () => null }) },
      '@/theme': { colors: {}, space: () => 0 },
    }, { window });
    return { render: () => h.run(Reset), unmount: h.unmount };
  };
  const second = again(dead);
  second.render(); await tick(); await tick();
  assert.equal(dead.location.href, 'https://app.familybridgeapp.com/reset-password', 'the error is out of the address bar');
  assert.equal(find(second.render(), (x) => x.label === 'reset.new'), null, 'no form');
  assert.ok(texts(second.render()).includes('reset.invalidTitle'), 'it says the link didn\'t work');
  // Started over on the cleaned address (or the address read again): still invalid, never the earlier link's form.
  second.unmount();
  const third = again(dead);
  third.render(); await tick(); await tick();
  assert.equal(find(third.render(), (x) => x.label === 'reset.new'), null, 'the earlier link\'s form is not offered in its place');
  assert.equal(p.resetLink.heldResetAttempt()?.key, 'error', 'kept as a link with no sign-in (nothing of the link itself)');
});

test('reset page started over while its link is being verified: one verify, and the form (not "invalid") once it lands', async () => {
  const window = browser(RESET_URL);
  const verify = deferred<any>();
  const p = resetPage(window, { verify: () => verify.promise });
  // The link opens the page: it reads the one-time code, starts the sign-in and takes the code out of the address.
  const first = p.mount();
  first.render(); await tick();
  assert.deepEqual(p.verifies, [{ token_hash: 'abc123DEF456', type: 'recovery' }]);
  assert.equal(window.location.href, 'https://app.familybridgeapp.com/reset-password', 'the code is out of the address bar');
  // The stack's key changes mid-verify (the account behind the link is a practice's): the screen is started over.
  first.unmount();
  const second = p.mount();
  second.render(); await tick();
  assert.equal(find(second.render(), (x) => x.label === 'reset.new'), null, 'still checking');
  assert.deepEqual(texts(second.render()).filter((x) => x === 'reset.invalidTitle'), [], 'never "invalid" while the link is being verified');
  verify.resolve(staffSession); await tick(); await tick();
  const form = second.render();
  assert.ok(find(form, (x) => x.label === 'reset.new'), 'the new-password form shows');
  assert.equal(p.verifies.length, 1, 'the one-time code is used once');
  // And the new password saves.
  find(second.render(), (x) => x.label === 'reset.new').onChangeText('a new password');
  find(second.render(), (x) => x.label === 'reset.confirm').onChangeText('a new password');
  await find(second.render(), (x) => x.title === 'reset.save').onPress();
  assert.deepEqual(p.updates, ['a new password']);
  // A new password ends the account's sessions everywhere else (Sign out itself only ends this device's).
  assert.deepEqual(p.signOuts, ['others']);
  assert.deepEqual(texts(second.render()).filter((x) => x === 'reset.doneTitle'), ['reset.doneTitle']);
});

test('reset page started over after the link was verified (the account loaded a moment later): the form again, no second verify', async () => {
  const window = browser(RESET_URL);
  const p = resetPage(window, { verify: async () => staffSession });
  const first = p.mount();
  first.render(); await tick(); await tick();
  assert.ok(find(first.render(), (x) => x.label === 'reset.new'));
  first.unmount();
  const second = p.mount();
  second.render(); await tick(); await tick();
  assert.ok(find(second.render(), (x) => x.label === 'reset.new'), 'the form, not "invalid"');
  assert.equal(p.verifies.length, 1);
  // Saved, then started over once more (on the web the page stays up to say so): it says saved, and offers no form.
  find(second.render(), (x) => x.label === 'reset.new').onChangeText('a new password');
  find(second.render(), (x) => x.label === 'reset.confirm').onChangeText('a new password');
  await find(second.render(), (x) => x.title === 'reset.save').onPress();
  second.unmount();
  const third = p.mount();
  third.render(); await tick(); await tick();
  assert.equal(find(third.render(), (x) => x.label === 'reset.new'), null);
  assert.deepEqual(texts(third.render()).filter((x) => x === 'reset.doneTitle'), ['reset.doneTitle']);
  // "Use it here" ends it: the page with no link is invalid again.
  find(third.render(), (x) => x.title === 'reset.doneHere').onPress();
  assert.deepEqual(p.nav, ['/']);
  assert.equal(p.resetLink.resetAttempt(), null);
});

test('the kept sign-in never gives a new password to another account, and is forgotten after a while', async () => {
  // No link at all (opened by hand): invalid, as before.
  const bare = resetPage(browser('https://app.familybridgeapp.com/reset-password'), { verify: async () => staffSession });
  const b = bare.mount();
  b.render(); await tick(); await tick();
  assert.deepEqual(texts(b.render()).filter((x) => x === 'reset.invalidTitle'), ['reset.invalidTitle']);
  assert.equal(bare.verifies.length, 0);

  // A link that didn't work stays invalid for a screen started over.
  const dead = resetPage(browser(RESET_URL), { verify: async () => ({ data: { session: null }, error: new Error('expired') }) });
  const d1 = dead.mount();
  d1.render(); await tick(); await tick();
  d1.unmount();
  const d2 = dead.mount();
  d2.render(); await tick(); await tick();
  assert.deepEqual(texts(d2.render()).filter((x) => x === 'reset.invalidTitle'), ['reset.invalidTitle']);
  assert.equal(dead.verifies.length, 1);

  // Another account is signed in on this browser by the time Save is pressed: nothing is changed, and the link is over.
  let who: string | null = 'staff-1';
  const other = resetPage(browser(RESET_URL), { verify: async () => staffSession, signedIn: () => who });
  const o = other.mount();
  o.render(); await tick(); await tick();
  find(o.render(), (x) => x.label === 'reset.new').onChangeText('a new password');
  find(o.render(), (x) => x.label === 'reset.confirm').onChangeText('a new password');
  who = 'someone-else';
  await find(o.render(), (x) => x.title === 'reset.save').onPress();
  assert.deepEqual(other.updates, []);
  assert.deepEqual(other.signOuts, [], 'and nobody is signed out anywhere');
  assert.deepEqual(texts(o.render()).filter((x) => x === 'reset.invalidTitle'), ['reset.invalidTitle']);
  assert.equal(other.resetLink.resetAttempt(), null);

  // What was read is kept for half an hour, not for good.
  const lib = loadModule('src/lib/resetLink.ts', {});
  let started = 0;
  const a = lib.startResetAttempt('hash:x', async () => { started++; return null; }, 1_000);
  assert.equal(lib.startResetAttempt('hash:x', async () => { started++; return null; }, 2_000), a, 'the same link is tried once');
  assert.equal(started, 1);
  assert.equal(lib.resetAttempt(1_000 + lib.RESET_ATTEMPT_MS), a);
  assert.equal(lib.resetAttempt(1_001 + lib.RESET_ATTEMPT_MS), null);
});

test('a form left open longer than the half hour still saves: the limit is on opening the page with no link, not on the form', async () => {
  const window = browser(RESET_URL);
  const p = resetPage(window, { verify: async () => staffSession });
  const page = p.mount();
  page.render(); await tick(); await tick();
  assert.ok(find(page.render(), (x) => x.label === 'reset.new'));
  // She is interrupted, and comes back to the form 45 minutes later.
  const real = Date.now;
  Date.now = () => real() + 45 * 60e3;
  try {
    find(page.render(), (x) => x.label === 'reset.new').onChangeText('a new password');
    find(page.render(), (x) => x.label === 'reset.confirm').onChangeText('a new password');
    await find(page.render(), (x) => x.title === 'reset.save').onPress();
    assert.deepEqual(p.updates, ['a new password'], 'saved, not "this link is invalid"');
    assert.deepEqual(texts(page.render()).filter((x) => x === 'reset.invalidTitle'), []);
    assert.deepEqual(texts(page.render()).filter((x) => x === 'reset.doneTitle'), ['reset.doneTitle']);
  } finally { Date.now = real; }

  // The same wait, with the browser reporting the page's own cleaned address meanwhile (it does on any window
  // message): the open form reads its own link again, and stays.
  const w2 = browser(RESET_URL);
  let address = w2.location.href;
  const hooks2 = { url: () => address };
  const p2 = resetPage(w2, { verify: async () => staffSession, url: hooks2.url });
  const page2 = p2.mount();
  page2.render(); await tick(); await tick();
  assert.ok(find(page2.render(), (x) => x.label === 'reset.new'));
  Date.now = () => real() + 45 * 60e3;
  try {
    address = w2.location.href; // now the cleaned one
    assert.equal(address, 'https://app.familybridgeapp.com/reset-password');
    page2.render(); await tick(); await tick();
    assert.ok(find(page2.render(), (x) => x.label === 'reset.new'), 'the form stays');
    assert.deepEqual(texts(page2.render()).filter((x) => x === 'reset.invalidTitle'), []);
    // Opening the page afresh with no link, that long after: invalid, as before.
    page2.unmount();
    const fresh = p2.mount();
    fresh.render(); await tick(); await tick();
    assert.deepEqual(texts(fresh.render()).filter((x) => x === 'reset.invalidTitle'), ['reset.invalidTitle']);
  } finally { Date.now = real; }
});

test('the kept link goes when its account leaves this device: the next person pressing Back finds no form and no email', async () => {
  const window = browser(RESET_URL);
  const p = resetPage(window, { verify: async () => staffSession });
  const first = p.mount();
  first.render(); await tick(); await tick();
  assert.ok(find(first.render(), (x) => x.label === 'reset.new'));
  assert.ok(texts(first.render()).join(' ').includes('reset.') , 'the form is up');
  first.unmount(); // she went on into the app without saving
  // Another account leaving (the one that was signed in here before the link opened) is not this link's.
  p.resetLink.forgetResetOf('someone-else');
  p.resetLink.forgetResetOf(null);
  assert.ok(p.resetLink.heldResetAttempt(), 'kept');
  // She signs out: the store tells the reset link (FamilyStore's teardownIdentity).
  p.resetLink.forgetResetOf('staff-1');
  assert.equal(p.resetLink.heldResetAttempt(), null);
  assert.equal(p.resetLink.resetAttempt(), null);
  // The next person presses Back to the page, minutes later: invalid, with nobody's email and no form.
  const back = p.mount();
  back.render(); await tick(); await tick();
  const tree = back.render();
  assert.deepEqual(texts(tree).filter((x) => x === 'reset.invalidTitle'), ['reset.invalidTitle']);
  assert.equal(find(tree, (x) => x.label === 'reset.new'), null);
  assert.equal(JSON.stringify(tree).includes('pat@practice.example'), false);
  assert.equal(p.verifies.length, 1);

  // A form still open when its account signs out saves nothing (the link is over), whoever is signed in by then.
  const w2 = browser(RESET_URL);
  const p2 = resetPage(w2, { verify: async () => staffSession });
  const open = p2.mount();
  open.render(); await tick(); await tick();
  p2.resetLink.forgetResetOf('staff-1');
  find(open.render(), (x) => x.label === 'reset.new').onChangeText('a new password');
  find(open.render(), (x) => x.label === 'reset.confirm').onChangeText('a new password');
  await find(open.render(), (x) => x.title === 'reset.save').onPress();
  assert.deepEqual(p2.updates, []);
  assert.deepEqual(texts(open.render()).filter((x) => x === 'reset.invalidTitle'), ['reset.invalidTitle']);

  // A link that is still signing in belongs to nobody yet: the account before it leaving doesn't end it.
  const lib = loadModule('src/lib/resetLink.ts', {});
  const signingIn = deferred<any>();
  const a = lib.startResetAttempt('hash:y', () => signingIn.promise, 1_000);
  lib.forgetResetOf('u-new');
  assert.equal(lib.heldResetAttempt(), a);
  signingIn.resolve({ user: { id: 'u-new' } }); await tick();
  assert.equal(a.userId, 'u-new');
  lib.forgetResetOf('u-new');
  assert.equal(lib.heldResetAttempt(), null);
});

test('the store tells both link pages when an account leaves, and the confirmation page\'s answer is dropped', async () => {
  const store = readFileSync('src/store/FamilyStore.tsx', 'utf8');
  const teardown = store.slice(store.indexOf('const teardownIdentity = useCallback('));
  const leaving = teardown.slice(0, teardown.indexOf('identity.current = null;'));
  assert.match(leaving, /if \(identity\.current\) \{[^}]*forgetResetOf\(identity\.current\);\s*forgetConfirmation\(\);\s*\}/, 'only when an account is leaving (not a start with nobody signed in, which a link page may be in the middle of)');
  const lib = loadModule('src/lib/confirmLink.ts', { '@/lib/links': { APP_WEB_URL: 'https://app.familybridgeapp.com' } });
  // An expired link read here stays "expired" for the page's own cleaned address...
  const now = 1_000;
  const bare = 'https://app.familybridgeapp.com/email-confirmed';
  assert.equal(await lib.confirmationFor(`${bare}?error=access_denied&error_code=otp_expired`, async () => 'ok', now), 'expired');
  assert.equal(await lib.confirmationFor(bare, async () => 'ok', now + 1), 'expired');
  // ...until the account leaves: nothing of it is kept.
  lib.forgetConfirmation();
  assert.equal(await lib.confirmationFor(bare, async () => 'ok', now + 2), 'ok');
});

test('confirmation page started over: the same answer (an expired link stays "expired"), and the code is checked once', async () => {
  const lib = loadModule('src/lib/confirmLink.ts', { '@/lib/links': { APP_WEB_URL: 'https://app.familybridgeapp.com' } });
  const cleared: string[][] = [];
  const mountOn = (window: ReturnType<typeof browser>, confirm: typeof lib.confirmWithToken) => {
    const h = hooks();
    const { default: Page } = loadModule('app/email-confirmed.tsx', {
      'expo-linking': { getLinkingURL: () => window.location.href, openURL: async () => {} },
      'expo-router': { router: { replace: () => {} }, useNavigation: () => ({ setParams: (p: Record<string, undefined>) => { cleared.push(Object.keys(p)); } }), Stack: { Screen: 'S' } },
      react: h.react, 'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' },
      'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) }, 'react-native': { ActivityIndicator: 'AI', Platform: { OS: 'web' } },
      '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }),
      '@/lib/confirmLink': { ...lib, confirmationFor: (url: string) => lib.confirmationFor(url, confirm) },
      '@/lib/links': { APP_STORE_URL: 'https://apps.apple.com/app/id1' }, '@/theme': { colors: {}, space: () => 0 },
    }, { window });
    return { render: () => h.run(Page), unmount: h.unmount };
  };
  // An expired one-time code, with the answer still on its way when the screen is started over.
  const window = browser('https://app.familybridgeapp.com/email-confirmed?token_hash=pkce_abc12345&type=email');
  const answer = deferred<'ok' | 'expired'>();
  const checks: string[] = [];
  const confirm = (token: string) => { checks.push(token); return answer.promise; };
  const first = mountOn(window, confirm);
  first.render(); await tick();
  assert.equal(window.location.href, 'https://app.familybridgeapp.com/email-confirmed');
  assert.deepEqual(cleared, [['token_hash', 'type', '#']], 'and off the screen\'s own route, so the router does not write the link back');
  first.unmount();
  const second = mountOn(window, confirm);
  second.render(); await tick();
  assert.deepEqual(texts(second.render()).filter((x) => /confirmed\.(ok|expired)Title/.test(x)), [], 'still checking, not "confirmed"');
  answer.resolve('expired'); await tick(); await tick();
  assert.deepEqual(texts(second.render()).filter((x) => /confirmed\.(ok|expired)Title/.test(x)), ['confirmed.expiredTitle']);
  assert.deepEqual(checks, ['pkce_abc12345'], 'checked once');

  // The older links: an error in the address is "expired", also for a screen started over on the cleaned address.
  const lib2 = loadModule('src/lib/confirmLink.ts', { '@/lib/links': { APP_WEB_URL: 'https://app.familybridgeapp.com' } });
  assert.equal(await lib2.confirmationFor('https://app.familybridgeapp.com/email-confirmed', async () => 'expired', 0), 'ok', 'a bare address with nothing read is the older link that confirmed on the way');
  assert.equal(await lib2.confirmationFor('https://app.familybridgeapp.com/email-confirmed#error=access_denied&error_code=otp_expired', async () => 'ok', 1_000), 'expired');
  assert.equal(await lib2.confirmationFor('https://app.familybridgeapp.com/email-confirmed', async () => 'ok', 2_000), 'expired', 'the cleaned address keeps the answer');
  assert.equal(await lib2.confirmationFor('https://app.familybridgeapp.com/email-confirmed', async () => 'ok', 1_001 + lib2.CONFIRM_KEPT_MS), 'ok', 'not kept for good');
});
