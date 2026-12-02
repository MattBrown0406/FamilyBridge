// Email confirmation (November 23): the link lands on a web page that works on any device, and a link that failed says so.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadModule } from './helpers/module';

const { confirmResult, CONFIRM_REDIRECT } = loadModule('src/lib/confirmLink.ts', { '@/lib/links': { APP_WEB_URL: 'https://app.familybridgeapp.com' } });

test('the confirmation link lands on the web app, not the app-only address', () => {
  assert.equal(CONFIRM_REDIRECT, 'https://app.familybridgeapp.com/email-confirmed');
});

test('a confirmed link and a failed one', () => {
  assert.equal(confirmResult('https://app.familybridgeapp.com/email-confirmed#access_token=a&refresh_token=b&type=signup'), 'ok');
  assert.equal(confirmResult('https://app.familybridgeapp.com/email-confirmed'), 'ok');
  assert.equal(confirmResult(null), 'ok');
  assert.equal(confirmResult('https://app.familybridgeapp.com/email-confirmed#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid'), 'expired');
  assert.equal(confirmResult('https://app.familybridgeapp.com/email-confirmed?error_code=otp_expired'), 'expired');
});

test('signing up again with a confirmed address says the account exists, not "check your email"', () => {
  const src = require('node:fs').readFileSync('src/store/FamilyStore.tsx', 'utf8') as string;
  const at = src.indexOf('const { data, error } = await supabase.auth.signUp(');
  const block = src.slice(at, at + 900);
  assert.match(block, /identities\?\.length \?\? 1\) === 0\) return friendlyAuthError\('User already registered'\)/);
  assert.ok(block.indexOf('identities') < block.indexOf('return CONFIRM_EMAIL'), 'checked before "check your email"');
});

test('the confirmation and web reset pages take the sign-in out of the address bar', () => {
  const fs = require('node:fs');
  // Through the shared helper, with the screen's own navigation: the router writes the address from its route, so the
  // link has to come off the route too (history.replaceState alone was undone at once, December 2).
  for (const f of ['app/email-confirmed.tsx', 'app/reset-password.tsx']) {
    const src = fs.readFileSync(f, 'utf8');
    assert.match(src, /clearLinkFromAddress\((ownParams\(navigation\)|clearParams)\)/, f);
    assert.match(src, /const navigation = useNavigation\(\);/, f);
    assert.doesNotMatch(src, /history\.replaceState/, `${f}: only through the helper`);
  }
  const win = (href: string) => {
    const u = new URL(href);
    const calls: string[] = [];
    return { calls, location: { get hash() { return u.hash; }, get search() { return u.search; }, get pathname() { return u.pathname; }, get href() { return u.href; } }, history: { state: null, replaceState: (_s: unknown, _t: string, path: string) => { calls.push(path); u.hash = ''; u.search = ''; u.pathname = path; } } };
  };
  const helper = (window: ReturnType<typeof win> | undefined, os = 'web') => loadModule('src/lib/linkAddress.ts', { 'react-native': { Platform: { OS: os } } }, window ? { window } : {});
  // A one-time code and a fragment: out of the address, and every name off the route ("#" is the router's fragment).
  let w = win('https://app.familybridgeapp.com/reset-password?token_hash=abc&type=recovery#access_token=t&refresh_token=r');
  let off: string[][] = [];
  helper(w).clearLinkFromAddress((p: Record<string, undefined>) => { off.push(Object.keys(p)); assert.ok(Object.values(p).every((v) => v === undefined)); });
  assert.equal(w.location.href, 'https://app.familybridgeapp.com/reset-password');
  assert.deepEqual(off, [['token_hash', 'type', '#']]);
  // Nothing in the address: nothing is touched (the page's own cleaned address, read again).
  off = [];
  helper(w).clearLinkFromAddress((p: Record<string, undefined>) => { off.push(Object.keys(p)); });
  assert.deepEqual([w.calls.length, off.length], [1, 0]);
  // A screen that is already gone (its navigation throws): the address is still cleaned.
  w = win('https://app.familybridgeapp.com/email-confirmed#error=access_denied');
  helper(w).clearLinkFromAddress(() => { throw new Error('gone'); });
  assert.equal(w.location.href, 'https://app.familybridgeapp.com/email-confirmed');
  // On a phone there is no address bar: nothing happens.
  w = win('https://app.familybridgeapp.com/reset-password?code=abc');
  helper(w, 'ios').clearLinkFromAddress(() => assert.fail('not on a phone'));
  assert.equal(w.calls.length, 0);
});

