// The provider code kept on this device (src/lib/pendingConnect.ts): a code saved by an older build as a whole pasted
// link run together is recovered, or dropped when it holds no code.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadModule } from './helpers/module';

function load() {
  const store = new Map<string, string>();
  const AsyncStorage = {
    getItem: async (k: string) => store.get(k) ?? null, setItem: async (k: string, v: string) => { store.set(k, v); },
    removeItem: async (k: string) => { store.delete(k); }, multiRemove: async (ks: string[]) => { ks.forEach((k) => store.delete(k)); },
  };
  const pc = loadModule('src/lib/pendingConnect.ts', { '@react-native-async-storage/async-storage': { __esModule: true, default: AsyncStorage }, '@/lib/links': loadModule('src/lib/links.ts', {}) });
  return { pc, store };
}
const KEY = 'fb.pendingConnectCode';

test('a link saved run together by an older build reads as its code', async () => {
  const { pc, store } = load();
  store.set(KEY, 'HTTPSFAMILYBRIDGEAPPVERCELAPPCONNECTAB12CD34');
  assert.equal(await pc.readPendingConnect(), 'AB12CD34');
  store.set(KEY, 'FAMILYBRIDGEJOINXYZ789');
  assert.equal(await pc.readPendingConnect(), 'XYZ789');
});

test('a long stored value with no code is dropped; a normal code reads as saved', async () => {
  const { pc, store } = load();
  store.set(KEY, 'HTTPSFAMILYBRIDGEAPPVERCELAPP');
  assert.equal(await pc.readPendingConnect(), null);
  assert.equal(store.has(KEY), false, 'removed from the device');
  await pc.savePendingConnect('AB12CD34');
  assert.equal(await pc.readPendingConnect(), 'AB12CD34');
  store.set(KEY, 'ABCDEFGHIJKL');
  assert.equal(await pc.readPendingConnect(), 'ABCDEFGHIJKL', 'twelve characters is still a code');
});

test('a code saved before any family is offered in any family; once a family is made with it, in that family only', async () => {
  const { pc } = load();
  await pc.savePendingConnect('AB12CD34');
  assert.equal(await pc.readPendingConnect(), 'AB12CD34', 'before any family');
  assert.equal(await pc.readPendingConnect('fam-b'), 'AB12CD34', 'a family joined after a connect link was opened');
  await pc.tagPendingConnect('fam-a');
  assert.equal(await pc.readPendingConnect('fam-a'), 'AB12CD34', 'the family made with it');
  assert.equal(await pc.readPendingConnect('fam-b'), null, 'not a family joined later on this device');
  assert.equal(await pc.readPendingConnect(), null, 'not a new sign-up on this device either');
  await pc.tagPendingConnect('fam-b');
  assert.equal(await pc.readPendingConnect('fam-a'), 'AB12CD34', 'stays the first family\'s');
  await pc.clearPendingConnect();
  assert.equal(await pc.readPendingConnect('fam-a'), null);
});
