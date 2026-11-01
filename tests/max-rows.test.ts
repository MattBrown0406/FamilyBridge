import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as careMap from '../src/store/careMap';
import { loadModule } from './helpers/module';

// Whole-app audit round 17: PostgREST's max_rows (supabase/config.toml: 1000, and the hosted default) caps every select
// that has no range of its own, after ORDER BY and with no error. This double does what PostgREST does: filters, then
// every .order() in turn, then the range (or none), then the cap. It also records each request.

const MAX_ROWS = 1000;
type Row = Record<string, any>;
type Request = { table: string; inIds: number; orders: string[]; range?: [number, number]; after?: string };

// PostgREST's logic trees as or() takes them: col.op.value terms (value quoted or bare), and(...), or(...).
function parseTree(src: string): (r: Row) => boolean {
  let i = 0;
  const list = (): ((r: Row) => boolean)[] => {
    const out = [term()];
    while (src[i] === ',') { i++; out.push(term()); }
    return out;
  };
  const term = (): ((r: Row) => boolean) => {
    for (const op of ['and(', 'or(']) {
      if (src.startsWith(op, i)) {
        i += op.length;
        const parts = list();
        assert.equal(src[i++], ')');
        return op === 'and(' ? (r) => parts.every((p) => p(r)) : (r) => parts.some((p) => p(r));
      }
    }
    const col = src.slice(i, src.indexOf('.', i)); i += col.length + 1;
    const op = src.slice(i, src.indexOf('.', i)); i += op.length + 1;
    let value = '';
    if (src[i] === '"') {
      i++;
      while (src[i] !== '"') { if (src[i] === '\\') i++; value += src[i++]; }
      i++;
    } else {
      while (i < src.length && src[i] !== ',' && src[i] !== ')') value += src[i++];
    }
    const cmp = (r: Row) => (r[col] < value ? -1 : r[col] > value ? 1 : 0);
    if (op === 'eq') return (r) => cmp(r) === 0;
    if (op === 'gt') return (r) => cmp(r) > 0;
    if (op === 'lt') return (r) => cmp(r) < 0;
    throw new Error(`op ${op}`);
  };
  const parts = list();
  assert.equal(i, src.length, src);
  return (r) => parts.some((p) => p(r));
}

function cappedClient(tables: Record<string, Row[]>, opts: { failPage?: { table: string; page: number }; between?: (n: number) => void } = {}) {
  let sent = 0;
  const pageOf = new Map<string, number>();
  const requests: Request[] = [];
  const q = (table: string) => {
    const filters: ((r: Row) => boolean)[] = [];
    const orders: { col: string; asc: boolean }[] = [];
    let limit: number | null = null;
    let range: [number, number] | undefined;
    let single = false;
    let inIds = 0;
    let after: string | undefined;
    const run = () => {
      opts.between?.(sent++);
      requests.push({ table, inIds, orders: orders.map((o) => o.col), range, after });
      const page = after ? (pageOf.get(table) ?? 0) + 1 : 0;
      pageOf.set(table, page);
      if (table === 'rpc:family_plan_status') return { data: {}, error: null };
      if (table === 'rpc:alignment_map' || table === 'rpc:active_labs') return { data: [], error: null };
      if (opts.failPage && opts.failPage.table === table && page === opts.failPage.page) return { data: null, error: { message: 'Network request failed' } };
      let rows = (tables[table] ?? []).filter((r) => filters.every((f) => f(r)));
      if (orders.length) {
        rows = [...rows].sort((a, b) => {
          for (const { col, asc } of orders) {
            const c = a[col] < b[col] ? -1 : a[col] > b[col] ? 1 : 0;
            if (c) return asc ? c : -c;
          }
          return 0;
        });
      }
      if (range) rows = rows.slice(range[0], range[1] + 1);
      rows = rows.slice(0, Math.min(limit ?? Infinity, MAX_ROWS));
      return single ? { data: rows[0] ?? null, error: null } : { data: rows, error: null };
    };
    const chain: any = {
      select: () => chain,
      eq: (c: string, v: unknown) => { filters.push((r) => r[c] === v); return chain; },
      neq: (c: string, v: unknown) => { filters.push((r) => r[c] !== v); return chain; },
      in: (c: string, vs: unknown[]) => { inIds = vs.length; filters.push((r) => vs.includes(r[c])); return chain; },
      or: (tree: string) => {
        // The read's own or() (handoffs from or to this practice) isn't modelled; a page's start is.
        if (/\.(gt|lt)\./.test(tree)) { after = tree; const keep = parseTree(tree.replace(/^and\(or\([^()]*\),or\((.*)\)\)$/, '$1')); filters.push(keep); }
        return chain;
      },
      order: (col: string, o?: { ascending?: boolean }) => { orders.push({ col, asc: o?.ascending !== false }); return chain; },
      limit: (n: number) => { limit = n; return chain; },
      range: (from: number, to: number) => { range = [from, to]; return chain; },
      single: () => { single = true; return chain; },
      then: (a: any, b: any) => Promise.resolve(run()).then(a, b),
    };
    return chain;
  };
  const sb: any = { from: q, rpc: (name: string, args?: any) => (name === 'pro_family'
    ? { then: (a: any, b: any) => Promise.resolve({ data: { id: args.fid, name: args.fid, invite_code: 'X' }, error: null }).then(a, b) }
    : q(`rpc:${name}`)) };
  return { sb, requests };
}

