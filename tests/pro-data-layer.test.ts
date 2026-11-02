import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as serverClock from '../src/lib/serverClock';
import * as careMap from '../src/store/careMap';
import { deferred, loadModule, tick } from './helpers/module';

// Whole-app audit round 2, Professional Hub data layer: the real ProStore and proSync.loadPractice against doubles.

const settle = async () => { for (let i = 0; i < 8; i++) await tick(); };

/** The real ProStore with hook doubles; pushProDiff saves new notes into `server`. */
/** store: the device's storage (shared by two harnesses for two web tabs on one account). */
function proHarness(store = new Map<string, string>()) {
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
  const server: any = { version: 1, org: { id: 'o' }, meId: 's', staff: [{ id: 's', name: 'Pro' }], cases: [], tasks: [], messages: [], sessions: [], notes: [], access: [], assistant: [], handoffs: [], history: {} };
  const io: any = { load: async () => structuredClone(server), loads: 0, failNext: 0, hold: null as null | Promise<void> };
  let interval: any;
  const timers: (() => Promise<void>)[] = [];
  const mod = loadModule('src/store/ProStore.tsx', {
    '@react-native-async-storage/async-storage': { getItem: async (k: string) => store.get(k) ?? null, setItem: async (k: string, v: string) => { store.set(k, v); } },
    '@supabase/supabase-js': {}, react, 'react/jsx-runtime': { jsx: (type: any, p: any) => ({ type, props: p }) },
    'react-native': { AppState: { addEventListener: () => ({ remove() {} }) } },
    '@/data/proSeed': { seedPractice: () => server }, '@/lib/errors': { friendlyError: (s: any, f?: string) => s ?? f }, '@/lib/id': { uid: () => 'x' },
    '@/lib/serverClock': serverClock, '@/lib/notify': { notifyFamily() {} }, '@/lib/supabase': { supabase: { auth: { getSession: async () => ({ data: { session: { user: { id: 'u' } } }, error: null }) }, removeChannel: (c: any) => { (io.removed ??= []).push(c.org); }, rpc: async (fn: string, args: any) => { (io.rpcs ??= []).push([fn, args]); return { error: null }; } } },
    '@/store/FamilyStore': { useFamily: () => ({ mode: 'pro', session: { user: { id: 'u' } }, refresh: async () => {} }) },
    '@/store/proSync': {
      findMyStaff: async () => ({ orgId: io.org ?? 'o', staffId: 's', status: 'active' }),
      loadPractice: (...args: any[]) => { io.loads++; return io.load(...args); },
      subscribePractice: (_sb: any, org: string) => { (io.subscribed ??= []).push(org); return { org }; },
      pushProDiff: async (_sb: any, prev: any, next: any) => {
        if (io.hold) await io.hold;
        // plan: one entry per save, true = rejected; otherwise failNext rejects the next N saves.
        if (io.plan?.length ? io.plan.shift() : (io.failNext > 0 && io.failNext--)) return { errors: ['Network request failed'], events: [] };
        server.notes = structuredClone(next.notes.filter((n: any) => !prev.notes.some((p: any) => p.id === n.id)).concat(server.notes));
        return { errors: [], events: [] };
      },
    },
  }, {
    setInterval: (cb: any) => { interval = cb; return 1; }, clearInterval: () => {},
    setTimeout: (cb: any) => { timers.push(cb); return timers.length; }, clearTimeout: () => {},
  });
  const Scoped = mod.ProProvider({ children: null }).type;
  const render = () => { cursor = 0; const v = Scoped({ children: null }).props.value; effects.splice(0).forEach((f) => f()); return v; };
  return { render, server, io, store, poll: () => interval?.(), takeTimer: () => timers.splice(0).at(-1) };
}
const addNote = (id: string, text: string) => (s: any) => ({ ...s, notes: [{ id, familyId: 'f', text }, ...s.notes] });

test('round 2 M2: the minute poll that read before a note was saved does not hide the saved note', async () => {
  const h = proHarness();
  h.render();
  await settle();
  assert.ok(h.render().pro, 'practice loaded');
  // The minute poll starts a slow read (many families): its snapshot is taken now.
  const slow = deferred<void>();
  h.io.load = async () => { const snap = structuredClone(h.server); await slow.promise; return snap; };
  const polling = h.poll();
  await settle();
  h.render().update(addNote('n1', 'Session recap'));
  await settle();
  assert.equal(h.server.notes.length, 1, 'note saved on the server');
  slow.resolve();
  await polling;
  await settle();
  assert.equal(h.render().pro.notes.length, 1, 'the saved note still shows');
  // Round 73: the read is shown with the saved note put on top (it was dropped and read again before); a later read
  // shows the server copy, note included, either way.
  h.io.load = async () => structuredClone(h.server);
  await (h.takeTimer() ?? h.poll)();
  await settle();
  assert.deepEqual(h.render().pro.notes.map((n: any) => n.id), ['n1']);
});

