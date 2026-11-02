import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as careMap from '../src/store/careMap';
import { loadModule, tick } from './helpers/module';
import { proStoreHarness } from './helpers/proStore';

// Year-end audit: a caseload read each family's whole record, about 36 requests per family at 4 in flight, and the
// 60 s poll, live changes and the 20 s chat timer read it all again. A professional's family tables now come in one
// request (load_family_bundle), with the same mapping and the same row security; the timers read a share of the caseload.

const sync = loadModule('src/store/sync.ts', { '@/lib/dates': { dayKey: () => '2026-10-31' }, '@/store/careMap': careMap });
const proSync = loadModule('src/store/proSync.ts', { '@/store/careMap': careMap, '@/store/sync': sync });
const supa = loadModule('src/lib/supabase.ts', { '@react-native-async-storage/async-storage': {}, '@supabase/supabase-js': { createClient: () => null } }, { process: { env: {} } });
const local = { coach: [], chatBlockedCount: 0 };
const membership = { orgId: 'o1', staffId: 's1', status: 'active' };
const TABLES = sync.SYNCED_TABLES.slice(sync.SYNCED_TABLES.indexOf('lab_kits') + 1) as string[];
const med = { id: 'm1', member_id: 'j', name: 'Naltrexone', dose: '50', purpose: '', times: ['08:00'], refill_date: null, share_with_family: true, created_at: '2026-10-01T12:00:00Z' };
const dose = { med_id: 'm1', day: '2026-10-30', time: '08:00', taken_at: '2026-10-30T08:01:00Z' };
const missing = { code: 'PGRST202', message: 'Could not find the function public.load_family_bundle' };

type Bundle = Record<string, unknown[]> | { error: { code?: string; message: string } } | null;
/** A server: `tables` answers table reads; `bundle` load_family_bundle for a family. Counts every request by name. */
function server(bundle: (fid: string) => Bundle, tables: Record<string, any[]> = {}, links: any[] = []) {
  const asked: Record<string, number> = {};
  const count = (k: string) => { asked[k] = (asked[k] ?? 0) + 1; };
  const answer = (name: string, args?: any) => {
    count(name);
    if (name === 'rpc:load_family_bundle') {
      const b = bundle(args.fid);
      return b && 'error' in b ? { data: null, error: b.error } : { data: b, error: null };
    }
    if (name === 'rpc:pro_family') return { data: { id: args.fid, name: 'F', invite_code: 'X' }, error: null };
    if (name === 'rpc:family_plan_status') return { data: {}, error: null };
    if (name === 'rpc:server_now') return { data: null, error: null };
    if (name === 'organizations') return { data: { id: 'o1', name: 'P', kind: 'interventionist' }, error: null };
    if (name === 'family_links') return { data: links, error: null };
    return { data: tables[name.replace(/^rpc:/, '')] ?? [], error: null };
  };
  const read = (name: string, args?: any) => {
    const chain: any = {
      select: () => chain, eq: () => chain, neq: () => chain, in: () => chain, or: () => chain, order: () => chain, limit: () => chain, single: () => chain,
      then: (a: any, b: any) => tick().then(() => answer(name, args)).then(a, b),
    };
    return chain;
  };
  return { asked, sb: { from: (t: string) => read(t), rpc: (fn: string, args: any) => read(`rpc:${fn}`, args), auth: {} } };
}
const link = (fid: string, scopes: Record<string, boolean> = { chat: true }) => ({ id: `l-${fid}`, family_id: fid, org_id: 'o1', status: 'active', scopes, kind: 'ongoing', created_at: '2026-10-01T00:00:00Z' });
const perTable = (asked: Record<string, number>) => TABLES.filter((t) => asked[t]);

test('year-end: a professional reads a family\'s tables in one request, mapped as table by table', async () => {
  const rows = { medications: [med], dose_logs: [dose] };
  const viaBundle = server(() => ({ ...Object.fromEntries(TABLES.map((t) => [t, []])), ...rows }));
  const a = await sync.loadFamily(viaBundle.sb, 'f', 'u', local, { care: false, asPro: true });
  assert.equal(viaBundle.asked['rpc:load_family_bundle'], 1);
  assert.deepEqual(perTable(viaBundle.asked), [], 'no table read by itself');
  const byTable = server(() => ({ error: missing }), rows);
  const b = await sync.loadFamily(byTable.sb, 'f', 'u', local, { care: false, asPro: true });
  assert.equal(perTable(byTable.asked).length, TABLES.length);
  assert.deepEqual(a, b, 'the same family either way');
  assert.equal(a.medications[0].shareWithFamily, true);
  assert.equal(a.doseLogs[0].medId, 'm1');
});

