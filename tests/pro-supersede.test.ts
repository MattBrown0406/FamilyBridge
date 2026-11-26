import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as serverClock from '../src/lib/serverClock';
import { createClient } from '@supabase/supabase-js';
import * as careMap from '../src/store/careMap';
import { loadModule } from './helpers/module';
import { virtualClock } from './helpers/virtualClock';

// Whole-app audit round 11: the Pro Hub under a steady stream of live changes. The real ProStore, loadPractice,
// loadFamily, withRestTimeout queue and supabase-js run against a fetch double that answers each request after LAT.
// Time is scaled 1:100. A caseload read takes longer than the gap between changes, so a store that starts a new read
// for every change (dropping the one running) never shows anything new, and keeps every dropped read's requests going.
// Round 12: the same for the Chat tab's 20-second re-read, which used the explicit refresh() and so did the same. Its
// timer now reads only its own family.
// Every timer here (the fetch double's answers, the client's request deadlines, the store's debounce and poll, the
// test's own waits and change stream) runs on one virtual clock (tests/helpers/virtualClock.ts): the same sequence on
// a loaded machine as on an idle one. Times below are that clock's milliseconds, 1:100 of the app's.

const SCALE = 100;
const TIMEOUT = 20_000 / SCALE;
const LAT = 200 / SCALE;
const EVERY = 40; // seconds between live changes
const RUN = 400; // seconds of changes

const syncModule = loadModule('src/store/sync.ts', { '@/lib/dates': { dayKey: () => '2026-10-31' }, '@/store/careMap': careMap });
const realProSync = loadModule('src/store/proSync.ts', { '@/store/careMap': careMap, '@/store/sync': syncModule });