test('round 2 M2: the minute poll waits for a save in flight before it reads', async () => {
  const h = proHarness();
  h.render();
  await settle();
  const hold = deferred<void>();
  h.io.hold = hold.promise;
  h.render().update(addNote('n1', 'Drug test logged'));
  await settle();
  const before = h.io.loads;
  const polling = h.poll();
  await settle();
  assert.equal(h.io.loads, before, 'no read while the save is in flight');
  h.io.hold = null;
  hold.resolve();
  await polling;
  await settle();
  assert.deepEqual(h.render().pro.notes.map((n: any) => n.id), ['n1']);
});

test('round 2 M2: a failed save does not roll back over a newer edit still waiting to save', async () => {
  const h = proHarness();
  h.render();
  await settle();
  h.io.failNext = 1;
  h.render().update(addNote('n1', 'first (fails)'));
  h.render().update(addNote('n2', 'second (queued)'));
  await settle();
  assert.ok(h.render().pro.notes.some((n: any) => n.id === 'n2'), 'the queued note is not wiped by the rollback read');
  assert.equal(h.render().error, 'Network request failed', 'the later save does not hide the failure');
  // Once the queue is done, a read reconciles: the unsaved note goes, the saved one stays, and the warning clears.
  await h.takeTimer()!();
  await settle();
  assert.deepEqual(h.render().pro.notes.map((n: any) => n.id), ['n2']);
  assert.equal(h.render().error, null);
});

test('round 2 M2: a failed save that is the newest edit is rolled back to the server copy and stays visible as an error', async () => {
  const h = proHarness();
  h.render();
  await settle();
  h.io.failNext = 1;
  h.render().update(addNote('n1', 'never saved'));
  await settle();
  assert.equal(h.render().pro.notes.length, 0);
  assert.equal(h.render().error, 'Network request failed');
});

test('round 2 M2: an explicit refresh that overlaps a save waits for it and then shows the server copy', async () => {
  const h = proHarness();
  h.render();
  await settle();
  const slow = deferred<void>();
  h.io.load = async () => { const snap = structuredClone(h.server); await slow.promise; return snap; };
  const refreshing = h.render().refresh();
  await settle();
  h.io.load = async () => structuredClone(h.server);
  h.render().update(addNote('n1', 'Session recap'));
  await settle();
  slow.resolve();
  await refreshing;
  await settle();
  assert.deepEqual(h.render().pro.notes.map((n: any) => n.id), ['n1']);
});

// ---------- loadPractice: one family that can't be read ----------

function practiceClient(links: { family: string; status?: string; scopes?: any }[], notes: { family: string; id: string }[] = []) {
  return { from: (table: string) => {
    const query: any = new Proxy({}, { get: (_t, name) => {
      if (name === 'then') return (resolve: (x: any) => void) => resolve({
        data: table === 'organizations' ? { id: 'o', name: 'Practice', kind: 'therapist' }
          : table === 'family_links' ? links.map((l) => ({ id: `l-${l.family}`, family_id: l.family, org_id: 'o', status: l.status ?? 'active', scopes: l.scopes ?? {}, created_at: '2026-09-01T00:00:00Z' }))
          : table === 'pro_notes' ? notes.map((n) => ({ id: n.id, family_id: n.family, org_id: 'o', body: '', created_at: '2026-10-01T00:00:00Z' }))
          : [],
        error: null,
      });
      return () => query;
    } });
    return query;
  } };
}
const unreadable = new Set<string>();
/** Families the server refuses (pro_family gives nothing: the practice may not see them now). */
const refused = new Set<string>();
const realSync = loadModule('src/store/sync.ts', { '@/lib/dates': { dayKey: () => '2026-10-31' }, '@/store/careMap': careMap });
const { loadPractice } = loadModule('src/store/proSync.ts', {
  '@/store/careMap': careMap,
  '@/store/sync': {
    readAll: realSync.readAll,
    readAllIn: realSync.readAllIn,
    isFamilyUnavailable: realSync.isFamilyUnavailable,
    loadFamily: async (_sb: any, fid: string) => {
      if (refused.has(fid)) throw new realSync.FamilyUnavailableError();
      if (unreadable.has(fid)) throw new Error('Network request failed');
      return { familyName: `${fid} (fresh)` };
    },
  },
});
const membership = { orgId: 'o', staffId: 's', status: 'active' };

