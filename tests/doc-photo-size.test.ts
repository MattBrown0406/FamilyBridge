// doc-ai refuses a photo whose base64 is over 5,000,000 characters (422 too_large). The pickers stop a photo over
// 3.7 MB first, on the web (by size, and by what was read) and on a phone (by the re-encoded photo's base64), with
// photo wording; PDFs keep their 5 MB. A too_large answer reads as "a smaller photo" when only photos were sent and
// "fewer pages" otherwise, whatever the server's sentence.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { loadModule } from './helpers/module';

type Row = Record<string, any>;
const b64 = (rawBytes: number) => 'A'.repeat(Math.ceil(rawBytes / 3) * 4);

function docAi(os: 'web' | 'ios', picked: { photos?: Row[]; files?: Row[] }, read = 'QUJD') {
  class FileReader { result = ''; onload: () => void = () => {}; onerror = () => {}; readAsDataURL() { this.result = `data:x;base64,${read}`; this.onload(); } }
  return loadModule('src/lib/docAi.ts', {
    'expo-document-picker': { getDocumentAsync: async () => ({ canceled: false, assets: picked.files ?? [] }) },
    'expo-file-system/legacy': { readAsStringAsync: async () => read, EncodingType: { Base64: 'base64' } },
    'expo-image-picker': {
      launchImageLibraryAsync: async () => ({ canceled: false, assets: picked.photos ?? [] }),
      launchCameraAsync: async () => ({ canceled: false, assets: picked.photos ?? [] }),
      requestCameraPermissionsAsync: async () => ({ granted: true }),
    },
    'react-native': { Platform: { OS: os } },
    '@/i18n': { __esModule: true, default: { t: (k: string) => k, language: 'en' } },
    '@/lib/errors': { aiFailureText: () => 'ai', functionFailure: async () => ({}) },
    '@/lib/supabase': { supabase: null },
  }, { fetch: async () => ({ blob: async () => 'blob' }), FileReader });
}
const file = (mimeType: string, size: number | undefined) => ({ name: 'f', mimeType, uri: 'blob:x', size });

test('the photo cap keeps base64 under doc-ai\'s 5,000,000 characters', () => {
  const m = docAi('ios', {});
  assert.ok(Math.ceil(m.MAX_IMAGE_BYTES / 3) * 4 < 5_000_000);
  assert.equal(m.imageTooBig(b64(m.MAX_IMAGE_BYTES)), false);
  assert.equal(m.imageTooBig(b64(m.MAX_IMAGE_BYTES + 3)), true);
  assert.equal(m.imageTooBig('A'.repeat(5_000_001)), true);
});

test('web: a photo over 3.7 MB fails as photo-too-big; a 4.5 MB PDF still goes through', async () => {
  await assert.rejects(docAi('web', { files: [file('image/jpeg', 4_500_000)] }).pickPhotos(false), /photo-too-big/);
  await assert.rejects(docAi('web', { files: [file('image/png', 4_500_000)] }).pickFiles(), /photo-too-big/, 'a photo through the file picker too');
  // Size unknown: checked by what was read.
  await assert.rejects(docAi('web', { files: [file('image/jpeg', undefined)] }, b64(4_000_000)).pickPhotos(false), /photo-too-big/);
  const ok = await docAi('web', { files: [file('application/pdf', 4_500_000)] }).pickFiles();
  assert.equal(ok.length, 1);
  await assert.rejects(docAi('web', { files: [file('application/pdf', 5_500_000)] }).pickFiles(), /too-big/);
});

test('phone: the re-encoded photo is checked by its base64', async () => {
  const big = { fileName: 'a', mimeType: 'image/jpeg', base64: b64(4_000_000), uri: 'x' };
  const small = { fileName: 'b', mimeType: 'image/jpeg', base64: b64(1_000_000), uri: 'y' };
  await assert.rejects(docAi('ios', { photos: [small, big] }).pickPhotos(false), /photo-too-big/);
  await assert.rejects(docAi('ios', { photos: [big] }).pickPhotos(true), /photo-too-big/);
  assert.equal((await docAi('ios', { photos: [small] }).pickPhotos(true)).length, 1);
});

test('a too_large answer: photo wording for photos, fewer pages otherwise', () => {
  const { docFailureText } = docAi('ios', {});
  const f = { status: 422, error: 'That photo is too large. Try a smaller one.', code: 'too_large' };
  assert.equal(docFailureText(f, [{ media_type: 'image/jpeg' }, { media_type: 'image/png' }]), 'common:errors.photoTooLarge');
  assert.equal(docFailureText(f, [{ media_type: 'application/pdf' }]), 'common:errors.docTooLong');
  assert.equal(docFailureText(f, [{ media_type: 'image/jpeg' }, { media_type: 'application/pdf' }]), 'common:errors.docTooLong');
  assert.equal(docFailureText({ status: 413, error: null, code: null }, [{ media_type: 'image/jpeg' }]), 'common:errors.photoTooLarge');
});

test('the photo strings exist in English and Spanish, and DocSource shows them', () => {
  for (const l of ['en', 'es']) {
    assert.ok(JSON.parse(readFileSync(`src/locales/${l}/common.json`, 'utf8')).errors.photoTooLarge, l);
    assert.ok(JSON.parse(readFileSync(`src/locales/${l}/aftercare.json`, 'utf8')).source.photoTooBig, l);
  }
  assert.match(readFileSync('src/components/docs/DocSource.tsx', 'utf8'), /m === 'photo-too-big' \? t\('source\.photoTooBig'\)/);
});
