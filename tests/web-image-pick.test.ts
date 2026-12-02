import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadModule } from './helpers/module';

// On the web, expo-image-picker never settles when a non-image is chosen through "All files". The coach screenshots,
// receipt photos and practice logo now go through the file picker there, limited to the types each takes, with the
// real type; another type fails with a message the screen already has (docUnreadable) instead of nothing happening.
type Row = Record<string, any>;
const NEVER = () => new Promise(() => {});
const file = (mimeType: string, name = 'f') => ({ name, mimeType, uri: `blob:${name}`, size: 1000 });

function helper(files: Row[], asked: Row[] = []) {
  return loadModule('src/lib/webImagePick.ts', {
    'expo-document-picker': { getDocumentAsync: async (o: Row) => (asked.push(o), { canceled: false, assets: files }) },
  }, {
    fetch: async () => ({ blob: async () => 'b' }),
    FileReader: class { result = ''; onload = () => {}; onerror = () => {}; readAsDataURL() { this.result = 'data:x;base64,QUJD'; this.onload(); } },
  });
}

test('pickWebImages: asks for the given types, keeps the real type, and refuses another type', async () => {
  const asked: Row[] = [];
  const h = helper([file('image/webp'), file('image/gif')], asked);
  assert.deepEqual((await h.pickWebImages(h.WEB_IMAGE_TYPES, true)).map((f: Row) => f.mimeType), ['image/webp', 'image/gif']);
  assert.deepEqual(asked[0].type, ['image/jpeg', 'image/png', 'image/webp', 'image/gif']);
  await assert.rejects(helper([file('image/png'), file('application/pdf')]).pickWebImages(['image/png'], true), /unsupported/);
  assert.equal(await helper([file('image/png')]).webBase64('blob:x'), 'QUJD');
});

test('receipts on the web: the photo comes through the file picker (never the image picker), and a PDF fails as unsupported', async () => {
  const load = (files: Row[]) => loadModule('src/lib/receipts.ts', {
    'expo-image-picker': { UIImagePickerPreferredAssetRepresentationMode: { Compatible: 'compatible' }, launchImageLibraryAsync: NEVER, launchCameraAsync: NEVER, requestCameraPermissionsAsync: async () => ({ granted: true }) },
    'react-native': { Platform: { OS: 'web' } },
    '@/lib/supabase': { supabase: null },
    '@/lib/webImagePick': helper(files),
  });
  assert.equal(await load([file('image/png', 'r')]).pickReceipt('library'), 'blob:r');
  await assert.rejects(load([file('application/pdf')]).pickReceipt('library'), /unsupported/);
  await assert.rejects(load([file('image/gif')]).pickReceipt('library'), /unsupported/, 'the receipts bucket takes JPEG, PNG and WebP');
});

test('receipts on a phone: the image picker is used as before', async () => {
  const r = loadModule('src/lib/receipts.ts', {
    'expo-image-picker': { UIImagePickerPreferredAssetRepresentationMode: { Compatible: 'compatible' }, launchImageLibraryAsync: async () => ({ canceled: false, assets: [{ uri: 'file://p' }] }) },
    'react-native': { Platform: { OS: 'ios' } },
    '@/lib/supabase': { supabase: null },
    '@/lib/webImagePick': { pickWebImages: NEVER },
  });
  assert.equal(await r.pickReceipt('library'), 'file://p');
});

// A tiny hook runner for a component: useState/useRef slots, effects skipped.
function hooks() {
  const slots: any[] = [];
  let at = 0;
  const react = {
    useState: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = typeof init === 'function' ? init() : init; return [slots[k], (v: any) => (slots[k] = typeof v === 'function' ? v(slots[k]) : v)]; },
    useRef: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = { current: init }; return slots[k]; },
    useEffect: () => { at; }, useMemo: (f: () => unknown) => f(), useCallback: (f: unknown) => f,
  };
  return { react, reset: () => { at = 0; } };
}
const el = (type: any, props: any) => ({ type, props });
const jsx = { jsx: el, jsxs: el, Fragment: 'Fragment' };
const texts = (node: any): string[] => {
  if (node == null || typeof node === 'boolean') return [];
  if (typeof node === 'string' || typeof node === 'number') return [String(node)];
  if (Array.isArray(node)) return node.flatMap(texts);
  return texts(node.props?.children);
};
const findProps = (node: any, pred: (p: Row) => boolean): Row | null => {
  if (!node || typeof node !== 'object') return null;
  if (Array.isArray(node)) { for (const n of node) { const r = findProps(n, pred); if (r) return r; } return null; }
  if (node.props && pred(node.props)) return node.props;
  return findProps(node.props?.children, pred);
};

