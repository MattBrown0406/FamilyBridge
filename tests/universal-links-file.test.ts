// The Apple App Site Association file, so universal links can be switched on later. The web build copies public/ to its
// output, and Vercel serves a file with no extension as a download unless told otherwise.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

const expo = JSON.parse(readFileSync('app.json', 'utf8')).expo;

test('the file names this app and the two link paths the app handles', () => {
  const aasa = JSON.parse(readFileSync('public/.well-known/apple-app-site-association', 'utf8'));
  const [detail] = aasa.applinks.details;
  const app = `4D2KRG86P2.${expo.ios.bundleIdentifier}`;
  assert.deepEqual(detail.appIDs, [app]);
  assert.equal(detail.appID, app, 'the older key, for iOS before 13');
  assert.deepEqual(detail.components, [{ '/': '/join/*' }, { '/': '/connect/*' }]);
  assert.deepEqual(detail.paths, ['/join/*', '/connect/*']);
  for (const route of ['app/join/[code].tsx', 'app/connect/[code].tsx']) assert.ok(existsSync(route), route);
});

test('Vercel serves it as JSON', () => {
  const headers = JSON.parse(readFileSync('vercel.json', 'utf8')).headers;
  const rule = headers.find((h: any) => h.source === '/.well-known/apple-app-site-association');
  assert.deepEqual(rule.headers, [{ key: 'Content-Type', value: 'application/json' }]);
});

test('the capability stays off until it is switched on deliberately (it needs an Apple change and an interactive build)', () => {
  assert.equal(expo.ios.associatedDomains, undefined);
});
