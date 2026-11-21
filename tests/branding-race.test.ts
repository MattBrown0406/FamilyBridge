// Drives the real BrandingCard (transpiled) with a small hook runner and a fake Supabase that keeps one organization
// row and the branding bucket's files, so races between saves can be checked end to end.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deferred, loadModule, tick } from './helpers/module';
import * as brand from '../src/lib/brand';

const ORG = '6f1c0a52-0000-4000-8000-000000000001';
const O = `${ORG}/logo-O.png`;

function makeServer() {
  return { db: { brand_name: null as string | null, brand_logo_path: O as string | null, brand_primary: '#1F6F78' }, files: new Set<string>([O]) };
}
type Server = ReturnType<typeof makeServer>;

let stamp = 0;
function mountCard(server: Server, opts: { slowUpdate?: boolean; failUpdate?: boolean; failRefresh?: boolean; failRead?: boolean; loseAnswer?: { once: boolean } } = {}) {
  const slots: any[] = [];
  let at = 0;
  const react = {
    useState: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = init; return [slots[k], (v: any) => (slots[k] = typeof v === 'function' ? v(slots[k]) : v)]; },
    useRef: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = { current: init }; return slots[k]; },
  };
  const proState: any = { pro: { org: { id: ORG, name: 'P', brandLogoPath: server.db.brand_logo_path ?? undefined, brandPrimary: server.db.brand_primary } } };
  const pendingUpdates: (() => void)[] = [];
  const removed: string[][] = [];
  let nextPick = '';
  const supabase = {
    from: (_t: string) => ({
      update: (vals: any) => {
        const where: [string, unknown][] = [];
        const chain: any = {
          eq: (c: string, v: unknown) => { where.push([c, v]); return chain; },
          is: (c: string, v: unknown) => { where.push([c, v]); return chain; },
          select: () => {
            const run = () => {
              if (opts.failUpdate) return { data: null, error: new Error('network') };
              const hit = where.every(([c, v]) => (c === 'id' ? v === ORG : (server.db as any)[c] === v));
              if (!hit) return { data: [], error: null };
              Object.assign(server.db, vals);
              // The update landed, but its answer never arrived (a REST timeout).
              if (opts.loseAnswer?.once) { opts.loseAnswer.once = false; return { data: null, error: new Error('timeout') }; }
              return { data: [{ brand_logo_path: server.db.brand_logo_path }], error: null };
            };
            if (!opts.slowUpdate) return Promise.resolve(run());
            const d = deferred<any>();
            pendingUpdates.push(() => d.resolve(run()));
            return d.promise;
          },
        };
        return chain;
      },
      select: () => ({ eq: () => ({ maybeSingle: async () => { if (opts.failRead) throw new Error('offline'); return { data: { ...server.db }, error: null }; } }) }),
    }),
    storage: { from: () => ({
      upload: async (p: string) => { server.files.add(p); return { error: null }; },
      remove: async (ps: string[]) => { removed.push(ps); for (const p of ps) server.files.delete(p); return { data: [], error: null }; },
    }) },
  };
  const refresh = async () => { if (opts.failRefresh) throw new Error('read failed'); proState.pro.org = { ...proState.pro.org, brandLogoPath: server.db.brand_logo_path ?? undefined }; };
  const el = (type: any, props: any) => ({ type, props });
  const { BrandingCard } = loadModule('src/components/pro/BrandingCard.tsx', {
    '@expo/vector-icons': { Ionicons: 'Ionicons' },
    'expo-image-picker': { UIImagePickerPreferredAssetRepresentationMode: { Compatible: 'compatible' }, launchImageLibraryAsync: async () => ({ canceled: false, assets: [{ uri: nextPick, mimeType: 'image/png' }] }) },
    react, 'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'Fragment' },
    'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) },
    '@/components/ChoicePressable': { ChoicePressable: 'Pressable' }, 'react-native': { ActivityIndicator: 'AI', Image: 'Image', Platform: { OS: 'ios' }, Pressable: 'Pressable', Text: 'Text', View: 'View' },
    '@/lib/webImagePick': { pickWebImages: async () => { throw new Error('web only'); } },
    '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }),
    '@/lib/brand': brand, '@/lib/errors': { friendlyError: (_m: unknown, k: string) => k },
    '@/lib/limits': { clip: (s: string) => s, LIMITS: { brandName: 40 }, limitTyped: (_a: string, b: string) => b },
    '@/lib/supabase': { supabase }, '@/store/FamilyStore': { useFamily: () => ({ mode: 'pro' }) },
    '@/store/ProStore': { usePro: () => ({ pro: proState.pro, update: () => {}, refresh }) },
    '@/theme': { colors: {}, radius: {}, space: () => 0 },
  }, { fetch: async () => ({ arrayBuffer: async () => new ArrayBuffer(10) }), Date: { now: () => ++stamp } });
  const render = () => { at = 0; return BrandingCard(); };
  const find = (node: any, title: string): any => {
    if (!node || typeof node !== 'object') return null;
    if (Array.isArray(node)) { for (const n of node) { const r = find(n, title); if (r) return r; } return null; }
    if (node.props?.title === title) return node.props;
    return find(node.props?.children, title);
  };
  render();
  return {
    proState, pendingUpdates, removed, render, find,
    save: () => find(render(), 'brand.save').onPress(),
    pick: async (uri: string) => { nextPick = uri; const p = find(render(), 'brand.changeLogo') ?? find(render(), 'brand.addLogo'); await p.onPress(); },
    shownPath: () => { render(); return slots[1] as string | undefined; },
    message: () => { render(); return slots[5] as { ok: boolean; text: string } | null; },
    setColor: (c: string) => { render(); slots[2] = c; slots[3] = c; },
  };
}