test('round 2 M1: a family whose read fails keeps the copy on screen (and its notes) while its link is live, and says so', async () => {
  const notes = [{ family: 'open', id: 'note-open' }, { family: 'other', id: 'note-other' }];
  const first = await loadPractice(practiceClient([{ family: 'open' }, { family: 'other' }], notes), membership, 'u', { assistant: [] });
  unreadable.add('open');
  const failed: string[][] = [];
  const next = await loadPractice(practiceClient([{ family: 'open' }, { family: 'other' }], notes), membership, 'u', { assistant: [] }, { prev: first, onUnreadable: (ids: string[]) => failed.push(ids) });
  unreadable.clear();
  assert.deepEqual(next.cases.map((c: any) => c.family.familyName), ['open (fresh)', 'other (fresh)'], 'the open file keeps its last copy');
  assert.deepEqual(next.notes.map((n: any) => n.id).sort(), ['note-open', 'note-other']);
  assert.deepEqual(failed, [['open']]);
});

test('round 2 M1: a failed family drops out when its link ended, when it shares less now, or with no earlier copy', async () => {
  const first = await loadPractice(practiceClient([{ family: 'ended' }, { family: 'narrowed', scopes: { money: true } }]), membership, 'u', { assistant: [] });
  unreadable.add('ended').add('narrowed').add('new');
  const next = await loadPractice(
    practiceClient([{ family: 'ended', status: 'revoked' }, { family: 'narrowed', scopes: { money: false } }, { family: 'new' }]),
    membership, 'u', { assistant: [] }, { prev: first },
  );
  unreadable.clear();
  assert.deepEqual(next.cases, []);
});

test('round 3 L3: a family the server refused drops out even with a copy on screen, and is not shown as a failed read', async () => {
  const notes = [{ family: 'sos', id: 'note-sos' }, { family: 'other', id: 'note-other' }];
  const first = await loadPractice(practiceClient([{ family: 'sos' }, { family: 'other' }], notes), membership, 'u', { assistant: [] });
  // The SOS link ended on the server while this device's clock still reads it as live.
  refused.add('sos');
  const failed: string[][] = [];
  const next = await loadPractice(practiceClient([{ family: 'sos' }, { family: 'other' }], notes), membership, 'u', { assistant: [] }, { prev: first, onUnreadable: (ids: string[]) => failed.push(ids) });
  refused.clear();
  assert.deepEqual(next.cases.map((c: any) => c.family.familyName), ['other (fresh)']);
  assert.deepEqual(next.notes.map((n: any) => n.id), ['note-other']);
  assert.deepEqual(failed, []);
});

test('round 3 L3: loadFamily marks a refused professional read (pro_family gives nothing) apart from other failures', async () => {
  const client = (fam: { data: any; error: any }) => {
    const query: any = new Proxy({}, { get: (_t, name) => (name === 'then' ? (resolve: (x: any) => void) => resolve({ data: [], error: null }) : () => query) });
    return { from: () => query, rpc: async (fn: string) => (fn === 'pro_family' ? fam : { data: null, error: null }) };
  };
  const refusedRead = await realSync.loadFamily(client({ data: null, error: null }), 'f', 'u', { coach: [], chatBlockedCount: 0 }, { care: false, asPro: true }).catch((e: unknown) => e);
  assert.equal(realSync.isFamilyUnavailable(refusedRead), true);
  const failedRead = await realSync.loadFamily(client({ data: null, error: new Error('Network request failed') }), 'f', 'u', { coach: [], chatBlockedCount: 0 }, { care: false, asPro: true }).catch((e: unknown) => e);
  assert.equal(realSync.isFamilyUnavailable(failedRead), false);
  assert.equal(realSync.isFamilyUnavailable(new Error('family not available')), false, 'a message alone is not the marker');
});

test('round 3 L3: the rollback read after a rejected edit keeps only the copy from before that edit', async () => {
  const h = proHarness();
  const reads: any[] = [];
  h.io.load = async (...args: any[]) => { reads.push(args[4]?.prev); return structuredClone(h.server); };
  h.render();
  await settle();
  h.io.failNext = 1;
  h.render().update(addNote('n1', 'rejected'));
  await settle();
  const rollback = reads.at(-1);
  assert.ok(rollback, 'the rollback read gets an earlier copy');
  assert.equal(rollback.notes.some((n: any) => n.id === 'n1'), false, 'not the state holding the rejected edit');
  assert.equal(h.render().pro.notes.length, 0);
});

// ---------- round 4: a failed save whose read back also fails; overlapping rejected edits ----------

test('round 4 M: a failed save whose read back also fails is undone, so the next edit does not leave it looking saved', async () => {
  const h = proHarness();
  h.render();
  await settle();
  const online = h.io.load;
  h.io.failNext = 1;
  h.io.load = async () => { throw new Error('Network request failed'); };
  h.render().update(addNote('n1', 'offline note'));
  await settle();
  assert.deepEqual(h.render().pro.notes, [], 'the unsaved note does not stay on screen');
  assert.equal(h.render().error, 'Network request failed');
  assert.ok(h.takeTimer(), 'a read is scheduled to reconcile later');
  // Back online, the professional edits again before any read: only what was saved shows.
  h.io.load = online;
  h.render().update(addNote('n2', 'second'));
  await settle();
  assert.deepEqual(h.server.notes.map((n: any) => n.id), ['n2']);
  assert.deepEqual(h.render().pro.notes.map((n: any) => n.id), ['n2']);
  assert.equal(h.render().error, 'Network request failed', 'the warning stays until a read succeeds');
});