test('year-end: the bundle is a read in the request queue, not a save', () => {
  assert.ok(supa.READ_ONLY_RPCS.has('load_family_bundle'));
});

test('year-end: the family\'s own read does not use the bundle', async () => {
  const s = server(() => { throw new Error('asked'); }, { families: [{ id: 'f', name: 'F', invite_code: 'X' }] });
  await sync.loadFamily({ ...s.sb, from: (t: string) => { if (t === 'families') { const c: any = { select: () => c, eq: () => c, single: () => c, then: (a: any) => Promise.resolve({ data: { id: 'f', name: 'F' }, error: null }).then(a) }; return c; } return s.sb.from(t); } }, 'f', 'u', local, { care: false });
  assert.equal(s.asked['rpc:load_family_bundle'], undefined);
  assert.equal(perTable(s.asked).length, TABLES.length - 0);
});

for (const code of ['PGRST202', '42883']) {
  test(`year-end: a server without the function (${code}) is read table by table, and the caseload stops asking`, async () => {
    const families = Array.from({ length: 9 }, (_, i) => `f${i}`);
    const s = server(() => ({ error: { code, message: 'no such function' } }), { medications: [med] }, families.map((f) => link(f)));
    const practice = await proSync.loadPractice(s.sb, membership, 'u', { assistant: [] }, {});
    assert.equal(practice.cases.length, 9);
    assert.ok(practice.cases.every((c: any) => c.family.medications[0]?.id === 'm1'));
    assert.ok(s.asked['rpc:load_family_bundle'] <= proSync.FAMILIES_AT_ONCE, `asked ${s.asked['rpc:load_family_bundle']} times`);
  });
}

test('year-end: a bundle that fails otherwise is a failed read: no table-by-table storm, and the copy stays', async () => {
  const s = server(() => ({ error: { code: '57014', message: 'canceling statement due to statement timeout' } }), {}, [link('f1')]);
  const unreadable: string[][] = [];
  const family = { keep: true };
  const prev = { org: { id: 'o1' }, cases: [{ link: careMap.linkFrom(link('f1')), family }] };
  const practice = await proSync.loadPractice(s.sb, membership, 'u', { assistant: [] }, { prev, onUnreadable: (ids: string[]) => unreadable.push(ids) });
  assert.deepEqual(unreadable, [['f1']]);
  assert.equal(practice.cases[0].family, family);
  await tick();
  assert.deepEqual(perTable(s.asked), []);
});

test('year-end: a table the answer lacks is read by itself, never taken for empty; a family that shares nothing reads as RLS answers', async () => {
  const partial = Object.fromEntries(TABLES.filter((t) => t !== 'medications').map((t) => [t, []]));
  const s = server(() => partial, { medications: [med] });
  const f = await sync.loadFamily(s.sb, 'f', 'u', local, { care: false, asPro: true });
  assert.deepEqual(perTable(s.asked), ['medications']);
  assert.equal(f.medications.length, 1);
  const none = server(() => null);
  assert.equal(perTable(none.asked).length, 0);
  await sync.loadFamily(none.sb, 'f', 'u', local, { care: false, asPro: true });
  assert.equal(perTable(none.asked).length, TABLES.length, 'an answer that is no object says nothing about the tables');
});

test('year-end: a caseload asks for about seven requests per family, and for the labs once', async () => {
  const families = Array.from({ length: 50 }, (_, i) => `f${i}`);
  const s = server(() => Object.fromEntries(TABLES.map((t) => [t, []])), {}, families.map((f) => link(f)));
  await proSync.loadPractice(s.sb, membership, 'u', { assistant: [] }, {});
  const total = Object.values(s.asked).reduce((a, b) => a + b, 0);
  assert.equal(s.asked['rpc:active_labs'], 1);
  assert.equal(s.asked['rpc:load_family_bundle'], 50);
  assert.ok(total < 50 * 7 + 30, `${total} requests, not about 1,800`);
});