test('after the address is cleaned, the pages keep what they first read', () => {
  const fs = require('node:fs');
  // Kept outside the screens (a screen can be started over while its link is being used: link-pages-remount.test.ts).
  const conf = fs.readFileSync('app/email-confirmed.tsx', 'utf8') as string;
  assert.match(conf, /confirmationFor\(Linking\.getLinkingURL\(\)\)/, 'the confirmation page reads its address once, through the kept answer');
  assert.doesNotMatch(conf, /useLinkingURL/);
  const reset = fs.readFileSync('app/reset-password.tsx', 'utf8') as string;
  const keep = reset.indexOf('const attempt = key ? startResetAttempt(key, () => (parsed.error ? Promise.resolve(null) : sessionFromResetLink(supabase!.auth, parsed))) : openLink() ?? resetAttempt();');
  assert.ok(keep > 0 && keep < reset.indexOf("if (!attempt) return !cancelled && setReady('invalid');"), 'a cleaned address never turns a read link invalid');
  // A link that arrives with an error is read as one with no sign-in (and cleaned from the address like any other):
  // its cleaned address stays "invalid" and never offers an earlier link's form.
  assert.match(reset, /const key = parsed\.error \? 'error' : resetLinkKey\(parsed\);/);
  assert.doesNotMatch(reset, /if \(parsed\.error\) return/);
  assert.ok(reset.indexOf('clearLinkFromAddress(clearParams);') > keep, 'cleaned once read');
});

test('a reloaded confirmation page keeps its answer in the same tab (an expired link does not turn into "confirmed")', async () => {
  const tabStore = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, removeItem: (k: string) => { m.delete(k); }, m }; };
  const page = (sessionStorage: ReturnType<typeof tabStore>) => loadModule('src/lib/confirmLink.ts', { '@/lib/links': { APP_WEB_URL: 'https://app.familybridgeapp.com' } }, { sessionStorage });
  const bare = 'https://app.familybridgeapp.com/email-confirmed';
  const tab = tabStore();
  // An expired link is read; its address is cleaned; the page is reloaded (its memory gone, the tab's kept).
  assert.equal(await page(tab).confirmationFor(`${bare}#error=access_denied&error_code=otp_expired`, async () => 'ok', 1_000), 'expired');
  assert.equal(await page(tab).confirmationFor(bare, async () => 'ok', 2_000), 'expired', 'after a reload');
  // Only how it went and when are kept: never the link or its code.
  assert.deepEqual([...tab.m.entries()], [['fb.confirmLink', JSON.stringify({ at: 1_000, result: 'expired' })]]);
  // Not kept for good, and another tab (its own storage) reads a bare address as the older, already-confirmed link.
  assert.equal(await page(tab).confirmationFor(bare, async () => 'ok', 1_001 + 10 * 60e3), 'ok');
  assert.equal(await page(tabStore()).confirmationFor(bare, async () => 'ok', 2_000), 'ok');
  // A one-time code that confirmed: the reload says so too, and the code itself is not in the tab's storage.
  const tab2 = tabStore();
  const first = page(tab2);
  assert.equal(await first.confirmationFor(`${bare}?token_hash=pkce_abc12345&type=email`, async () => 'ok', 5_000), 'ok');
  await new Promise((r) => setTimeout(r, 0));
  assert.doesNotMatch(JSON.stringify([...tab2.m.entries()]), /pkce_abc12345/);
  assert.equal(await page(tab2).confirmationFor(bare, async () => 'expired', 6_000), 'ok');
  // Reloaded while the check was still on its way (the code is gone with the address): "didn't work", never "confirmed".
  const tab3 = tabStore();
  void page(tab3).confirmationFor(`${bare}?token_hash=pkce_abc12345&type=email`, () => new Promise(() => {}), 7_000);
  assert.equal(await page(tab3).confirmationFor(bare, async () => 'ok', 7_500), 'expired');
  // An account leaving this device takes the tab's copy with it.
  const leaving = page(tab);
  await leaving.confirmationFor(`${bare}#error=access_denied`, async () => 'ok', 9_000);
  leaving.forgetConfirmation();
  assert.equal(tab.m.size, 0);
  assert.equal(await page(tab).confirmationFor(bare, async () => 'ok', 9_500), 'ok');
  // Storage that throws (switched off in the browser): the page still answers from its own memory.
  const broken = { getItem: () => { throw new Error('off'); }, setItem: () => { throw new Error('off'); }, removeItem: () => { throw new Error('off'); } };
  const p = loadModule('src/lib/confirmLink.ts', { '@/lib/links': { APP_WEB_URL: 'https://app.familybridgeapp.com' } }, { sessionStorage: broken });
  assert.equal(await p.confirmationFor(`${bare}#error=access_denied`, async () => 'ok', 1), 'expired');
  assert.equal(await p.confirmationFor(bare, async () => 'ok', 2), 'expired');
  p.forgetConfirmation();
});