test('round 4 M: two queued saves that both fail while offline both come off the screen', async () => {
  const h = proHarness();
  h.render();
  await settle();
  h.io.failNext = 2;
  h.io.load = async () => { throw new Error('Network request failed'); };
  h.render().update(addNote('n1', 'first'));
  h.render().update(addNote('n2', 'second'));
  await settle();
  assert.deepEqual(h.render().pro.notes, []);
  assert.equal(h.render().error, 'Network request failed');
});

test('round 4 L: with two queued edits both rejected, the rollback read keeps neither', async () => {
  const h = proHarness();
  const reads: any[] = [];
  h.io.load = async (...args: any[]) => { reads.push(args[4]?.prev); return structuredClone(h.server); };
  h.render();
  await settle();
  h.io.failNext = 2;
  h.render().update(addNote('n1', 'first (rejected)'));
  h.render().update(addNote('n2', 'second (rejected)'));
  await settle();
  const keep = reads.at(-1);
  assert.ok(keep, 'the rollback read gets an earlier copy');
  assert.deepEqual(keep.notes.map((n: any) => n.id), [], 'not a copy holding the first rejected edit');
  assert.deepEqual(h.render().pro.notes, []);
});

test('round 4 L: the read after an earlier rejected edit does not keep it, though a later save succeeded', async () => {
  const h = proHarness();
  const reads: any[] = [];
  h.io.load = async (...args: any[]) => { reads.push(args[4]?.prev); return structuredClone(h.server); };
  h.render();
  await settle();
  h.io.failNext = 1;
  h.render().update(addNote('n1', 'first (rejected)'));
  h.render().update(addNote('n2', 'second (saved)'));
  await settle();
  await h.takeTimer()!();
  await settle();
  const keep = reads.at(-1);
  assert.ok(keep);
  assert.equal(keep.notes.some((n: any) => n.id === 'n1'), false, 'the rejected note is not in the copy a family may keep');
  assert.deepEqual(h.render().pro.notes.map((n: any) => n.id), ['n2']);
  assert.equal(h.render().error, null);
});

test('round 4 L: saves on top of the last read move the confirmed copy on, so a later rollback keeps them', async () => {
  const h = proHarness();
  const reads: any[] = [];
  h.io.load = async (...args: any[]) => { reads.push(args[4]?.prev); return structuredClone(h.server); };
  h.render();
  await settle();
  h.render().update(addNote('n1', 'saved'));
  await settle();
  h.io.failNext = 1;
  h.render().update(addNote('n2', 'rejected'));
  await settle();
  assert.deepEqual(reads.at(-1).notes.map((n: any) => n.id), ['n1']);
  assert.deepEqual(h.render().pro.notes.map((n: any) => n.id), ['n1']);
});

// ---------- round 5: a save that landed on top of a rejected one ----------

// An AI Assistant question about family f, asked in practice o (round 77: a read keeps only a live family's thread).
const ask = (id: string) => (s: any) => ({ ...s, assistant: [...s.assistant, { id, from: 'me', text: 'question', familyId: 'f', orgId: 'o' }] });
const liveCase = { link: { id: 'l', familyId: 'f', scopes: {} }, family: {} };
const offline = async () => { throw new Error('Network request failed'); };

test('round 5 L: rejected, saved, then rejected newest with no read back: the saved edit stays on screen', async () => {
  const h = proHarness();
  h.render();
  await settle();
  h.io.plan = [true, false, true];
  h.render().update(addNote('n1', 'A rejected'));
  h.render().update(addNote('n2', 'B saved'));
  h.render().update(addNote('n3', 'C rejected'));
  const online = h.io.load;
  h.io.load = offline;
  await settle();
  assert.deepEqual(h.server.notes.map((n: any) => n.id), ['n2']);
  const shown = h.render().pro.notes.map((n: any) => n.id);
  assert.ok(shown.includes('n2'), 'the saved note is not taken off the screen');
  assert.equal(shown.includes('n3'), false, 'the newest rejected edit is undone');
  assert.equal(h.render().error, 'Network request failed');
  // Once a read succeeds, the screen is the server copy.
  h.io.load = online;
  await h.takeTimer()!();
  await settle();
  assert.deepEqual(h.render().pro.notes.map((n: any) => n.id), ['n2']);
});