const sync = loadModule('src/store/sync.ts', { '@/lib/dates': { dayKey: () => '2026-11-01' }, '@/store/careMap': careMap });
const { loadPractice } = loadModule('src/store/proSync.ts', { '@/store/careMap': careMap, '@/store/sync': sync });
const at = (i: number) => new Date(Date.UTC(2026, 0, 1) + i * 3600e3).toISOString();
const membership = { orgId: 'o', staffId: 's', status: 'active' };
const local = { coach: [], chatBlockedCount: 0 };
const practiceTables = (families: string[]) => ({
  organizations: [{ id: 'o', name: 'Practice' }],
  org_staff: [{ id: 's', org_id: 'o', user_id: 'u', status: 'active', created_at: at(0) }],
  family_links: families.map((f, i) => ({ id: `l${String(i).padStart(4, '0')}`, family_id: f, org_id: 'o', status: 'active', created_at: at(0) })),
});

test('round 17 H: a practice with more than 1000 care messages reads them all, the newest included, with none twice', async () => {
  const families = Array.from({ length: 60 }, (_, i) => `fam${i}`);
  const care_messages: Row[] = [];
  for (let i = 0; i < 1020; i++) care_messages.push({ id: `m${String(i).padStart(4, '0')}`, family_id: families[i % 60], org_id: 'o', sender_member_id: 'mem', text: `t${i}`, at: at(i) });
  const { sb } = cappedClient({ ...practiceTables(families), care_messages });
  const pro = await loadPractice(sb, membership, 'u', { assistant: [] });
  assert.equal(pro.cases.length, 60);
  const ids = pro.messages.map((m: any) => m.id);
  assert.equal(ids.length, 1020);
  assert.equal(new Set(ids).size, 1020);
  assert.equal(ids.at(-1), 'm1019', 'the newest, still in order');
});

test('round 17 H: rows that tie on the read\'s own order are neither repeated nor skipped across pages', async () => {
  // 2,500 messages at the same moment: only the id tiebreak gives the pages a total order.
  const care_messages = Array.from({ length: 2500 }, (_, i) => ({ id: `m${String((i * 7919) % 2500).padStart(4, '0')}`, family_id: 'fam0', org_id: 'o', sender_member_id: 'mem', text: 't', at: at(0) }));
  const { sb, requests } = cappedClient({ ...practiceTables(['fam0']), care_messages });
  const pro = await loadPractice(sb, membership, 'u', { assistant: [] });
  assert.equal(new Set(pro.messages.map((m: any) => m.id)).size, 2500);
  const pages = requests.filter((r) => r.table === 'care_messages' && r.inIds === 0);
  assert.equal(pages.length, 3);
  assert.equal(pages[0].after, undefined);
  assert.ok(pages.slice(1).every((r) => /^at\.gt\."[^"]+",and\(at\.eq\."[^"]+",id\.gt\."m\d{4}"\)$/.test(r.after!)), String(pages[1].after));
  assert.ok(pages.every((r) => r.orders.join() === 'at,id'));
});

test('round 17 H: a family with more than 1000 dose logs reads today\'s', async () => {
  const dose_logs: Row[] = [];
  for (let d = 0; d < 170; d++) for (let m = 0; m < 3; m++) for (const time of ['08:00', '20:00']) {
    dose_logs.push({ id: `d${dose_logs.length}`, family_id: 'f', med_id: `med${m}`, day: `2026-${String(Math.floor(d / 28) + 1).padStart(2, '0')}-${String((d % 28) + 1).padStart(2, '0')}`, time, taken_at: at(d * 24) });
  }
  const last = dose_logs[dose_logs.length - 1];
  const { sb } = cappedClient({
    families: [{ id: 'f', name: 'F', invite_code: 'X' }],
    family_members: [{ id: 'mem', family_id: 'f', user_id: 'u', name: 'A', role: 'parent', status: 'active', created_at: at(0) }],
    dose_logs,
  });
  const s = await sync.loadFamily(sb, 'f', 'u', local, { care: false });
  assert.equal(s.doseLogs.length, 1020);
  assert.ok(s.doseLogs.some((l: any) => l.medId === last.med_id && l.day === last.day && l.time === last.time));
});