/** The real Pro Hub over a caseload of `FAMILIES`; counters on the returned object. */
function practiceHarness(FAMILIES: number) {
  const clock = virtualClock();
  const h = { version: 0, sent: 0, running: 0, peakRunning: 0, started: 0, onChange: () => {}, render: null as any, unmount: null as any, clock };
  // The real request queue and deadlines, on the virtual clock.
  const supa = loadModule('src/lib/supabase.ts', { '@react-native-async-storage/async-storage': {}, '@supabase/supabase-js': { createClient: () => null } }, {
    process: { env: {} }, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout,
  });
  const fetchDouble = (input: any, init: any) => new Promise<Response>((resolve, reject) => {
    h.sent++;
    const url = String(input);
    clock.setTimeout(() => {
      if (init?.signal?.aborted) return reject(Object.assign(new Error('aborted'), { name: 'AbortError' }));
      const path = new URL(url).pathname;
      let body: any = [];
      if (path.endsWith('/org_staff') && url.includes('user_id')) body = [{ id: 's1', org_id: 'o1', status: 'active', organizations: { name: 'P' } }];
      else if (path.endsWith('/organizations')) body = { id: 'o1', name: 'P', kind: 'interventionist' };
      else if (path.endsWith('/family_links')) body = Array.from({ length: FAMILIES }, (_, i) => ({ id: `l${i}`, family_id: `f${i}`, org_id: 'o1', status: 'active', scopes: {}, kind: 'ongoing', created_at: '2026-10-01T00:00:00Z' }));
      else if (path.endsWith('/rpc/pro_family')) body = { id: 'f', name: `F v${h.version}`, invite_code: 'x' };
      else if (path.endsWith('/rpc/family_plan_status')) body = {};
      resolve(new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } }));
    }, LAT);
  });
  const sb: any = createClient('https://x.supabase.co', 'k', { global: { fetch: supa.withRestTimeout(fetchDouble as any, TIMEOUT) }, auth: { persistSession: false, autoRefreshToken: false } });
  sb.channel = () => ({});
  sb.removeChannel = () => {};

  const proSync = {
    ...realProSync,
    loadPractice: async (...a: any[]) => {
      h.started++; h.running++; h.peakRunning = Math.max(h.peakRunning, h.running);
      try { return await (realProSync.loadPractice as any)(...a); } finally { h.running--; }
    },
    subscribePractice: (_sb: any, _org: string, change: () => void) => { h.onChange = change; return {}; },
  };

  // Minimal hooks: one component, rendered by hand.
  const slots: any[] = [];
  let cursor = 0;
  const effects: (() => void)[] = [];
  const sameDeps = (a: any[], b: any[]) => a && b && a.length === b.length && a.every((v, i) => Object.is(v, b[i]));
  const memo = (fn: any, deps: any[]) => { const i = cursor++; if (!slots[i] || !sameDeps(slots[i].deps, deps)) slots[i] = { deps, value: fn() }; return slots[i].value; };
  const react = {
    createContext: () => ({}), useContext: () => null,
    useState: (init: any) => { const i = cursor++; if (!(i in slots)) slots[i] = typeof init === 'function' ? init() : init; return [slots[i], (n: any) => { slots[i] = typeof n === 'function' ? n(slots[i]) : n; }]; },
    useRef: (init: any) => { const i = cursor++; return slots[i] ?? (slots[i] = { current: init }); },
    useCallback: (fn: any, deps: any[]) => memo(() => fn, deps), useMemo: memo,
    useEffect: (fn: any, deps: any[]) => { const i = cursor++; if (!slots[i] || !sameDeps(slots[i].deps, deps)) effects.push(() => { slots[i]?.cleanup?.(); slots[i] = { deps, cleanup: fn() }; }); },
  };
  const mod = loadModule('src/store/ProStore.tsx', {
    '@react-native-async-storage/async-storage': { getItem: async () => null, setItem: async () => {} },
    '@supabase/supabase-js': {}, react, 'react/jsx-runtime': { jsx: (type: any, p: any) => ({ type, props: p }) },
    'react-native': { AppState: { addEventListener: () => ({ remove() {} }) } },
    '@/data/proSeed': { seedPractice: () => null }, '@/lib/errors': { friendlyError: (s: any, f?: string) => s ?? f }, '@/lib/id': { uid: () => 'x' },
    '@/lib/serverClock': serverClock, '@/lib/notify': { notifyFamily() {} }, '@/lib/supabase': { supabase: sb },
    '@/store/FamilyStore': { useFamily: () => ({ mode: 'pro', session: { user: { id: 'u' } }, refresh: async () => {} }) },
    '@/store/proSync': proSync,
  }, {
    setInterval: (cb: any, ms: number) => clock.setInterval(cb, ms / SCALE), clearInterval: clock.clearInterval,
    setTimeout: (cb: any, ms: number) => clock.setTimeout(cb, ms / SCALE), clearTimeout: clock.clearTimeout,
  });
  const Scoped = mod.ProProvider({ children: null }).type;
  const render = () => { cursor = 0; const v = Scoped({ children: null }).props.value; effects.splice(0).forEach((f) => f()); return v; };
  const unmount = () => slots.forEach((s) => s && typeof s === 'object' && typeof s.cleanup === 'function' && s.cleanup());
  h.render = render;
  h.unmount = unmount;
  return h;
}