test('round 5 L: an assistant question asked between rejected saves survives the undo and the next read', async () => {
  const h = proHarness();
  h.server.cases = [liveCase];
  h.render();
  await settle();
  h.io.plan = [true, false, true];
  h.render().update(addNote('n1', 'A rejected'));
  h.render().update(ask('q1'));
  h.render().update(addNote('n3', 'C rejected'));
  h.io.load = offline;
  await settle();
  assert.deepEqual(h.render().pro.assistant.map((m: any) => m.id), ['q1']);
  // Like the real loadPractice, the read takes the assistant chat from the local copy it is given.
  h.io.load = async (...args: any[]) => ({ ...structuredClone(h.server), assistant: args[3].assistant });
  await h.takeTimer()!();
  await settle();
  assert.deepEqual(h.render().pro.assistant.map((m: any) => m.id), ['q1']);
});

test('round 5 L: undoing a rejected edit with no read back keeps the assistant chat as on screen', async () => {
  const h = proHarness();
  h.render();
  await settle();
  h.io.failNext = 1;
  h.io.load = offline;
  h.render().update((s: any) => ask('q1')(addNote('n1', 'rejected')(s)));
  await settle();
  assert.deepEqual(h.render().pro.notes, []);
  assert.deepEqual(h.render().pro.assistant.map((m: any) => m.id), ['q1']);
});

test('round 5 L: after a save on top of a rejected one, a family read that fails keeps the saved edit but not the rejected one', async () => {
  const h = proHarness();
  const kase = (fid: string) => ({ link: { id: `l-${fid}`, familyId: fid, scopes: {} }, family: { familyName: fid, drugTests: [] as any[] } });
  h.server.cases = [kase('x'), kase('y')];
  const reads: any[] = [];
  h.io.load = async (...args: any[]) => { reads.push(args[4]?.prev); return structuredClone(h.server); };
  h.render();
  await settle();
  const logTest = (fid: string, id: string) => (s: any) => ({ ...s, cases: s.cases.map((c: any) => (c.link.familyId === fid ? { ...c, family: { ...c.family, drugTests: [{ id }] } } : c)) });
  h.io.plan = [true, false];
  h.render().update(logTest('x', 't-rejected'));
  h.render().update(logTest('y', 't-saved'));
  await settle();
  await h.takeTimer()!();
  await settle();
  const keep = reads.at(-1);
  const tests = (fid: string) => keep.cases.find((c: any) => c.link.familyId === fid)?.family.drugTests.map((t: any) => t.id);
  assert.deepEqual(tests('x'), [], 'the rejected drug test is not in the copy family x may keep');
  assert.deepEqual(tests('y'), ['t-saved'], 'the saved drug test is in the copy family y may keep');
});

test('round 6 L: a family with a rejected drug test and then a saved one keeps the saved one when its read fails', async () => {
  const h = proHarness();
  const kase = (fid: string) => ({ link: { id: `l-${fid}`, familyId: fid, scopes: {} }, family: { familyName: fid, drugTests: [] as any[] } });
  h.server.cases = [kase('x')];
  const reads: any[] = [];
  h.io.load = async (...args: any[]) => { reads.push(args[4]?.prev); return structuredClone(h.server); };
  h.render();
  await settle();
  const logTest = (id: string) => (s: any) => ({ ...s, cases: s.cases.map((c: any) => ({ ...c, family: { ...c.family, drugTests: [...c.family.drugTests, { id }] } })) });
  h.io.plan = [true, false];
  h.render().update(logTest('t1'));
  h.render().update(logTest('t2'));
  await settle();
  await h.takeTimer()!();
  await settle();
  const keep = reads.at(-1);
  assert.ok(keep.cases[0].family.drugTests.some((t: any) => t.id === 't2'), 'the saved drug test is in the copy the family may keep');
});

test('round 6 L: after an unrelated rejected edit, saves to a family move its confirmed copy on, so its rollback keeps them', async () => {
  const h = proHarness();
  const kase = (fid: string) => ({ link: { id: `l-${fid}`, familyId: fid, scopes: {} }, family: { familyName: fid, drugTests: [] as any[] } });
  h.server.cases = [kase('x')];
  const reads: any[] = [];
  h.io.load = async (...args: any[]) => { reads.push(args[4]?.prev); return structuredClone(h.server); };
  h.render();
  await settle();
  const logTest = (id: string) => (s: any) => ({ ...s, cases: s.cases.map((c: any) => ({ ...c, family: { ...c.family, drugTests: [...c.family.drugTests, { id }] } })) });
  h.io.plan = [true, false, false, true];
  h.render().update(addNote('n1', 'rejected'));
  h.render().update(logTest('t2'));
  h.render().update(logTest('t3'));
  h.render().update(logTest('t4'));
  await settle();
  const keep = reads.at(-1);
  assert.deepEqual(keep.cases[0].family.drugTests.map((t: any) => t.id), ['t2', 't3'], 'saved tests kept, the rejected one not');
});

