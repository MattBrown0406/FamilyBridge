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
