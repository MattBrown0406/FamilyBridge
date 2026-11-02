// Round 73: the Professional Hub's background reads. One that keeps failing says so instead of leaving an old
// caseload looking current; one that overlaps the professional's edits is still shown, with those edits on top.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as serverClock from '../src/lib/serverClock';
import { readFileSync } from 'node:fs';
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
    '@react-native-async-storage/async-storage': { getItem: async (k: string) => store.get(k) ?? null, setItem: async (k: string, v: string) => { store.set(k, v); }, removeItem: async (k: string) => { store.delete(k); } },
    '@supabase/supabase-js': {}, react, 'react/jsx-runtime': { jsx: (type: any, p: any) => ({ type, props: p }) },
    'react-native': { AppState: { addEventListener: () => ({ remove() {} }) } },
    '@/data/proSeed': { seedPractice: () => server }, '@/lib/errors': { friendlyError: (s: any, f?: string) => s ?? f }, '@/lib/id': { uid: () => 'x' },
    '@/lib/serverClock': serverClock, '@/lib/notify': { notifyFamily() {} }, '@/lib/supabase': { supabase: { auth: { getSession: async () => ({ data: { session: { user: { id: 'u' } } }, error: null }) }, removeChannel: (c: any) => { (io.removed ??= []).push(c.org); }, rpc: async (fn: string, args: any) => { (io.rpcs ??= []).push([fn, args]); return { error: null }; } } },
    '@/store/FamilyStore': { useFamily: () => ({ mode: 'pro', session: { user: { id: 'u' } }, refresh: async () => {}, retryPushLocale: () => { io.localeRetries = (io.localeRetries ?? 0) + 1; } }) },
    '@/store/proSync': {
      findMyStaff: async () => ({ orgId: io.org ?? 'o', staffId: 's', status: io.staffStatus ?? 'active' }),
      loadPractice: (...args: any[]) => { io.loads++; return io.load(...args); },
      subscribePractice: (_sb: any, org: string, _change: any, status?: (s: string) => void) => { (io.subscribed ??= []).push(org); io.status = status; return { org }; },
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

test('round 74: the warning says whether a read or a save failed, and the newest one wins', async () => {
  const h = proHarness();
  h.render(); await settle(); h.render();
  const good = h.io.load;
  const fail = async () => { throw new Error('Network request failed'); };
  const warning = () => [h.render().errorKind, h.render().error];
  // A background read fails.
  h.io.load = fail;
  await h.poll(); await settle();
  assert.deepEqual(warning(), ['read', 'Network request failed']);
  // A save then is refused (its read back works): the save is the newest.
  h.io.load = good;
  h.io.plan = [true];
  assert.equal(await h.render().update(addNote('n1', 'x')), 'refused');
  await settle();
  assert.deepEqual(warning(), ['save', 'Network request failed']);
  // A background read failing after it is the newest again.
  h.io.load = fail;
  await h.poll(); await settle();
  assert.deepEqual(warning(), ['read', 'Network request failed']);
  h.io.load = good;
  await h.poll(); await settle();
  assert.deepEqual(warning(), [null, null]);
});

/** The real ProErrorBanner, with the store's warning and keys shown as `key|message`. */
function banner(error: string | null, errorKind: string | null) {
  const { ProErrorBanner } = loadModule('src/components/pro/ProErrorBanner.tsx', {
    '@expo/vector-icons': { Ionicons: 'Ionicons' },
    'react-i18next': { useTranslation: () => ({ t: (k: string, o?: any) => (o ? `${k}|${o.message}` : k) }) },
    'react-native': { Pressable: 'Pressable', Text: 'Text', View: 'View' },
    '@/store/ProStore': { usePro: () => ({ pro: {}, error, errorKind, clearError() {} }) },
    '@/theme': { colors: {}, radius: {}, space: () => 0 },
    'react/jsx-runtime': { jsx: (type: any, props: any) => ({ type, props }), jsxs: (type: any, props: any) => ({ type, props }) },
  });
  const texts: string[] = [];
  const walk = (n: any) => { if (!n || typeof n !== 'object') return; if (n.type === 'Text') texts.push(n.props.children); [n.props?.children].flat().forEach(walk); };
  walk(ProErrorBanner());
  return texts;
}

test('round 74: the Pro banner words a failed read as a refresh, and a failed save as a save', () => {
  assert.deepEqual(banner('Network request failed', 'read'), ['syncReadError|Network request failed']);
  assert.deepEqual(banner('Network request failed', 'save'), ['syncError|Network request failed']);
  assert.deepEqual(banner(null, null), []);
});

test('round 74: the family banner words a failed read as a refresh, a failed save as a save, and shows anything else as is', () => {
  const src = readFileSync('app/_layout.tsx', 'utf8');
  assert.match(src, /syncErrorKind === 'other' \? syncError : t\(syncErrorKind === 'read' \? 'syncReadError' : 'syncError', \{ message: syncError \}\)/);
  for (const lang of ['en', 'es']) {
    const common = JSON.parse(readFileSync(`src/locales/${lang}/common.json`, 'utf8'));
    assert.match(common.syncReadError, /\{\{message\}\}/, lang);
    assert.notEqual(common.syncReadError, common.syncError, lang);
  }
});

test('round 75: a save refused offline keeps its save warning when the scheduled read fails too', async () => {
  const h = proHarness();
  h.render(); await settle(); h.render();
  const good = h.io.load;
  h.io.load = async () => { throw new Error('Network request failed'); };
  h.io.plan = [true];
  assert.equal(await h.render().update(addNote('n1', 'x')), 'refused');
  await settle();
  assert.deepEqual([h.render().errorKind, h.render().error], ['save', 'Network request failed']);
  assert.equal(h.render().pro.notes.length, 0, 'undone');
  await h.takeTimer()!();
  await settle();
  assert.deepEqual([h.render().errorKind, h.render().error], ['save', 'Network request failed']);
  await h.poll(); await settle();
  assert.deepEqual([h.render().errorKind, h.render().error], ['save', 'Network request failed']);
  h.io.load = good;
  await h.poll(); await settle();
  assert.deepEqual([h.render().errorKind, h.render().error], [null, null]);
});

const said = (id: string, familyId?: string, orgId?: string) => ({ id, from: 'ai', text: 'about the family', at: '2026-11-02T10:00:00.000Z', ...(familyId ? { familyId } : {}), ...(orgId ? { orgId } : {}) });
const caseOf = (familyId: string) => ({ link: { id: `l-${familyId}`, familyId, scopes: {} }, family: {} });
const storedThread = (h: any) => JSON.parse(h.store.get('familybridge:proLocal:u') ?? '{"assistant":null}').assistant?.map((m: any) => m.id) ?? null;

test('round 77: a read of the caseload keeps only the Assistant messages of this practice\'s live families, and stores that', async () => {
  const thread = [said('f-here', 'f', 'o'), said('g-ended', 'g', 'o'), said('f-other-practice', 'f', 'p'), said('f-old', 'f'), said('no-family', undefined, 'o')];
  const h = proHarness(new Map([['familybridge:proLocal:u', JSON.stringify({ assistant: thread })]]));
  h.server.cases = [caseOf('f')];
  // Like the real loadPractice: the thread is the local copy it is given.
  h.io.load = async (...args: any[]) => ({ ...structuredClone(h.server), assistant: args[3].assistant });
  h.render(); await settle(); h.render();
  assert.deepEqual(h.render().pro.assistant.map((m: any) => m.id), ['f-here', 'f-old']);
  await settle(); h.render();
  assert.deepEqual(storedThread(h), ['f-here', 'f-old']);
  // The family ends the link: the next read drops its thread, and a reconnect doesn't bring it back.
  h.server.cases = [];
  await h.poll(); await settle(); h.render();
  assert.deepEqual(h.render().pro.assistant, []);
  assert.deepEqual(storedThread(h), []);
  h.server.cases = [caseOf('f')];
  await h.poll(); await settle(); h.render();
  assert.deepEqual(h.render().pro.assistant, []);
});

test('round 77: a failed read, or a family that could not be read just now, keeps its Assistant messages', async () => {
  const thread = [said('f1', 'f', 'o'), said('g1', 'g', 'o')];
  const h = proHarness(new Map([['familybridge:proLocal:u', JSON.stringify({ assistant: thread })]]));
  h.server.cases = [caseOf('f')];
  // g's link is live but its family couldn't be read: it is reported unreadable (no earlier copy, so not in cases).
  h.io.load = async (...args: any[]) => { args[4].onUnreadable?.(['g']); return { ...structuredClone(h.server), assistant: args[3].assistant }; };
  h.render(); await settle(); h.render();
  assert.deepEqual(h.render().pro.assistant.map((m: any) => m.id), ['f1', 'g1']);
  h.io.load = async () => { throw new Error('Network request failed'); };
  await h.poll(); await settle(); h.render();
  assert.deepEqual(h.render().pro.assistant.map((m: any) => m.id), ['f1', 'g1']);
  assert.deepEqual(storedThread(h), ['f1', 'g1']);
});

test('round 77: at most 50 Assistant messages per family are kept, the newest', async () => {
  const thread = [...Array.from({ length: 60 }, (_, i) => said(`f${i}`, 'f', 'o')), said('g0', 'g', 'o')];
  const h = proHarness(new Map([['familybridge:proLocal:u', JSON.stringify({ assistant: thread })]]));
  h.server.cases = [caseOf('f'), caseOf('g')];
  h.io.load = async (...args: any[]) => ({ ...structuredClone(h.server), assistant: args[3].assistant });
  h.render(); await settle(); h.render();
  const ids = h.render().pro.assistant.map((m: any) => m.id);
  assert.equal(ids.length, 51);
  assert.deepEqual(ids.slice(0, 50), Array.from({ length: 50 }, (_, i) => `f${i + 10}`));
  assert.equal(ids[50], 'g0');
});

test('round 77: no longer active on the practice: the Assistant thread kept on the device is removed', async () => {
  const h = proHarness(new Map([['familybridge:proLocal:u', JSON.stringify({ assistant: [said('f1', 'f', 'o')] })]]));
  h.server.cases = [caseOf('f')];
  h.io.load = async (...args: any[]) => ({ ...structuredClone(h.server), assistant: args[3].assistant });
  h.render(); await settle(); h.render();
  assert.ok(h.store.has('familybridge:proLocal:u'));
  h.io.staffStatus = 'pending';
  await h.poll(); await settle(); h.render();
  assert.equal(h.render().pro, null);
  assert.equal(h.store.has('familybridge:proLocal:u'), false);
});

test('round 78: the practice channel connecting again retries a push language that could not be saved', async () => {
  const h = proHarness();
  h.render(); await settle(); h.render();
  const before = h.io.localeRetries ?? 0;
  h.io.status('SUBSCRIBED');
  await settle();
  assert.equal(h.io.localeRetries, before + 1);
  h.io.status('CHANNEL_ERROR');
  h.io.status('SUBSCRIBED');
  await settle();
  assert.equal(h.io.localeRetries, before + 2);
});
