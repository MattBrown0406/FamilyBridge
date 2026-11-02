// The consult offer's week is measured from the server's readAt on the server's clock, not on a phone that runs fast.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadModule } from './helpers/module';
import * as serverClock from '../src/lib/serverClock';

const H = 3600e3;
const el = (type: any, props: any) => ({ type, props });
const { ConsultOffer } = loadModule('src/components/ServiceOffers.tsx', {
  '@expo/vector-icons': { Ionicons: 'I' }, 'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) },
  'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' }, 'react-native': { Linking: { openURL: async () => {} }, Text: 'T', View: 'V' },
  '@/components/BrandProvider': { useBrand: () => null }, '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }),
  '@/lib/links': { COACHING_URL: 'c', FAMILY_SQUARES_URL: 's', FREEDOM_CONSULT_URL: 'https://example.org/consult', tracked: (u: string) => u },
  '@/lib/serverClock': serverClock, '@/lib/serviceOffers': { offersAllowed: () => true, recentSosEnded: () => false },
  '@/store/FamilyStore': { useFamily: () => ({ state: {}, me: { role: 'parent' }, mode: 'synced' }) },
  '@/theme': { colors: {}, space: () => 0 },
});

test('consult offer: a read 6 days old by the server is offered, even on a phone 2 days fast', (t) => {
  t.after(() => serverClock.setClockOffset(0));
  serverClock.setClockOffset(-48 * H);
  const readAt = new Date(serverClock.serverNowMs() - 6 * 24 * H).toISOString(); // 8 days old on this phone's clock
  assert.notEqual(ConsultOffer({ window: 'opening', readAt }), null);
  const old = new Date(serverClock.serverNowMs() - 8 * 24 * H).toISOString();
  assert.equal(ConsultOffer({ window: 'opening', readAt: old }), null, 'a read over a week old by the server is not');
});