/** The row points at a file that exists (or at none), and every logo is either in use or one the owner let go. */
const consistent = (server: Server) => {
  const p = server.db.brand_logo_path;
  assert.ok(p === null || server.files.has(p), `the row's logo ${p} exists`);
};

test('two devices: a save from a card that has not seen the newer logo writes nothing and deletes nothing', async () => {
  const server = makeServer();
  const x = mountCard(server);
  const y = mountCard(server); // mounted with logo O
  await x.pick('A');
  await x.save();
  const A = server.db.brand_logo_path!;
  assert.notEqual(A, O);
  assert.ok(server.files.has(A) && !server.files.has(O), 'X replaced O with A and deleted O');
  // Y's ProStore read brings the new row in; Y's card still holds O. Y changes only the colour and saves.
  y.proState.pro.org = { ...y.proState.pro.org, brandLogoPath: A };
  y.setColor('#8E3B5E');
  await y.save();
  await tick();
  assert.equal(server.db.brand_logo_path, A, 'the row keeps the logo X saved');
  assert.equal(server.db.brand_primary, '#1F6F78', "Y's colour was not written over X's save");
  assert.ok(server.files.has(A), "X's logo, in use, is not deleted");
  assert.deepEqual(y.removed, [], 'a missed save deletes nothing');
  consistent(server);
  assert.deepEqual(y.message(), { ok: false, text: 'brand.changedElsewhere' }, 'not "saved"');
  assert.equal(y.shownPath(), A, 'Y starts again from what is saved now');
  // Saving again from the re-seeded card goes through and still keeps A.
  y.setColor('#8E3B5E');
  await y.save();
  await tick();
  assert.equal(server.db.brand_primary, '#8E3B5E');
  assert.equal(server.db.brand_logo_path, A);
  assert.deepEqual(y.message(), { ok: true, text: 'brand.savedLive' });
  consistent(server);
});

test('one device: a logo picked while a slow save is on its way is not deleted by it, and saving it keeps it', async () => {
  const server = makeServer();
  const c = mountCard(server, { slowUpdate: true });
  await c.pick('A');
  const A = c.shownPath()!;
  const saving = c.save(); // Save tapped; the update waits
  await tick();
  assert.equal(c.find(c.render(), 'brand.changeLogo').disabled, true, 'Change logo is disabled during a save');
  assert.equal(c.find(c.render(), 'brand.removeLogo').disabled, true, 'Remove is disabled during a save');
  await c.pick('B'); // pressed anyway (the handler is still reachable): must not be this save's to delete
  const B = c.shownPath()!;
  c.pendingUpdates.shift()!();
  await saving;
  await tick();
  assert.equal(server.db.brand_logo_path, A);
  assert.ok(server.files.has(A) && server.files.has(B), 'the first save kept A (in use) and B (picked after the tap)');
  assert.ok(!server.files.has(O), 'the replaced logo is deleted');
  const s2 = c.save();
  await tick();
  c.pendingUpdates.shift()!();
  await s2;
  await tick();
  assert.equal(server.db.brand_logo_path, B);
  assert.ok(server.files.has(B), 'the saved logo in use exists');
  assert.ok(!server.files.has(A), 'the logo it replaced is deleted');
  consistent(server);
});

test('remove then save deletes the old logo; a failed save deletes nothing and keeps its picks for later', async () => {
  const server = makeServer();
  const bad = mountCard(server, { failUpdate: true });
  await bad.pick('A');
  const A = bad.shownPath()!;
  await bad.save();
  await tick();
  assert.deepEqual(bad.removed, []);
  assert.equal(server.db.brand_logo_path, O);
  assert.ok(server.files.has(O) && server.files.has(A));
  assert.deepEqual(bad.message(), { ok: false, text: 'pro:brand.failed' });

  const c = mountCard(server);
  c.render();
  c.find(c.render(), 'brand.removeLogo').onPress();
  await c.save();
  await tick();
  assert.equal(server.db.brand_logo_path, null);
  assert.ok(!server.files.has(O), 'the removed logo is deleted');
  consistent(server);
});