test('round 7 L: a save elsewhere does not clear the warning that a family could not be read', async () => {
  const h = proHarness();
  h.render();
  await settle();
  // The next read can't read one family (it keeps an older copy).
  h.io.load = async (...args: any[]) => { args[4]?.onUnreadable?.(['x']); return structuredClone(h.server); };
  await h.poll();
  await settle();
  assert.equal(h.render().error, 'pro:loadFailed');
  h.render().update(addNote('n1', 'on another family'));
  await settle();
  assert.equal(h.server.notes.length, 1, 'the note saved');
  assert.equal(h.render().error, 'pro:loadFailed', 'the warning stays while that family shows an older copy');
  // A read where every family loads clears it.
  h.io.load = async () => structuredClone(h.server);
  await h.poll();
  await settle();
  assert.equal(h.render().error, null);
});

test('round 10 H: the minute poll does not start a read while the last one is still running', async () => {
  const h = proHarness();
  h.render();
  await settle();
  const slow = deferred<void>();
  h.io.load = async () => { await slow.promise; return structuredClone(h.server); };
  const before = h.io.loads;
  void h.poll();
  await settle();
  void h.poll();
  void h.poll();
  await settle();
  assert.equal(h.io.loads, before + 1, 'one read at a time');
  slow.resolve();
  await settle();
  h.io.load = async () => structuredClone(h.server);
  await h.poll();
  await settle();
  assert.equal(h.io.loads, before + 2, 'the next minute reads again');
});

// Round 23: the practice's live channel follows the practice on screen (the sibling of the family side's round 22).
test('round 23 L: removed from one practice and joined another meanwhile: the next read moves the live channel to it', async () => {
  const h = proHarness();
  h.io.load = async (_sb: any, m: any) => ({ ...structuredClone(h.server), org: { id: m.orgId } });
  h.render();
  await settle();
  assert.equal(h.render().pro.org.id, 'o');
  assert.deepEqual(h.io.subscribed, ['o']);
  // Removed from o, approved into o2 elsewhere: the next read (the minute poll here) finds o2.
  h.io.org = 'o2';
  h.poll();
  await settle();
  assert.equal(h.render().pro.org.id, 'o2');
  assert.deepEqual(h.io.subscribed, ['o', 'o2'], 'subscribed to the practice on screen');
  assert.deepEqual(h.io.removed, ['o'], "o's channel removed");
  // The same practice again: the channel stays.
  h.poll();
  await settle();
  assert.deepEqual(h.io.subscribed, ['o', 'o2']);
  assert.deepEqual(h.io.removed, ['o']);
});

// Round 27: two web tabs on one account share the stored assistant conversation. A read in the idle tab changes
// nothing in its conversation, so it stores nothing over the one the other tab just stored.
test('round 27 L: a read in an idle tab does not store its older assistant conversation over the other tab\'s', async () => {
  const a = proHarness();
  a.render();
  await settle();
  a.render();
  const b = proHarness(a.store);
  b.render();
  await settle();
  b.render().update(ask('from B'));
  await settle();
  b.render();
  const stored = () => JSON.parse(a.store.get('familybridge:proLocal:u')!).assistant.map((x: any) => x.id);
  assert.deepEqual(stored(), ['from B']);
  // Tab A's minute poll: a background read, same (older) conversation on screen.
  a.poll();
  await settle();
  a.render();
  assert.equal(a.io.loads, 2, 'tab A read again');
  assert.deepEqual(stored(), ['from B'], "tab B's conversation stays");
  // Something new in tab A is still stored.
  a.render().update(ask('from A'));
  await settle();
  a.render();
  assert.deepEqual(stored(), ['from A']);
});

// Round 27: approve_staff went through but the read back fails (offline): the approval is done, so no error and no
// unhandled rejection for the screen; the store reads again later. The same for decline (approve false).
test('round 27 L: approving or declining staff whose read back fails returns no error and reads again later', async () => {
  const h = proHarness();
  h.render();
  await settle();
  const online = h.io.load;
  h.io.load = offline;
  for (const approve of [true, false]) {
    const loads = h.io.loads;
    assert.equal(await h.render().approveStaff('s2', approve), null, 'no error: the server has the change');
    assert.equal(h.io.loads, loads + 1, 'it read back');
  }
  assert.deepEqual(h.io.rpcs.map((r: any) => r[1].p_approve), [true, false]);
  // The later read, once online.
  h.io.load = online;
  const later = h.takeTimer();
  assert.ok(later, 'a read is scheduled');
  await later!();
  await settle();
  assert.equal(h.io.loads, 4);
});