test('year-end: a failed labs read fails the families sharing it, and the next ones ask again', async () => {
  const s = server(() => Object.fromEntries(TABLES.map((t) => [t, []])));
  const failing = { ...s.sb, rpc: (fn: string, args: any) => {
    if (fn !== 'active_labs') return s.sb.rpc(fn, args);
    s.asked.labs = (s.asked.labs ?? 0) + 1;
    return Promise.resolve(s.asked.labs === 1 ? { data: null, error: { message: 'Network request failed' } } : { data: [], error: null });
  } };
  const proReads = {};
  await assert.rejects(sync.loadFamily(failing, 'f1', 'u', local, { care: false, asPro: true, proReads }));
  const ok = await sync.loadFamily(failing, 'f2', 'u', local, { care: false, asPro: true, proReads });
  assert.deepEqual(ok.labs, []);
  await sync.loadFamily(failing, 'f3', 'u', local, { care: false, asPro: true, proReads });
  assert.equal(s.asked.labs, 2);
});

test('year-end: a read of some families keeps the others, unless the link now shares something else or there is no copy', async () => {
  const links = [link('kept'), link('picked'), link('widened'), link('new')];
  const copy = (fid: string, scopes?: Record<string, boolean>) => ({ link: careMap.linkFrom(link(fid, scopes)), family: { copy: fid } });
  const prev = { org: { id: 'o1' }, cases: [copy('kept'), copy('picked'), copy('widened', { chat: false })] };
  const s = server(() => Object.fromEntries(TABLES.map((t) => [t, []])), {}, links);
  let read: string[] = [];
  const asked: string[][] = [];
  const practice = await proSync.loadPractice(s.sb, membership, 'u', { assistant: [] }, {
    prev, pickFamilies: (ids: string[]) => { asked.push(ids); return new Set(['picked']); }, onFamiliesRead: (ids: string[]) => { read = ids; },
  });
  assert.deepEqual(asked, [links.map((l) => l.family_id)]);
  assert.deepEqual(read.sort(), ['new', 'picked', 'widened']);
  assert.equal(s.asked['rpc:load_family_bundle'], 3);
  const byId = new Map(practice.cases.map((c: any) => [c.link.familyId, c.family]));
  assert.deepEqual(byId.get('kept'), { copy: 'kept' });
  assert.equal((byId.get('picked') as any).copy, undefined);
  assert.equal((byId.get('widened') as any).copy, undefined);
});

test('year-end: a poll takes the families that must be read, then those that waited longest', () => {
  const readAt = new Map([['a', 300], ['b', 100], ['c', 200]]);
  assert.deepEqual([...proSync.familiesToRead(['a', 'b', 'c', 'd'], new Set(['a']), readAt, 2)], ['a', 'd', 'b']);
  assert.deepEqual([...proSync.familiesToRead(['a', 'b'], new Set(['gone']), readAt, 0)], []);
  assert.equal(proSync.pollBatch(3), proSync.FAMILIES_PER_POLL);
  assert.equal(proSync.pollBatch(50), 10);
});

test('year-end: a live change hands on the family it names', () => {
  const handlers: ((p: unknown) => void)[] = [];
  const ch: any = { on: (_e: string, _f: unknown, cb: (p: unknown) => void) => { handlers.push(cb); return ch; }, subscribe: () => ch };
  const heard: unknown[] = [];
  proSync.subscribePractice({ channel: () => ch }, 'o1', (id?: string) => heard.push(id));
  handlers[0]({ new: { family_id: 'f1' }, old: {} });
  handlers[0]({ new: {}, old: { family_id: 'f2' } });
  handlers[0]({ new: {}, old: { id: 'x' } });
  assert.deepEqual(heard, ['f1', 'f2', undefined]);
});

// ---------- the store's timers ----------

const stateOf = (families: string[], tag: string) => ({ version: 1, org: { id: 'o1' }, meId: 's1', staff: [], tasks: [], messages: [], sessions: [], notes: [], access: [], assistant: [],
  cases: families.map((f) => ({ link: { id: `l-${f}`, familyId: f, scopes: {} }, family: { tag } })) });