test('a failed ProStore read after a saved row still says saved; a missed save re-seeds or keeps the card when reads fail', async () => {
  // Saved, then the practice read fails: the row came back, so "saved", and the replaced logo is still cleaned up.
  const server = makeServer();
  const c = mountCard(server, { failRefresh: true });
  await c.pick('A');
  const A = c.shownPath()!;
  await c.save();
  await tick();
  assert.equal(server.db.brand_logo_path, A);
  assert.deepEqual(c.message(), { ok: true, text: 'brand.savedLive' });
  assert.ok(!server.files.has(O));
  consistent(server);

  // A missed save whose ProStore refresh fails still re-seeds from its own read of the row.
  const stale = makeServer();
  const y = mountCard(stale, { failRefresh: true });
  stale.db.brand_logo_path = `${ORG}/logo-W.png`;
  stale.files.add(stale.db.brand_logo_path);
  y.setColor('#8E3B5E');
  await y.save();
  await tick();
  assert.deepEqual(y.message(), { ok: false, text: 'brand.changedElsewhere' });
  assert.equal(y.shownPath(), `${ORG}/logo-W.png`);
  assert.deepEqual(y.removed, []);
  consistent(stale);

  // Both reads fail: nothing written or deleted, the card stays as it was, and its next save misses again.
  const off = makeServer();
  const z = mountCard(off, { failRefresh: true, failRead: true });
  off.db.brand_logo_path = `${ORG}/logo-W.png`;
  off.files.add(off.db.brand_logo_path);
  await z.save();
  await tick();
  assert.deepEqual(z.message(), { ok: false, text: 'brand.changedElsewhere' });
  assert.equal(z.shownPath(), O);
  assert.equal(off.db.brand_logo_path, `${ORG}/logo-W.png`);
  assert.deepEqual(z.removed, []);
  await z.save();
  await tick();
  assert.equal(off.db.brand_logo_path, `${ORG}/logo-W.png`);
  assert.deepEqual(z.removed, []);
  consistent(off);
});

test('a save that landed but whose answer was lost: the retry goes on from it, and the logo it replaced is deleted', async () => {
  const server = makeServer();
  const x = mountCard(server, { loseAnswer: { once: true } });
  await x.pick('A');
  const A = x.shownPath()!;
  await x.save(); // lands (row -> A), but the answer times out
  assert.equal(server.db.brand_logo_path, A);
  assert.deepEqual(x.message(), { ok: false, text: 'pro:brand.failed' });
  assert.deepEqual(x.removed, [], 'nothing is deleted on an unconfirmed save');
  consistent(server);
  await x.save(); // retry: the compare-and-set on O misses, the row holds this card's own pick A
  await tick();
  assert.deepEqual(x.message(), { ok: true, text: 'brand.savedLive' }, "this device's own save, not a change made elsewhere");
  assert.equal(server.db.brand_logo_path, A);
  assert.ok(server.files.has(A), 'the logo in use is kept');
  assert.ok(!server.files.has(O), 'the replaced logo does not stay public');
  x.setColor('#8E3B5E');
  await x.save();
  await tick();
  assert.equal(server.db.brand_primary, '#8E3B5E');
  assert.equal(server.db.brand_logo_path, A);
  assert.ok(server.files.has(A));
  consistent(server);
});

test('a lost answer followed by another device: still "changed elsewhere", nothing in use deleted, the old logo goes later', async () => {
  const server = makeServer();
  const x = mountCard(server, { loseAnswer: { once: true } });
  await x.pick('A');
  const A = x.shownPath()!;
  await x.save(); // lands as A, answer lost
  const z = mountCard(server); // another device, mounted with A
  await z.pick('C');
  const C = z.shownPath()!;
  await z.save();
  await tick();
  assert.equal(server.db.brand_logo_path, C);
  assert.ok(!server.files.has(A), 'Z deleted the A it replaced');
  await x.save(); // misses on O; the row holds C, not one of X's picks
  await tick();
  assert.deepEqual(x.message(), { ok: false, text: 'brand.changedElsewhere' });
  assert.equal(x.shownPath(), C);
  assert.equal(server.db.brand_logo_path, C);
  assert.ok(server.files.has(C), "Z's logo, in use, is kept");
  consistent(server);
  x.setColor('#8E3B5E');
  await x.save(); // confirmed on C: O, which X's lost save replaced, goes now; C stays
  await tick();
  assert.deepEqual(x.message(), { ok: true, text: 'brand.savedLive' });
  assert.equal(server.db.brand_logo_path, C);
  assert.ok(server.files.has(C));
  assert.ok(!server.files.has(O));
  consistent(server);
});

test('a lost answer on a remove: the removed logo is deleted on the next confirmed save', async () => {
  const server = makeServer();
  const x = mountCard(server, { loseAnswer: { once: true } });
  x.find(x.render(), 'brand.removeLogo').onPress();
  await x.save(); // lands (row -> none), answer lost
  assert.equal(server.db.brand_logo_path, null);
  assert.ok(server.files.has(O));
  await x.save(); // misses on O; a removed logo can't be told from a change elsewhere
  await tick();
  assert.deepEqual(x.message(), { ok: false, text: 'brand.changedElsewhere' });
  assert.ok(server.files.has(O), 'nothing is deleted on a miss');
  await x.save(); // confirmed on none
  await tick();
  assert.deepEqual(x.message(), { ok: true, text: 'brand.savedLive' });
  assert.equal(server.db.brand_logo_path, null);
  assert.ok(!server.files.has(O), 'the removed logo does not stay public');
});