const coachDeps = (h: ReturnType<typeof hooks>, files: Row[], asked: unknown[][]): Row => ({
      '@expo/vector-icons': { Ionicons: 'Ionicons' },
      '@/components/AiConsent': { useAiConsent: () => ({ request: async () => true }) },
      '@/components/PlusUpsell': { FreeLeft: 'FreeLeft', PlusUpsell: 'PlusUpsell', usePlus: () => true },
      '@/lib/freeAi': { useFreeAi: () => ({ checkUsedUp: async () => false, usedUp: false, left: 5, refresh: async () => 5 }) },
      '@/store/careMap': { isLinkLive: () => false },
      'expo-router': { router: { setParams: () => {}, push: () => {} }, useNavigation: () => ({ setParams: () => {} }), useLocalSearchParams: () => ({}), useFocusEffect: () => {} },
      react: h.react, 'react/jsx-runtime': jsx,
      'expo-router/react-navigation': { useHeaderHeight: () => 0 },
      'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) },
      'react-native': new Proxy({ Platform: { OS: 'web' }, StyleSheet: { create: (s: unknown) => s } }, { get: (o: Row, k) => (k in o ? o[k as string] : String(k)) }),
      '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }),
      'expo-image-picker': { UIImagePickerPreferredAssetRepresentationMode: { Compatible: 'compatible' }, launchImageLibraryAsync: NEVER },
      '@/lib/webImagePick': helper(files),
      '@/components/ConfirmButton': { ConfirmButton: 'ConfirmButton' }, '@/components/safety/CrisisNotice': { CrisisNotice: 'CrisisNotice' }, '@/lib/coach': { MAX_SHOT_BYTES: 3_700_000, askCoach: async (...a: unknown[]) => (asked.push(a), { reply: 'ok' }), coachConfigured: () => true, CoachError: class extends Error {}, coachFailureText: () => '', looksLikeCrisis: () => false },
      '@/lib/limits': { clip: (s: string) => s },
      '@/lib/recoveryDays': { daysInRecovery: () => 0 },
      '@/lib/familyGuard': { forFamily: (_f: unknown, fn: unknown) => fn },
      '@/lib/id': { uid: () => 'id' },
      '@/lib/labels': { typedRelation: () => '' },
      '@/lib/scores': { familyMembers: () => [], recoveryMember: () => undefined },
      '@/store/FamilyStore': { useFamily: () => ({ state: { familyId: 'f1', coach: [], members: [], pacts: [], insights: [] }, me: { id: 'm1', name: 'Pat', role: 'parent' }, mode: 'synced', update: () => {} }) },
      '@/theme': { colors: {}, radius: {}, space: () => 0 },
});