function storeWithReads(families: string[]) {
  const h = proStoreHarness();
  const picks: (string[] | 'all')[] = [];
  h.io.load = async (_sb, _m, _u, _local, opts) => {
    picks.push(opts.pickFamilies ? [...opts.pickFamilies(families)] : 'all');
    opts.onFamiliesRead?.(opts.pickFamilies ? [...opts.pickFamilies(families)] : families);
    return stateOf(families, 'read');
  };
  return { h, picks };
}
const fireTimers = (h: ReturnType<typeof proStoreHarness>) => { const due = [...h.timers.values()]; h.timers.clear(); due.forEach((fn) => fn()); };

test('year-end: the first read takes everyone; a live change only the family it names; a button none', async () => {
  const { h, picks } = storeWithReads(['f1', 'f2', 'f3']);
  h.render(); await h.flush();
  assert.deepEqual(picks, ['all']);
  h.io.onChange!('f2');
  fireTimers(h); await h.flush();
  assert.deepEqual(picks[1], ['f2']);
  h.io.onChange!();
  fireTimers(h); await h.flush();
  assert.deepEqual(picks[2], [], 'answered: not asked for again');
  await h.value.refresh(); await h.flush();
  assert.deepEqual(picks[3], []);
});

test('year-end: a name stays until a read of it is shown', async () => {
  const { h, picks } = storeWithReads(['f1', 'f2']);
  h.render(); await h.flush();
  const realLoad = h.io.load;
  h.io.load = async () => { throw new Error('offline'); };
  h.io.onChange!('f1');
  fireTimers(h); await h.flush();
  h.io.load = realLoad;
  h.io.onChange!();
  fireTimers(h); await h.flush();
  assert.deepEqual(picks.at(-1), ['f1']);
});

test('year-end: the poll with no family takes a share of the caseload, oldest first', async () => {
  const families = Array.from({ length: 12 }, (_, i) => `f${i}`);
  const { h, picks } = storeWithReads(families);
  h.render(); await h.flush();
  h.value.poll();
  fireTimers(h); await h.flush();
  assert.equal((picks.at(-1) as string[]).length, 5);
  const first = picks.at(-1) as string[];
  h.value.poll();
  fireTimers(h); await h.flush();
  assert.equal((picks.at(-1) as string[]).filter((f) => first.includes(f)).length, 0, 'the next share is other families');
});

test('year-end: a chat timer reads only that family, and shows it in place', async () => {
  const { h, picks } = storeWithReads(['f1', 'f2']);
  h.render(); await h.flush();
  const reads = picks.length;
  const other = h.value.pro.cases[1];
  const asked: string[] = [];
  h.io.loadFamily = async (_sb, fid) => { asked.push(fid); return { tag: 'fresh' }; };
  h.value.poll('f1');
  await h.flush();
  assert.deepEqual(asked, ['f1']);
  assert.equal(picks.length, reads, 'the practice was not read');
  assert.equal(h.value.pro.cases[0].family.tag, 'fresh');
  assert.equal(h.value.pro.cases[1], other, 'the other family untouched');
});

test('year-end: a chat timer\'s read is dropped if an edit or a practice read came meanwhile, and not started on top of a failed save', async () => {
  const { h, picks } = storeWithReads(['f1']);
  h.render(); await h.flush();
  let answer!: (f: any) => void;
  h.io.loadFamily = () => new Promise((r) => { answer = r; });
  h.value.poll('f1');
  await tick();
  void h.value.update((s: any) => ({ ...s, assistant: [{ id: 'a' }] }));
  await h.flush();
  answer({ tag: 'older than the edit' });
  await h.flush();
  assert.equal(h.value.pro.cases[0].family.tag, 'read');

  // A second one while the first still runs is not started.
  let started = 0;
  h.io.loadFamily = () => { started++; return new Promise((r) => { answer = r; }); };
  h.value.poll('f1');
  h.value.poll('f1');
  await tick();
  assert.equal(started, 1);
  void h.value.refresh();
  await h.flush();
  answer({ tag: 'older than the practice read' });
  await h.flush();
  assert.equal(h.value.pro.cases[0].family.tag, 'read');

  // Refused: the practice read rechecks the link instead.
  const before = picks.length;
  h.io.loadFamily = async () => null;
  h.value.poll('f1');
  await h.flush();
  fireTimers(h); await h.flush();
  assert.equal(picks.length, before + 1);
  assert.deepEqual(picks.at(-1), ['f1']);
});
