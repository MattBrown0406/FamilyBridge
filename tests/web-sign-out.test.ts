// The web app's Sign out in the top bar (November 20): web only, signed-in accounts only, and it forgets the account's
// private data in this browser.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { loadModule } from './helpers/module';

function render(opts: { os: string; mode: string; width?: number }) {
  const calls: any[] = [];
  const el = (type: any, props: any) => ({ type, props: props ?? {} });
  const mod = loadModule('src/components/WebSignOut.tsx', {
    react: { useRef: (v: any) => ({ current: v }) },
    'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' },
    'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) },
    '@expo/vector-icons': { Ionicons: 'I' },
    'react-native': { Platform: { OS: opts.os }, Pressable: 'P', Text: 'T', useWindowDimensions: () => ({ width: opts.width ?? 1200 }) },
    '@/store/FamilyStore': { useFamily: () => ({ mode: opts.mode, signOut: async (o: any) => { calls.push(o); } }) },
    '@/theme': { colors: new Proxy({}, { get: (_o, k) => String(k) }) },
  }, { process: { env: {} } });
  return { tree: mod.WebSignOut(), calls };
}

test('shown on the web to a signed-in family or practice; never on the phone app or in a demo', () => {
  assert.ok(render({ os: 'web', mode: 'synced' }).tree);
  assert.ok(render({ os: 'web', mode: 'pro' }).tree);
  assert.equal(render({ os: 'ios', mode: 'synced' }).tree, null);
  for (const mode of ['demo', 'proDemo', 'signedOut', 'loading', 'offline']) assert.equal(render({ os: 'web', mode }).tree, null, mode);
});

test('signs out and forgets the private data in this browser; a wide window shows the words, a narrow one the icon', async () => {
  const r = render({ os: 'web', mode: 'synced', width: 1200 });
  const kids = [r.tree.props.children].flat().filter(Boolean);
  assert.ok(kids.some((k: any) => k.type === 'T' && k.props.children === 'header.signOut'));
  r.tree.props.onPress();
  r.tree.props.onPress(); // a double click signs out once
  await new Promise((res) => setTimeout(res, 0));
  assert.deepEqual(r.calls, [{ forget: true }]);
  const narrow = render({ os: 'web', mode: 'synced', width: 400 });
  assert.ok(![narrow.tree.props.children].flat().filter(Boolean).some((k: any) => k.type === 'T'));
});

test('in the family top bar next to the avatar, and in the practice top bar; Spanish too', () => {
  assert.match(readFileSync('src/components/HeaderMe.tsx', 'utf8'), /<WebSignOut \/>/);
  assert.match(readFileSync('app/pro/(tabs)/_layout.tsx', 'utf8'), /headerRight: \(\) => <View style=\{\{ marginRight: 14 \}\}><WebSignOut \/><\/View>/);
  assert.equal(JSON.parse(readFileSync('src/locales/es/common.json', 'utf8')).header.signOut, 'Cerrar sesión');
});
