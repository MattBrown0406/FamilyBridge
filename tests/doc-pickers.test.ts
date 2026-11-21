import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadModule } from './helpers/module';

// The document pickers read every chosen file or none. On the web the picker ignores selectionLimit, and a file that
// isn't a photo or a PDF used to be skipped without a word (so choosing only such files did nothing): more than 5 files
// or an unsupported one now fails with a reason DocSource shows (docTooLong, docUnreadable).
type Row = Record<string, any>;

function docAi(os: 'web' | 'ios', picked: { photos?: Row[]; files?: Row[]; asked?: Row[] }) {
  class FileReader { result = ''; onload: () => void = () => {}; onerror = () => {}; readAsDataURL() { this.result = 'data:x;base64,QUJD'; this.onload(); } }
  return loadModule('src/lib/docAi.ts', {
    'expo-document-picker': { getDocumentAsync: async (o: Row) => (picked.asked?.push(o), { canceled: false, assets: picked.files ?? [] }) },
    'expo-file-system/legacy': { readAsStringAsync: async () => 'QUJD', EncodingType: { Base64: 'base64' } },
    'expo-image-picker': { UIImagePickerPreferredAssetRepresentationMode: { Compatible: 'compatible' },
      // On the web the image picker never settles when a non-image is chosen: it must not be used there.
      launchImageLibraryAsync: async () => (os === 'web' ? new Promise(() => {}) : { canceled: false, assets: picked.photos ?? [] }),
      launchCameraAsync: async () => ({ canceled: false, assets: picked.photos ?? [] }),
      requestCameraPermissionsAsync: async () => ({ granted: true }),
    },
    'react-native': { Platform: { OS: os } },
    '@/i18n': { __esModule: true, default: { t: (k: string) => k, language: 'en' } },
    '@/lib/errors': { aiFailureText: () => 'x', functionFailure: async () => ({}) },
    '@/lib/supabase': { supabase: null },
  }, { fetch: async () => ({ blob: async () => 'blob' }), FileReader }) as { pickFiles: () => Promise<Row[]>; pickPhotos: (camera: boolean) => Promise<Row[]> };
}
const pdf = (n: number) => ({ name: `p${n}.pdf`, mimeType: 'application/pdf', uri: `file://p${n}`, size: 1000 });
const photo = (mimeType: string) => ({ fileName: 'a', mimeType, base64: 'QUJD', uri: 'x' });

test('pickFiles: more than 5 files fail as too-many instead of keeping the first 5', async () => {
  await assert.rejects(docAi('ios', { files: [1, 2, 3, 4, 5, 6].map(pdf) }).pickFiles(), /too-many/);
  assert.equal((await docAi('ios', { files: [1, 2, 3, 4, 5].map(pdf) }).pickFiles()).length, 5);
});

test('pickFiles: a file that is not a photo or a PDF fails as unsupported instead of being skipped', async () => {
  const doc = { name: 'notes.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', uri: 'file://d', size: 10 };
  await assert.rejects(docAi('ios', { files: [pdf(1), doc] }).pickFiles(), /unsupported/);
  await assert.rejects(docAi('ios', { files: [doc] }).pickFiles(), /unsupported/, 'only unsupported files: a reason, not an empty result');
  const ok = await docAi('ios', { files: [pdf(1), { name: 'scan.PDF', uri: 'file://s', size: 10 }] }).pickFiles();
  assert.deepEqual(ok.map((f) => f.media_type), ['application/pdf', 'application/pdf']);
});

test('pickPhotos on the web: photos come through the file picker, limited to images; too many or a non-image fail', async () => {
  const asked: Row[] = [];
  const file = (mimeType: string) => ({ name: 'f', mimeType, uri: 'blob:x', size: 1000 });
  const ok = await docAi('web', { files: [file('image/webp'), file('image/png')], asked }).pickPhotos(false);
  assert.deepEqual(ok.map((f) => [f.media_type, f.data]), [['image/webp', 'QUJD'], ['image/png', 'QUJD']], 'sent as the type it is');
  assert.deepEqual(asked[0].type, ['image/jpeg', 'image/png', 'image/webp', 'image/gif']);
  await assert.rejects(docAi('web', { files: Array.from({ length: 6 }, () => file('image/jpeg')) }).pickPhotos(false), /too-many/);
  // "All files" in the dialog: a PDF, a HEIC or an SVG through the Photos button fails as unsupported (not a pick that never settles).
  for (const t of ['application/pdf', 'image/heic', 'image/svg+xml']) await assert.rejects(docAi('web', { files: [file('image/jpeg'), file(t)] }).pickPhotos(false), /unsupported/, t);
});

test('pickPhotos on a phone: the re-encoded photo is sent as JPEG (or PNG), as before', async () => {
  const ok = await docAi('ios', { photos: [photo('image/heic'), photo('image/png')] }).pickPhotos(false);
  assert.deepEqual(ok.map((f) => f.media_type), ['image/jpeg', 'image/png']);
});

test('DocSource: too many or unsupported files show docTooLong or docUnreadable, never nothing', async () => {
  for (const [code, shown] of [['too-many', 'common:errors.docTooLong'], ['unsupported', 'common:errors.docUnreadable'], ['too-big', 'source.tooBig']]) {
    const slots: unknown[] = [];
    let at = 0;
    const react = { useState: (v: unknown) => { const i = at++; if (!(i in slots)) slots[i] = v; return [slots[i], (n: unknown) => { slots[i] = n; }]; } };
    const el = (type: any, props: any) => ({ type, props });
    const got: Row[][] = [];
    const { DocSource } = loadModule('src/components/docs/DocSource.tsx', {
      react, 'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'Fragment' },
      'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) },
      'react-native': { ActivityIndicator: 'AI', Platform: { OS: 'web' }, View: 'View' },
      '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }),
      '@/lib/docAi': { pickPhotos: async () => { throw new Error(code); }, pickFiles: async () => { throw new Error(code); } },
      '@/theme': { colors: {}, space: () => 0 },
    });
    const render = () => { at = 0; return DocSource({ onFiles: (f: Row[]) => got.push(f), busy: false }); };
    const find = (node: any, title: string): any => {
      if (!node || typeof node !== 'object') return null;
      if (Array.isArray(node)) { for (const n of node) { const r = find(n, title); if (r) return r; } return null; }
      if (node.props?.title === title) return node.props;
      return find(node.props?.children, title);
    };
    await find(render(), 'source.pdf').onPress();
    render();
    assert.equal(slots[2], shown, code);
    assert.equal(got.length, 0);
  }
});