// Round 28: a newly opened tab's first read doesn't store back the conversation it read over a newer one.
test('round 28 L: a new tab\'s first practice read does not store back the assistant conversation it read', async () => {
  const b = proHarness();
  b.server.cases = [liveCase];
  b.render();
  await settle();
  b.render().update(ask('b1'));
  await settle();
  b.render();
  const stored = () => JSON.parse(b.store.get('familybridge:proLocal:u')!).assistant.map((x: any) => x.id);
  assert.deepEqual(stored(), ['b1']);
  // Tab A opens: it reads the stored conversation, then its first practice read is slow.
  const a = proHarness(b.store);
  a.server.cases = [liveCase];
  const hold = deferred<void>();
  a.io.load = async (_sb: any, _m: any, _u: any, local: any) => { await hold.promise; return { ...structuredClone(a.server), assistant: local.assistant }; };
  a.render();
  await settle();
  assert.equal(a.io.loads, 1);
  b.render().update(ask('b2'));
  await settle();
  b.render();
  hold.resolve();
  await settle();
  a.render();
  assert.deepEqual(a.render().pro.assistant.map((x: any) => x.id), ['b1'], 'tab A shows what it read');
  assert.deepEqual(stored(), ['b1', 'b2'], "tab B's turn stays stored");
});

// Round 28: with the read back failed, the approval shows as done (not offered again, which the server would refuse).
test('round 28 L: approved or declined staff whose read back fails show as done until the next read', async () => {
  const h = proHarness();
  h.server.staff = [{ id: 's', name: 'Pro', status: 'active' }, { id: 's2', name: 'New', status: 'pending' }, { id: 's3', name: 'Other', status: 'pending' }];
  h.render();
  await settle();
  const online = h.io.load;
  h.io.load = offline;
  assert.equal(await h.render().approveStaff('s2', true), null);
  assert.equal(await h.render().approveStaff('s3', false), null);
  assert.deepEqual(h.render().pro.staff.map((s: any) => [s.id, s.status]), [['s', 'active'], ['s2', 'active']]);
  // The next read shows the server's copy.
  h.server.staff = [{ id: 's', name: 'Pro', status: 'active' }, { id: 's2', name: 'New', status: 'active' }];
  h.io.load = online;
  await h.takeTimer()!();
  await settle();
  assert.deepEqual(h.render().pro.staff.map((s: any) => [s.id, s.status]), [['s', 'active'], ['s2', 'active']]);
});

// Round 29: the approval shown after a failed read back is the server's copy too, so a failed save's undo (back to the
// confirmed copy, its read back failed as well) keeps it.
test('round 29 L: a failed save after an offline approval does not bring the request back', async () => {
  const h = proHarness();
  h.server.staff = [{ id: 's', name: 'Pro', status: 'active' }, { id: 's2', name: 'New', status: 'pending' }, { id: 's3', name: 'Other', status: 'pending' }];
  h.render();
  await settle();
  h.io.load = offline;
  await h.render().approveStaff('s2', true);
  await h.render().approveStaff('s3', false);
  const staff = () => h.render().pro.staff.map((s: any) => [s.id, s.status]);
  assert.deepEqual(staff(), [['s', 'active'], ['s2', 'active']]);
  // A save the server rejects (offline): the undo goes back to the confirmed copy.
  h.io.plan = [true];
  h.render().update(addNote('n1', 'rejected'));
  await settle();
  assert.deepEqual(h.render().pro.notes.map((n: any) => n.id), [], 'the rejected note is undone');
  assert.deepEqual(staff(), [['s', 'active'], ['s2', 'active']], 'the approval and the decline stay');
  // A save that saves, then one rejected: the confirmed copy moved along with the first, so the undo keeps both.
  h.io.plan = [false, true];
  h.render().update(addNote('n2', 'saved'));
  await settle();
  h.render().update(addNote('n3', 'rejected'));
  await settle();
  assert.deepEqual(h.render().pro.notes.map((n: any) => n.id), ['n2']);
  assert.deepEqual(staff(), [['s', 'active'], ['s2', 'active']]);
});

// Round 30: an approval's own read can be replaced by a newer one (a second approval, a Retry or pull to refresh).
// If that one fails, nothing throws for the first: it shows as done as soon as the server has it.
test('round 30 L: an approval whose read is replaced by a newer read that fails still shows as done', async () => {
  const pendingStaff = [{ id: 's', name: 'Pro', status: 'active' }, { id: 's2', name: 'New', status: 'pending' }, { id: 's3', name: 'Other', status: 'pending' }];
  const setup = async () => {
    const h = proHarness();
    h.server.staff = structuredClone(pendingStaff);
    h.render();
    await settle();
    // The first read after this is slow (and answers with the old copy); every later one fails (offline).
    const slow = deferred<void>();
    let reads = 0;
    h.io.load = async () => {
      if (reads++ === 0) { const snap = structuredClone(h.server); await slow.promise; return snap; }
      throw new Error('Network request failed');
    };
    return { h, release: () => slow.resolve() };
  };
  const staff = (h: any) => h.render().pro.staff.map((s: any) => [s.id, s.status]);

  // A1: two approvals in quick succession; the second's read replaces the first's, and fails.
  {
    const { h, release } = await setup();
    const first = h.render().approveStaff('s2', true);
    await settle();
    const second = h.render().approveStaff('s3', true);
    assert.equal(await second, null);
    release();
    assert.equal(await first, null);
    await settle();
    assert.deepEqual(staff(h), [['s', 'active'], ['s2', 'active'], ['s3', 'active']], 'both show as approved');
  }
  // A5: an approval, then Retry / pull to refresh, whose read replaces the approval's, and fails.
  {
    const { h, release } = await setup();
    const approval = h.render().approveStaff('s2', true);
    await settle();
    await assert.rejects(h.render().refresh(), /Network request failed/);
    release();
    assert.equal(await approval, null);
    await settle();
    assert.deepEqual(staff(h), [['s', 'active'], ['s2', 'active'], ['s3', 'pending']]);
  }
});

