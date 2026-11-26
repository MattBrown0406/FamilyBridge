// Password reset and email confirmation links point straight at the web pages with a one-time code (Nov 26): they work in
// any browser and mail app, and a mail scanner that only fetches the page can't use the link up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadModule } from './helpers/module';

const reset = loadModule('src/lib/resetLink.ts', {});
const confirm = loadModule('src/lib/confirmLink.ts', { '@/lib/links': { APP_WEB_URL: 'https://app.familybridgeapp.com' } });

test('a reset link with a one-time code is read', () => {
  const l = reset.parseResetLink('https://app.familybridgeapp.com/reset-password?token_hash=abc123DEF456&type=recovery');
  assert.equal(l.tokenHash, 'abc123DEF456');
  assert.equal(reset.resetLinkKey(l), 'hash:abc123DEF456');
  // A code meant for something else is not a reset.
  assert.equal(reset.parseResetLink('https://x/reset-password?token_hash=abc123DEF456&type=email').tokenHash, null);
  // The older forms still work.
  assert.equal(reset.resetLinkKey(reset.parseResetLink('familybridge:///reset-password#access_token=a&refresh_token=b&type=recovery')), 'tokens:a');
});

test('the one-time code signs the reset in with verifyOtp(recovery)', async () => {
  const calls: any[] = [];
  const auth = {
    setSession: async () => ({ data: { session: null }, error: new Error('no') }),
    exchangeCodeForSession: async () => ({ data: { session: null }, error: new Error('no') }),
    verifyOtp: async (p: any) => { calls.push(p); return { data: { session: { user: { email: 'a@b.c' } } }, error: null }; },
  };
  const s = await reset.sessionFromResetLink(auth, { tokenHash: 'abc123DEF456' });
  assert.deepEqual(calls, [{ token_hash: 'abc123DEF456', type: 'recovery' }]);
  assert.equal(s.user.email, 'a@b.c');
  const bad = await reset.sessionFromResetLink({ ...auth, verifyOtp: async () => ({ data: { session: null }, error: new Error('expired') }) }, { tokenHash: 'abc123DEF456' });
  assert.equal(bad, null, 'an expired code is an invalid link');
});

test('a confirmation link with a one-time code is confirmed without signing this browser in', async () => {
  assert.equal(confirm.confirmTokenHash('https://app.familybridgeapp.com/email-confirmed?token_hash=pkce_abc12345&type=email'), 'pkce_abc12345');
  assert.equal(confirm.confirmTokenHash('https://app.familybridgeapp.com/email-confirmed'), null);
  assert.equal(confirm.confirmTokenHash('https://x/email-confirmed?token_hash=<script>'), null);
  const sent: any[] = [];
  (globalThis as any).fetch = async (u: string, init: any) => { sent.push({ u, init }); return { ok: true }; };
  assert.equal(await confirm.confirmWithToken('pkce_abc12345', 'https://p.supabase.co', 'anon'), 'ok');
  assert.equal(sent[0].u, 'https://p.supabase.co/auth/v1/verify');
  assert.deepEqual(JSON.parse(sent[0].init.body), { type: 'email', token_hash: 'pkce_abc12345' });
  (globalThis as any).fetch = async () => ({ ok: false });
  assert.equal(await confirm.confirmWithToken('pkce_abc12345', 'https://p.supabase.co', 'anon'), 'expired');
  (globalThis as any).fetch = async () => { throw new Error('Network request failed'); };
  assert.equal(await confirm.confirmWithToken('pkce_abc12345', 'https://p.supabase.co', 'anon'), 'expired');
});

test('Forgot password asks for the web reset page on every platform', () => {
  const src = readFileSync('app/welcome.tsx', 'utf8');
  assert.match(src, /resetPasswordForEmail\(email\.trim\(\), \{ redirectTo: `\$\{APP_WEB_URL\}\/reset-password` \}\)/);
});
