import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createClient } from '@supabase/supabase-js';
import * as careMap from '../src/store/careMap';
import { loadModule } from './helpers/module';

// Whole-app audit round 11: the Pro Hub under a steady stream of live changes. The real ProStore, loadPractice,
// loadFamily, withRestTimeout queue and supabase-js run against a fetch double that answers each request after LAT.
// Time is scaled 1:100. A caseload read takes longer than the gap between changes, so a store that starts a new read
// for every change (dropping the one running) never shows anything new, and keeps every dropped read's requests going.

const SCALE = 100;
const TIMEOUT = 20_000 / SCALE;
const LAT = 200 / SCALE;
const FAMILIES = 30;
const EVERY = 40; // seconds between live changes
const RUN = 400; // seconds of changes

const supa = loadModule('src/lib/supabase.ts', { '@react-native-async-storage/async-storage': {}, '@supabase/supabase-js': { createClient: () => null } }, { process: { env: {} } });
const syncModule = loadModule('src/store/sync.ts', { '@/lib/dates': { dayKey: () => '2026-10-31' }, '@/store/careMap': careMap });
const realProSync = loadModule('src/store/proSync.ts', { '@/store/careMap': careMap, '@/store/sync': syncModule });
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

test('round 11 M: with live changes coming faster than a caseload reads, reads still finish and show, one at a time, and stop at sign-out', async () => {
  let version = 0;
  let sent = 0;
  const fetchDouble = (input: any, init: any) => new Promise<Response>((resolve, reject) => {
    sent++;
    const url = String(input);
    setTimeout(() => {
      if (init?.signal?.aborted) return reject(Object.assign(new Error('aborted'), { name: 'AbortError' }));
      const path = new URL(url).pathname;
      let body: any = [];
      if (path.endsWith('/org_staff') && url.includes('user_id')) body = [{ id: 's1', org_id: 'o1', status: 'active', organizations: { name: 'P' } }];
      else if (path.endsWith('/organizations')) body = { id: 'o1', name: 'P', kind: 'interventionist' };
      else if (path.endsWith('/family_links')) body = Array.from({ length: FAMILIES }, (_, i) => ({ id: `l${i}`, family_id: `f${i}`, org_id: 'o1', status: 'active', scopes: {}, kind: 'ongoing', created_at: '2026-10-01T00:00:00Z' }));
      else if (path.endsWith('/rpc/pro_family')) body = { id: 'f', name: `F v${version}`, invite_code: 'x' };
      else if (path.endsWith('/rpc/family_plan_status')) body = {};
      resolve(new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } }));
    }, LAT);
  });
  const sb: any = createClient('https://x.supabase.co', 'k', { global: { fetch: supa.withRestTimeout(fetchDouble as any, TIMEOUT) }, auth: { persistSession: false, autoRefreshToken: false } });
  sb.channel = () => ({});
  sb.removeChannel = () => {};

  let onChange: () => void = () => {};
  let running = 0, peakRunning = 0, started = 0;
  const proSync = {
    ...realProSync,
    loadPractice: async (...a: any[]) => {
      started++; running++; peakRunning = Math.max(peakRunning, running);
      try { return await (realProSync.loadPractice as any)(...a); } finally { running--; }
    },
    subscribePractice: (_sb: any, _org: string, change: () => void) => { onChange = change; return {}; },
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
    '@/lib/notify': { notifyFamily() {} }, '@/lib/supabase': { supabase: sb },
    '@/store/FamilyStore': { useFamily: () => ({ mode: 'pro', session: { user: { id: 'u' } }, refresh: async () => {} }) },
    '@/store/proSync': proSync,
  }, {
    setInterval: (cb: any, ms: number) => setInterval(cb, ms / SCALE), clearInterval,
    setTimeout: (cb: any, ms: number) => setTimeout(cb, ms / SCALE), clearTimeout,
  });
  const Scoped = mod.ProProvider({ children: null }).type;
  const render = () => { cursor = 0; const v = Scoped({ children: null }).props.value; effects.splice(0).forEach((f) => f()); return v; };
  const unmount = () => slots.forEach((s) => s && typeof s === 'object' && typeof s.cleanup === 'function' && s.cleanup());

  render();
  let changes: ReturnType<typeof setInterval> | undefined;
  try {
  const t0 = Date.now();
  const now = () => (Date.now() - t0) * SCALE / 1000;
  while (!render().pro) {
    assert.ok(now() < 300, 'first read shown');
    await wait(5);
  }
  let lastShown = render().pro;
  let shown = 0;
  changes = setInterval(() => { version++; onChange(); }, EVERY * 1000 / SCALE);
  const end = now() + RUN;
  while (now() < end) {
    await wait(5);
    const p = render().pro;
    if (p !== lastShown) { lastShown = p; shown++; }
  }
  clearInterval(changes);
  console.log(`${shown} shown over ${RUN} s, ${version} changes, ${started} reads started, peak at once ${peakRunning}`);
  assert.ok(shown >= 2, `fresh reads are shown while changes keep coming (${shown} shown over ${RUN} s, ${version} changes)`);
  // Once the changes stop, the read queued for the last one shows it.
  const shownVersion = () => Number(/v(\d+)/.exec(render().pro.cases[0]?.family?.familyName ?? '')?.[1] ?? -1);
  const settleBy = now() + 300;
  while (shownVersion() !== version && now() < settleBy) await wait(5);
  assert.equal(shownVersion(), version, 'the last change is shown once changes stop');
  assert.equal(peakRunning, 1, 'one caseload read at a time');

  // Sign out in the middle of a read: it starts no more families, so the requests stop within the families already
  // being read (FAMILIES_AT_ONCE of them, about 36 requests each), not after the whole caseload (over 1,000).
  version++; onChange();
  while (running === 0) await wait(1);
  await wait(30); // well into the read
  unmount();
  const atSignOut = sent;
  await wait(800);
  const after = sent - atSignOut;
  console.log(`requests sent after sign-out: ${after}`);
  assert.ok(after <= 150, `requests sent after sign-out: ${after}`);
  assert.equal(running, 0, 'the read ended');
  assert.ok(started >= shown);
  } finally {
    // A failed assertion must not leave the poll and the change stream running.
    if (changes) clearInterval(changes);
    unmount();
  }
});
