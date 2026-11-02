// Round 73: the Professional Hub's background reads. One that keeps failing says so instead of leaving an old
// caseload looking current; one that overlaps the professional's edits is still shown, with those edits on top.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as serverClock from '../src/lib/serverClock';
import { deferred, loadModule, tick } from './helpers/module';

const settle = async () => { for (let i = 0; i < 8; i++) await tick(); };

/** The real ProStore with hook doubles; pushProDiff saves new notes into `server`. */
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


const familyMsg = { id: 'fam-msg', familyId: 'f', orgId: 'o', senderMemberId: 'm', text: 'help', at: '2026-11-02T10:00:00.000Z' };

test('round 73: background reads that keep failing show the load warning; a good read takes it down, a save does not', async () => {
  const h = proHarness();
  h.render(); await settle(); h.render();
  assert.equal(h.render().error, null);
  const good = h.io.load;
  h.io.load = async () => { throw new Error('Network request failed'); };
  // The minute poll.
  await h.poll(); await settle();
  assert.equal(h.render().error, 'Network request failed');
  h.render().clearError();
  // The debounced live-change / reconnect / foreground reload.
  h.render().poll();
  await h.takeTimer()!(); await settle();
  assert.equal(h.render().error, 'Network request failed');
  // A save that works while reads still fail: the caseload may still be old, so the warning stays.
  assert.equal(await h.render().update(addNote('n1', 'x')), 'saved');
  await settle();
  assert.equal(h.render().error, 'pro:loadFailed');
  h.io.load = good;
  await h.poll(); await settle();
  assert.equal(h.render().error, null, 'a read that works clears it');
});

test('round 73: a background read replaced by a newer one does not show the warning', async () => {
  const h = proHarness();
  h.render(); await settle(); h.render();
  const slow = deferred<void>();
  h.io.load = async () => { await slow.promise; throw new Error('Network request failed'); };
  const polling = h.poll();
  await settle();
  h.io.load = async () => structuredClone(h.server);
  await h.render().refresh(); await settle();
  slow.resolve();
  await polling; await settle();
  assert.equal(h.render().error, null);
});

test('round 73: a professional who edits during every (slow) read still sees a new family message, and keeps every edit', async () => {
  const h = proHarness();
  h.render(); await settle(); h.render();
  h.server.messages = [familyMsg];
  let shownAt = -1;
  for (let round = 0; round < 4; round++) {
    const slow = deferred<void>();
    h.io.load = async () => { const snap = structuredClone(h.server); await slow.promise; return snap; };
    const t = h.takeTimer();
    const reading = t ? t() : h.poll();
    await settle();
    h.render().update(addNote(`n${round}`, 'note while the read runs'));
    await settle();
    slow.resolve();
    await reading; await settle();
    const pro = h.render().pro;
    if (shownAt < 0 && pro.messages.some((m: any) => m.id === 'fam-msg')) shownAt = round;
    for (let i = 0; i <= round; i++) assert.ok(pro.notes.some((n: any) => n.id === `n${i}`), `note n${i} still shown after read ${round}`);
    assert.equal(pro.notes.filter((n: any) => n.id === `n${round}`).length, 1, 'shown once');
  }
  assert.equal(shownAt, 0, 'the first read that ends shows it');
});

test('round 73: an edit still saving when the read ends is never reverted on screen; the read is shown once it lands', async () => {
  const h = proHarness();
  h.render(); await settle(); h.render();
  h.server.messages = [familyMsg];
  const slow = deferred<void>();
  h.io.load = async () => { const snap = structuredClone(h.server); await slow.promise; return snap; };
  const reading = h.poll();
  await settle();
  const hold = deferred<void>();
  h.io.hold = hold.promise;
  const saving = h.render().update(addNote('n1', 'slow save'));
  await settle();
  slow.resolve();
  await settle();
  assert.ok(h.render().pro.notes.some((n: any) => n.id === 'n1'), 'the edit stays while its save runs');
  assert.ok(!h.render().pro.messages.some((m: any) => m.id === 'fam-msg'), 'not shown yet: the edit is still saving');
  h.io.hold = null;
  hold.resolve();
  assert.equal(await saving, 'saved');
  await reading; await settle();
  const pro = h.render().pro;
  assert.ok(pro.notes.some((n: any) => n.id === 'n1'));
  assert.ok(pro.messages.some((m: any) => m.id === 'fam-msg'));
});

test('round 73: a read that an edit the server refused overlapped is not shown with that edit on top', async () => {
  const h = proHarness();
  h.render(); await settle(); h.render();
  h.server.messages = [familyMsg];
  const slow = deferred<void>();
  h.io.load = async () => { const snap = structuredClone(h.server); await slow.promise; return snap; };
  const reading = h.poll();
  await settle();
  h.io.plan = [true];
  h.io.load = async () => structuredClone(h.server); // the rollback read
  const outcome = h.render().update(addNote('bad', 'refused'));
  await settle();
  slow.resolve();
  assert.equal(await outcome, 'refused');
  await reading; await settle();
  assert.ok(!h.render().pro.notes.some((n: any) => n.id === 'bad'), 'the refused edit is not put back by the read');
});

test('round 73: an edit to a case during a read is put on that read field by field: the family\'s new chat stays, and an id the edit made is not made again', async () => {
  const h = proHarness();
  h.server.cases = [{ link: { id: 'l1', familyId: 'f', guidance: 'old' }, family: { chat: [{ id: 'c1', text: 'hi' }] } }];
  h.render(); await settle(); h.render();
  // The family writes in their chat; the read takes the server's copy then.
  h.server.cases[0].family.chat.push({ id: 'c2', text: 'from the family' });
  const slow = deferred<void>();
  h.io.load = async () => { const snap = structuredClone(h.server); await slow.promise; return snap; };
  const reading = h.poll();
  await settle();
  let made = 0;
  h.render().update((s: any) => ({
    ...s,
    sessions: [...s.sessions, { id: `sess${++made}`, familyId: 'f' }],
    cases: s.cases.map((c: any) => ({ ...c, link: { ...c.link, guidance: 'new' } })),
  }));
  await settle();
  slow.resolve();
  await reading; await settle();
  const pro = h.render().pro;
  assert.equal(made, 1, 'the edit function ran once');
  assert.deepEqual(pro.sessions.map((x: any) => x.id), ['sess1']);
  assert.equal(pro.cases[0].link.guidance, 'new');
  assert.deepEqual(pro.cases[0].family.chat.map((m: any) => m.id), ['c1', 'c2']);
});
