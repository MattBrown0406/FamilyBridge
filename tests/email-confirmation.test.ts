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
  for (const f of ['app/email-confirmed.tsx', 'app/reset-password.tsx']) {
    assert.match(fs.readFileSync(f, 'utf8'), /history\.replaceState\(window\.history\.state, '', window\.location\.pathname\)/, f);
  }
});

test('after the address is cleaned, the pages keep what they first read', () => {
  const fs = require('node:fs');
  // Kept outside the screens (a screen can be started over while its link is being used: link-pages-remount.test.ts).
  const conf = fs.readFileSync('app/email-confirmed.tsx', 'utf8') as string;
  assert.match(conf, /confirmationFor\(Linking\.getLinkingURL\(\)\)/, 'the confirmation page reads its address once, through the kept answer');
  assert.doesNotMatch(conf, /useLinkingURL/);
  const reset = fs.readFileSync('app/reset-password.tsx', 'utf8') as string;
  const keep = reset.indexOf('const attempt = key ? startResetAttempt(key, () => sessionFromResetLink(supabase!.auth, parsed)) : openLink() ?? resetAttempt();');
  assert.ok(keep > 0 && keep < reset.indexOf("if (!attempt) return !cancelled && setReady('invalid');"), 'a cleaned address never turns a read link invalid');
});