// Round 31: an approval shown while a save is on its way replaces the screen object; when that save is then
// rejected and its read back fails, it is still undone (keeping the approval), and a read is scheduled.
test('round 31 L: a rejected save is undone even when a staff approval was shown while it was saving', async () => {
  const setup = async () => {
    const h = proHarness();
    h.server.staff = [{ id: 's', name: 'Pro', status: 'active' }, { id: 's2', name: 'New', status: 'pending' }];
    h.render();
    await settle();
    const hold = deferred<void>();
    h.io.hold = hold.promise;
    h.io.plan = [true];
    h.render().update(addNote('n1', 'rejected'));
    await settle();
    return { h, release: () => { h.io.hold = null; hold.resolve(); } };
  };
  const notes = (h: any) => h.render().pro.notes.map((n: any) => n.id);
  const staff = (h: any) => h.render().pro.staff.map((s: any) => [s.id, s.status]);

  // B1: the approval's read is slow; the failed save's read back replaces it and fails (the connection drops).
  {
    const { h, release } = await setup();
    const gate = deferred<void>();
    let reads = 0;
    h.io.load = async () => { if (reads++ === 0) { const snap = structuredClone(h.server); await gate.promise; return snap; } throw new Error('Network request failed'); };
    const approval = h.render().approveStaff('s2', true);
    await settle();
    release();
    await settle();
    gate.resolve();
    assert.equal(await approval, null);
    await settle();
    assert.deepEqual(notes(h), [], 'the rejected note is undone');
    assert.deepEqual(staff(h), [['s', 'active'], ['s2', 'active']], 'the approval stays');
    assert.ok(h.takeTimer(), 'a read is scheduled');
    // The next save sends what is new, and the screen shows only what the server has.
    h.io.load = offline;
    h.io.plan = [false];
    h.render().update(addNote('n2', 'saved'));
    await settle();
    assert.deepEqual(notes(h), ['n2']);
    assert.deepEqual(h.server.notes.map((n: any) => n.id), ['n2']);
  }
  // A2: the approval's own read fails while the save is still queued; the save then fails offline.
  {
    const { h, release } = await setup();
    h.io.load = offline;
    assert.equal(await h.render().approveStaff('s2', true), null);
    release();
    await settle();
    assert.deepEqual(notes(h), [], 'the rejected note is undone');
    assert.deepEqual(staff(h), [['s', 'active'], ['s2', 'active']], 'the approval stays');
  }
});

// Round 32: an edit made while a rejected edit's read back runs is the newest one: the older edit's undo (read back
// failed) doesn't run over it. The undo is left to the read that follows.
test('round 32: an edit made during a rejected edit\'s read back is not undone with it', async () => {
  // A1: a note added during the read back of a rejected note, the read back fails offline.
  {
    const h = proHarness();
    h.render();
    await settle();
    h.io.plan = [true, false];
    const gate = deferred<void>();
    h.io.load = async () => { await gate.promise; throw new Error('Network request failed'); };
    h.render().update(addNote('n1', 'rejected'));
    await settle();
    h.render().update(addNote('n2', 'second'));
    await settle();
    gate.resolve();
    await settle();
    assert.ok(h.render().pro.notes.some((n: any) => n.id === 'n2'), 'the second note stays on screen');
    assert.ok(h.server.notes.some((n: any) => n.id === 'n2'), 'and was saved');
    assert.ok(h.takeTimer(), 'a read is scheduled');
  }
  // A1c: an assistant question asked during the read back; it is kept on screen and stored.
  {
    const h = proHarness();
    h.render();
    await settle();
    h.io.plan = [true];
    const gate = deferred<void>();
    h.io.load = async () => { await gate.promise; throw new Error('Network request failed'); };
    h.render().update(addNote('n1', 'rejected'));
    await settle();
    h.render().update(ask('m1'));
    await settle();
    gate.resolve();
    await settle();
    h.render();
    assert.deepEqual(h.render().pro.assistant.map((m: any) => m.id), ['m1']);
    assert.deepEqual(JSON.parse(h.store.get('familybridge:proLocal:u')!).assistant.map((m: any) => m.id), ['m1'], 'stored');
  }
});