test('practice logo on the web: a non-image chosen says so instead of nothing happening', async () => {
  const h = hooks();
  const { BrandingCard } = loadModule('src/components/pro/BrandingCard.tsx', {
    '@expo/vector-icons': { Ionicons: 'Ionicons' },
    'expo-image-picker': { UIImagePickerPreferredAssetRepresentationMode: { Compatible: 'compatible' }, launchImageLibraryAsync: NEVER },
    react: h.react, 'react/jsx-runtime': jsx,
    'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) },
    '@/components/ChoicePressable': { ChoicePressable: 'Pressable' }, 'react-native': { ActivityIndicator: 'AI', Image: 'Image', Platform: { OS: 'web' }, Pressable: 'Pressable', Text: 'Text', View: 'View' },
    '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }),
    '@/lib/brand': { brandPalette: (c: string) => ({ primary: c }), isHex: () => true, logoUrl: () => null, staleLogos: () => [] },
    '@/lib/errors': { friendlyError: (_m: unknown, k: string) => k },
    '@/lib/limits': { clip: (s: string) => s, LIMITS: { brandName: 40 }, limitTyped: (_a: string, b: string) => b },
    '@/lib/supabase': { supabase: null }, '@/store/FamilyStore': { useFamily: () => ({ mode: 'pro' }) },
    '@/store/ProStore': { usePro: () => ({ pro: { org: { id: 'o1', name: 'P', brandPrimary: '#1F6F78' } }, update: () => {}, refresh: async () => {} }) },
    '@/lib/webImagePick': helper([file('application/pdf')]),
    '@/theme': { colors: {}, radius: {}, space: () => 0 },
  });
  const render = () => { h.reset(); return BrandingCard(); };
  await findProps(render(), (p) => p.title === 'brand.addLogo' || p.title === 'brand.changeLogo')!.onPress();
  assert.ok(texts(render()).includes('common:errors.imageOnly'), texts(render()).join(' | '));
});

test('coach screenshots on the web: the real type is sent, and a non-image says so instead of nothing happening', async () => {
  const asked: unknown[][] = [];
  const mount = (files: Row[]) => {
    const h = hooks();
    const { default: Coach } = loadModule('app/(tabs)/coach.tsx', coachDeps(h, files, asked));
    const render = () => { h.reset(); return Coach(); };
    return { render, attach: () => findProps(render(), (p) => p.accessibilityLabel === 'live:shots.attach')!.onPress(), send: () => findProps(render(), (p) => p.accessibilityLabel === 'ask')!.onPress() };
  };
  const ok = mount([file('image/webp', 'a'), file('image/gif', 'b')]);
  await ok.attach();
  await ok.send();
  const images = JSON.stringify(asked).match(/"media_type":"[^"]+"/g);
  assert.deepEqual(images, ['"media_type":"image/webp"', '"media_type":"image/gif"'], JSON.stringify(asked).slice(0, 300));
  const bad = mount([file('application/pdf')]);
  await bad.attach();
  assert.ok(texts(bad.render()).includes('common:errors.imageOnly'), texts(bad.render()).join(' | '));
});

test('coach screenshots on the web: a file over 3.7 MB is refused with the "too long" words, before anything is sent', async () => {
  // The same screen harness, with a big file chosen.
  const h = hooks();
  const asked: unknown[][] = [];
  const { default: Coach } = loadModule('app/(tabs)/coach.tsx', coachDeps(h, [{ ...file('image/png', 'big'), size: 3_800_000 }], asked));
  const render = () => { h.reset(); return Coach(); };
  await findProps(render(), (p) => p.accessibilityLabel === 'live:shots.attach')!.onPress();
  assert.ok(texts(render()).includes('common:errors.docTooLong'), texts(render()).join(' | '));
  const imgs: string[] = [];
  const walk = (n: any) => { if (!n || typeof n !== 'object') return; if (Array.isArray(n)) return n.forEach(walk); if (n.type === 'Image' && n.props?.source?.uri) imgs.push(n.props.source.uri); walk(n.props?.children); };
  walk(render());
  assert.deepEqual(imgs, [], 'not attached');
});

test('coach: the server\'s too_large (a big screenshot from any device) shows the same "too long" words', () => {
  const i18n = { t: (k: string) => k, language: 'en' };
  const errors = loadModule('src/lib/errors.ts', { '@/i18n': { __esModule: true, default: i18n } });
  const coach = loadModule('src/lib/coach.ts', { '@/i18n': { __esModule: true, default: i18n }, '@/lib/errors': errors, '@/lib/supabase': { supabase: null } },
    { process: { env: {} } });
  assert.equal(coach.coachFailureText(new coach.CoachError('That screenshot is too large.', 'too_large', undefined, 422, 'That screenshot is too large.')), 'common:errors.docTooLong');
  assert.notEqual(coach.coachFailureText(new coach.CoachError('x', undefined, undefined, 422, 'x')), 'common:errors.docTooLong', 'another 422 keeps its own text');
});
