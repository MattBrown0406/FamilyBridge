import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deferred, loadModule, tick } from './helpers/module';

function harness() {
  let family: any = { mode: 'synced', session: { user: { id: 'admin-a' } }, isAdmin: true };
  const slots: any[] = []; let cursor = 0;
  let focusCleanup: (() => void) | undefined;
  const effects: (() => void)[] = [];
  let loader = async (): Promise<any> => 'A-private';
  let verified: string | null = null;
  const depsEqual = (a: any[], b: any[]) => a && b && a.length === b.length && a.every((v,i) => v === b[i]);
  const react: any = {
    useState: (initial: any) => { const i = cursor++; if (!(i in slots)) slots[i] = initial; return [slots[i], (v: any) => { slots[i] = v; }]; },
    useRef: (initial: any) => { const i = cursor++; return slots[i] ?? (slots[i] = { current: initial }); },
    useCallback: (fn: any, deps: any[]) => { const i = cursor++; if (!slots[i] || !depsEqual(slots[i].deps,deps)) slots[i] = { fn, deps }; return slots[i].fn; },
    // The admin layout's own is_app_admin answer (none here: the store's isAdmin decides).
    createContext: (value: any) => ({ value }), useContext: () => verified,
  };
  const module = loadModule('src/components/admin/useAdmin.ts', {
    react, 'expo-router': { useFocusEffect: (fn: () => any) => {
      const i = cursor++;
      if (slots[i] !== fn) { slots[i] = fn; effects.push(() => { focusCleanup?.(); focusCleanup = fn(); }); }
    } },
    '@/i18n': { t: (s: string) => s }, '@/lib/adminApi': { liveAdmin: {}, demoAdmin: {} },
    '@/store/FamilyStore': { useFamily: () => family },
  });
  return { render: () => { cursor = 0; const out = module.useAdminQuery(() => loader(), []); effects.splice(0).forEach(fn => fn()); return out; },
    setFamily: (f: any) => { family = f; }, setVerified: (uid: string | null) => { verified = uid; }, setLoad: (fn: typeof loader) => { loader = fn; }, blur: () => focusCleanup?.() };
}
test('second audit admin: account switch masks the old result on the first render', async () => {
  const h = harness(); h.render(); await tick();
  assert.equal(h.render().data, 'A-private');
  h.setLoad(() => new Promise(() => {}));
  h.setFamily({ mode: 'synced', session: { user: { id: 'admin-b' } }, isAdmin: true });
  assert.equal(h.render().data, null);
});
test('second audit admin: response arriving after sign-out cannot expose old private data', async () => {
  const h = harness(), old = deferred(); h.setLoad(() => old.promise); h.render();
  h.setFamily({ mode: 'signedOut', session: null, isAdmin: false }); h.render();
  old.resolve('A-private'); await tick();
  assert.equal(h.render().data, null);
});
test('second audit admin: blur invalidates an in-flight result', async () => {
  const h = harness(), old = deferred(); h.setLoad(() => old.promise); h.render();
  h.blur(); old.resolve('A-private'); await tick();
  assert.equal(h.render().data, null);
});
test('second audit admin: a non-admin session cannot start a privileged query', async () => {
  const h = harness(); let calls = 0;
  h.setFamily({ mode: 'synced', session: { user: { id: 'non-admin' } }, isAdmin: false });
  h.setLoad(async () => { calls++; return null; }); h.render(); await tick();
  assert.equal(calls, 0);
});
test('round 8 admin: the layout\'s verified admin check lets screens load when the store\'s check failed', async () => {
  const h = harness(); let calls = 0;
  h.setFamily({ mode: 'noFamily', session: { user: { id: 'admin-a' } }, isAdmin: false });
  h.setVerified('admin-a');
  h.setLoad(async () => { calls++; return 'ok'; }); h.render(); await tick();
  assert.equal(calls, 1);
  assert.equal(h.render().data, 'ok');
  // Verified for another account does not count.
  const other = harness(); let otherCalls = 0;
  other.setFamily({ mode: 'noFamily', session: { user: { id: 'admin-b' } }, isAdmin: false });
  other.setVerified('admin-a');
  other.setLoad(async () => { otherCalls++; return 'x'; }); other.render(); await tick();
  assert.equal(otherCalls, 0);
});