test('round 17 H: a short list reads in one request and keeps the server\'s order, as before', async () => {
  const wins = Array.from({ length: 5 }, (_, i) => ({ id: `w${9 - i}`, family_id: 'f', member_id: 'mem', text: `${i}`, at: at(i) }));
  const { sb, requests } = cappedClient({ families: [{ id: 'f', name: 'F', invite_code: 'X' }], wins });
  const s = await sync.loadFamily(sb, 'f', 'u', local, { care: false });
  assert.deepEqual(s.wins.map((w: any) => w.id), ['w9', 'w8', 'w7', 'w6', 'w5']);
  assert.deepEqual(requests.filter((r) => r.table === 'wins').map((r) => [r.after, r.orders.join()]), [[undefined, '']]);
});

test('round 17 H: a page that fails fails the whole read; part of the rows is never shown as all of them', async () => {
  const check_ins = Array.from({ length: 1500 }, (_, i) => ({ id: `c${String(i).padStart(4, '0')}`, family_id: 'f', member_id: 'mem', day: '2026-10-01', mood: 3 }));
  const { sb } = cappedClient({ families: [{ id: 'f', name: 'F', invite_code: 'X' }], check_ins }, { failPage: { table: 'check_ins', page: 1 } });
  await assert.rejects(sync.loadFamily(sb, 'f', 'u', local, { care: false }), (e: any) => e.message === 'Network request failed');
});

test('round 17 H: a large caseload\'s history reads go 100 families at a time, merged in order', async () => {
  const families = Array.from({ length: 250 }, (_, i) => `fam${String(i).padStart(3, '0')}`);
  // Earlier practices' messages for these families, newest for the first family.
  const care_messages = families.map((f, i) => ({ id: `h${i}`, family_id: f, org_id: 'other', sender_member_id: 'mem', text: 't', at: at(1000 - i) }));
  const { sb, requests } = cappedClient({ ...practiceTables(families), care_messages });
  const pro = await loadPractice(sb, membership, 'u', { assistant: [] });
  const chunks = requests.filter((r) => r.table === 'care_messages' && r.inIds > 0).map((r) => r.inIds);
  assert.deepEqual(chunks, [100, 100, 50]);
  const times = pro.history.messages.map((m: any) => m.at);
  assert.equal(times.length, 250);
  assert.deepEqual(times, [...times].sort(), 'oldest first across chunks');
});

// Round 18: another phone saves or deletes between two pages.
test('round 18 L: a row saved between two pages is not read twice, and none is skipped', async () => {
  const chat_messages = Array.from({ length: 1500 }, (_, i) => ({ id: `c${String(i * 2 + 1).padStart(5, '0')}`, family_id: 'f', member_id: 'mem', text: `m${i}`, at: at(i) }));
  // Once the second chat page is about to go out, a new message lands whose (random) id sorts before every other: with
  // offset paging the last row of the first page would come again.
  let landed = false;
  const { sb } = cappedClient({ families: [{ id: 'f', name: 'F', invite_code: 'X' }], chat_messages }, {
    between: () => { if (!landed && chat_messages.length === 1500 && sbPages() >= 3) { chat_messages.push({ id: 'c00000', family_id: 'f', member_id: 'mem', text: 'new', at: at(2000) }); landed = true; } },
  });
  let pagesSeen = 0;
  const sbPages = () => pagesSeen;
  const from = sb.from;
  sb.from = (t: string) => { if (t === 'chat_messages') pagesSeen++; return from(t); };
  const s = await sync.loadFamily(sb, 'f', 'u', local, { care: false });
  const ids = s.chat.map((m: any) => m.id);
  assert.ok(landed);
  assert.equal(ids.length, new Set(ids).size, 'none twice');
  assert.ok(chat_messages.filter((m) => m.id !== 'c00000').every((m) => ids.includes(m.id)), 'none skipped');
});

test('round 18 L: a row deleted between two pages does not make another one go missing', async () => {
  const dose_logs = Array.from({ length: 1500 }, (_, i) => ({ id: `d${String(i).padStart(5, '0')}`, family_id: 'f', med_id: 'med', day: `day${i}`, time: '08:00', taken_at: at(i) }));
  let pagesSeen = 0;
  let removed: Row | undefined;
  const { sb } = cappedClient({ families: [{ id: 'f', name: 'F', invite_code: 'X' }], dose_logs }, {
    between: () => { if (!removed && pagesSeen >= 3) removed = dose_logs.splice(10, 1)[0]; },
  });
  const from = sb.from;
  sb.from = (t: string) => { if (t === 'dose_logs') pagesSeen++; return from(t); };
  const s = await sync.loadFamily(sb, 'f', 'u', local, { care: false });
  assert.ok(removed);
  const days = new Set(s.doseLogs.map((l: any) => l.day));
  assert.deepEqual(dose_logs.filter((r) => !days.has(r.day)), [], 'every dose still on the server is read');
});