test('round 11 M: with live changes coming faster than a caseload reads, reads still finish and show, one at a time, and stop at sign-out', async () => {
  const h = practiceHarness(30);
  h.render();
  let changes: number | undefined;
  try {
  const wait = h.clock.sleep;
  const t0 = h.clock.now();
  const now = () => (h.clock.now() - t0) * SCALE / 1000;
  while (!h.render().pro) {
    assert.ok(now() < 300, 'first read shown');
    await wait(5);
  }
  let lastShown = h.render().pro;
  let shown = 0;
  changes = h.clock.setInterval(() => { h.version++; h.onChange(); }, EVERY * 1000 / SCALE);
  const end = now() + RUN;
  while (now() < end) {
    await wait(5);
    const p = h.render().pro;
    if (p !== lastShown) { lastShown = p; shown++; }
  }
  h.clock.clearInterval(changes);
  console.log(`${shown} shown over ${RUN} s, ${h.version} changes, ${h.started} reads started, peak at once ${h.peakRunning}`);
  assert.ok(shown >= 2, `fresh reads are shown while changes keep coming (${shown} shown over ${RUN} s, ${h.version} changes)`);
  // Once the changes stop, the read queued for the last one shows it.
  const shownVersion = () => Number(/v(\d+)/.exec(h.render().pro.cases[0]?.family?.familyName ?? '')?.[1] ?? -1);
  const settleBy = now() + 300;
  while (shownVersion() !== h.version && now() < settleBy) await wait(5);
  assert.equal(shownVersion(), h.version, 'the last change is shown once changes stop');
  assert.equal(h.peakRunning, 1, 'one caseload read at a time');

  assert.ok(h.started >= shown);

  // Sign out in the middle of a read of the whole caseload: it starts no more families, so the requests stop within
  // the families already being read (FAMILIES_AT_ONCE of them, about 36 requests each), not after the whole caseload
  // (over 1,000). On the virtual clock a live change's read (only the families it names) is over within a few
  // milliseconds, so the read signed out of is a full one: a second sign-in's first read.
  const s = practiceHarness(30);
  try {
    s.render();
    while (s.running === 0) await s.clock.sleep(1);
    await s.clock.sleep(30); // well into the read
    assert.equal(s.running, 1, 'signed out in the middle of a read');
    s.unmount();
    const atSignOut = s.sent;
    await s.clock.sleep(800);
    const after = s.sent - atSignOut;
    console.log(`requests sent before sign-out: ${atSignOut}, after: ${after}`);
    assert.ok(after <= 150, `requests sent after sign-out: ${after}`);
    assert.equal(s.running, 0, 'the read ended');
  } finally {
    s.unmount();
  }
  } finally {
    // A failed assertion must not leave the poll and the change stream running.
    if (changes) h.clock.clearInterval(changes);
    h.unmount();
  }
});

test('round 12 M: with the Chat tab open (a re-read every 20 s) on a caseload that reads slower than that, reads finish and show, one at a time', async () => {
  const h = practiceHarness(15);
  h.render();
  let chat: number | undefined;
  try {
    const wait = h.clock.sleep;
    const t0 = h.clock.now();
    const now = () => (h.clock.now() - t0) * SCALE / 1000;
    while (!h.render().pro) {
      assert.ok(now() < 300, 'first read shown');
      await wait(5);
    }
    const startedBefore = h.started;
    let lastShown = h.render().pro;
    let shown = 0;
    // What ProChat's timer does while the tab is open; no live changes at all.
    chat = h.clock.setInterval(() => { h.version++; h.render().poll('f0'); }, 20 * 1000 / SCALE);
    const end = now() + RUN;
    while (now() < end) {
      await wait(5);
      const p = h.render().pro;
      if (p !== lastShown) { lastShown = p; shown++; }
    }
    h.clock.clearInterval(chat);
    console.log(`chat: ${shown} shown over ${RUN} s, ${h.version} re-reads asked, ${h.started - startedBefore} reads started, peak at once ${h.peakRunning}`);
    assert.ok(shown >= 2, `fresh reads are shown while the Chat tab is open (${shown} shown over ${RUN} s)`);
    assert.equal(h.peakRunning, 1, 'one caseload read at a time');
    assert.ok(h.started - startedBefore < h.version, 'the timer reads its family, not the practice each time');
  } finally {
    if (chat) h.clock.clearInterval(chat);
    h.unmount();
  }
});

test('round 13 L: poll keeps its identity across a local edit, so the Chat tab\'s 20 s timer is not restarted by every post', async () => {
  const h = practiceHarness(3);
  const wait = h.clock.sleep;
  h.render();
  try {
    for (let i = 0; i < 400 && !h.render().pro; i++) await wait(5);
    assert.ok(h.render().pro);
    const before = h.render().poll;
    // The professional posts in the family chat (ProChat's send goes through update).
    h.render().update((s: any) => ({ ...s, cases: s.cases.map((c: any, i: number) => (i === 0 ? { ...c, family: { ...c.family, chat: [...(c.family.chat ?? []), { id: 'm1', memberId: 'system', senderStaffId: 's1', text: 'hi', at: new Date().toISOString(), kind: 'message' }] } } : c)) }));
    assert.notEqual(h.render().pro, undefined);
    assert.equal(h.render().poll, before);
  } finally {
    h.unmount();
  }
});
