// App Review: permission strings say every use (5.1.1); iOS copy doesn't point outside the app for plans (3.1.1/3.1.3).
// SOS privacy copy says what the practice really sees. The bulk-invite sheet says how many families were left out.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const expo = JSON.parse(readFileSync('app.json', 'utf8')).expo;
const picker = expo.plugins.find((p: any) => Array.isArray(p) && p[0] === 'expo-image-picker')[1];
const locale = (lang: string, ns: string) => JSON.parse(readFileSync(`src/locales/${lang}/${ns}.json`, 'utf8'));

test('camera and photo strings cover receipts, documents, screenshots and logos, the same in both places', () => {
  assert.equal(expo.ios.infoPlist.NSCameraUsageDescription, picker.cameraPermission);
  assert.equal(expo.ios.infoPlist.NSPhotoLibraryUsageDescription, picker.photosPermission);
  for (const word of [/receipt/, /lab report/, /discharge plan/]) assert.match(picker.cameraPermission, word);
  for (const word of [/receipt/, /lab report/, /discharge plan/, /screenshot/, /logo/]) assert.match(picker.photosPermission, word);
  // The camera is really used only for the first two.
  assert.doesNotMatch(picker.cameraPermission, /logo|screenshot/);
  for (const f of ['src/lib/receipts.ts', 'src/lib/docAi.ts']) assert.match(readFileSync(f, 'utf8'), /launchCameraAsync/, f);
});

test('iOS plan copy points nowhere outside the app, in either language', () => {
  for (const l of ['en', 'es']) {
    const pro = locale(l, 'pro');
    for (const s of [pro.billing.moreFamiliesIos, pro.plan.tiersIos]) {
      assert.doesNotMatch(s, /outside|fuera|web|online|en línea|contact|contacta|\$|Organi[sz]ation|Organización/i, s);
    }
  }
});

test('SOS privacy copy says what the practice sees, not "messages only", in both languages', () => {
  const body = { en: locale('en', 'careTeam').crisisBannerBody, es: locale('es', 'careTeam').crisisBannerBody };
  assert.doesNotMatch(body.en, /Messages only/);
  assert.match(body.en, /family's name/);
  assert.match(body.en, /days in recovery/);
  assert.doesNotMatch(body.es, /Solo mensajes/);
  assert.match(body.es, /días en recuperación/);
  const sos = { en: locale('en', 'pro').invite.sosBody, es: locale('es', 'pro').invite.sosBody };
  assert.doesNotMatch(sos.en, /You only see messages/);
  assert.match(sos.en, /days in recovery/);
  assert.doesNotMatch(sos.es, /Solo ves los mensajes/);
  assert.match(sos.es, /días en recuperación/);
});

test('the password-reset redirect list has the web origin, for the record', () => {
  const toml = readFileSync('supabase/config.toml', 'utf8');
  const urls = JSON.parse(toml.match(/additional_redirect_urls = (\[.*\])/)![1]);
  assert.ok(urls.includes('familybridge://**'));
  assert.ok(urls.includes('https://familybridge-app.vercel.app/**'));
  assert.ok(urls.includes('https://app.familybridgeapp.com/**'));
});

test('calendar purpose strings cover saving meetings without asking for reminder or full iOS 17 access', () => {
  const calendar = expo.plugins.find((p: any) => Array.isArray(p) && p[0] === 'expo-calendar')[1];
  assert.equal(calendar.writeOnlyAccess, true);
  assert.equal(calendar.remindersPermission, false);
  assert.match(calendar.calendarPermission, /save a meeting or appointment/);
  assert.match(calendar.writeOnlyCalendarPermission, /meeting link/);
  for (const lang of ['en', 'es']) {
    const copy = locale(lang, 'partners');
    assert.ok(copy.calendarDenied.includes(copy.invite));
  }
});
