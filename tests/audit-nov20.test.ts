// Audit of November 20: what was fixed, held in place.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { loadModule } from './helpers/module';

/* ---------- Reply time in the outcomes report pairs across months and counts a wait still going ---------- */
import * as signals from '../src/lib/signals';
const fam = (at: string): any => ({ id: at, orgId: 'o', text: 'q', familyId: 'f', at, senderStaffId: undefined });
const pro = (at: string): any => ({ id: `${at}-a`, orgId: 'o', text: 'a', familyId: 'f', at, senderStaffId: 's' });

test('reply waits: an answer in the next month still pairs with the question; an unanswered one waits until the end', () => {
  const thread = [fam('2026-10-20T10:00:00Z'), pro('2026-11-09T10:00:00Z'), fam('2026-11-10T10:00:00Z')];
  const waits = signals.replyWaits(thread, Date.parse('2026-11-11T10:00:00Z'));
  assert.deepEqual(waits.map((w: any) => [w.askedAt.slice(0, 10), Math.round(w.hours)]), [['2026-10-20', 480], ['2026-11-10', 24]]);
  // Without an end, an unanswered message isn't a wait yet.
  assert.equal(signals.replyWaits(thread).length, 1);
  // Two family messages in a row are one wait, from the first.
  const run = signals.replyWaits([fam('2026-11-01T00:00:00Z'), fam('2026-11-01T05:00:00Z'), pro('2026-11-01T10:00:00Z')]);
  assert.deepEqual(run.map((w: any) => w.hours), [10]);
});

/* ---------- One add per tap ---------- */
test('one add per tap: a second tap before the re-render does nothing; the next render takes taps again', () => {
  let effect: (() => void) | null = null;
  const ref = { current: false };
  const { useOncePerRender } = loadModule('src/components/useBusy.ts', { react: { useRef: () => ref, useState: (v: any) => [v, () => {}], useEffect: (f: () => void) => { effect = f; } } });
  const once = useOncePerRender();
  let added = 0;
  const add = once(() => { added++; });
  add(); add();
  assert.equal(added, 1);
  effect!(); // the re-render after the first add
  const again = useOncePerRender()(() => { added++; });
  again();
  assert.equal(added, 2);
});

/* ---------- Opening a private file on the web, and sharing where there is no share sheet ---------- */
function openLater(os: 'web' | 'ios', nav?: any, win?: any) {
  const opened: string[] = [];
  const g: any = globalThis as any;
  const keep = { window: g.window, navigator: g.navigator };
  const mod = loadModule('src/lib/openLater.ts', { 'react-native': { Platform: { OS: os }, Linking: { openURL: async (u: string) => { opened.push(u); } } } });
  return { mod, opened, set: () => { g.window = win; Object.defineProperty(globalThis, 'navigator', { value: nav, configurable: true }); }, restore: () => { g.window = keep.window; Object.defineProperty(globalThis, 'navigator', { value: keep.navigator, configurable: true }); } };
}

test('a private file on the web opens in a window made in the tap, sent to the link when it arrives', async () => {
  const w: any = { location: { href: '' }, closed: false, close() { this.closed = true; } };
  const o = openLater('web', undefined, { open: () => w });
  o.set();
  try {
    assert.equal(await o.mod.openWhenReady(Promise.resolve('https://files/x')), true);
    assert.equal(w.location.href, 'https://files/x');
    const w2: any = { location: { href: '' }, closed: false, close() { this.closed = true; } };
    (globalThis as any).window = { open: () => w2 };
    assert.equal(await o.mod.openWhenReady(Promise.resolve(null)), false);
    assert.equal(w2.closed, true);
  } finally {
    o.restore();
  }
});

test('on a phone the link opens as before', async () => {
  const o = openLater('ios');
  assert.equal(await o.mod.openWhenReady(Promise.resolve('https://files/y')), true);
  assert.deepEqual(o.opened, ['https://files/y']);
  assert.equal(await o.mod.openWhenReady(Promise.reject(new Error('x'))), false);
});

test('sharing a release in a browser with no share sheet copies it, and says so', async () => {
  let copied = '';
  const o = openLater('web', { clipboard: { writeText: async (t: string) => { copied = t; } } });
  o.set();
  try {
    assert.equal(await o.mod.shareText('release text', async () => {}), 'copied');
    assert.equal(copied, 'release text');
    Object.defineProperty(globalThis, 'navigator', { value: {}, configurable: true });
    assert.equal(await o.mod.shareText('release text', async () => {}), 'failed');
  } finally {
    o.restore();
  }
});

/* ---------- Live Coaching: the summary reads the whole conversation, a cue only the latest words ---------- */
function liveCoach() {
  let handler: (r: Request) => Promise<Response> = async () => new Response('none');
  const env: Record<string, string> = { SUPABASE_URL: 'https://x', SUPABASE_ANON_KEY: 'a', ANTHROPIC_API_KEY: 'k' };
  const sent: any[] = [];
  const queried: { table: string; filters: unknown[][] }[] = [];
  const from = (table: string) => {
    const entry = { table, filters: [] as unknown[][] };
    queried.push(entry);
    const rows = table === 'family_members' ? [{ family_id: 'fa' }, { family_id: 'fb' }] : [];
    const q: any = { then: (r: any) => r({ data: rows, error: null }) };
    for (const m of ['select', 'eq', 'in', 'neq', 'or', 'is', 'gt', 'order', 'limit']) q[m] = (...a: unknown[]) => { entry.filters.push([m, ...a]); return q; };
    return q;
  };
  const sb = { auth: { getUser: async () => ({ data: { user: { id: 'u1', user_metadata: { ai_consent_at: 'x' } } } }) }, rpc: async () => ({ data: true, error: null }), from };
  class Anthropic {
    static RateLimitError = class extends Error {}; static APIError = class {};
    messages = { create: async (req: any) => { sent.push(req); return { stop_reason: 'end_turn', content: [{ type: 'text', text: 'STATE: calm\nYou listened well.' }] }; } };
  }
  const plus = { freeLimitReached: () => new Response('x'), plusRequired: () => new Response('x'), refundFreeAi: async () => {}, useFreeAi: async () => ({ status: 'plus' }) };
  loadModule('supabase/functions/live-coach/index.ts', { 'npm:@anthropic-ai/sdk@0.137.0': { default: Anthropic, __esModule: true }, 'npm:@supabase/supabase-js@2': { createClient: () => sb }, '../_shared/plus.ts': plus }, { Deno: { env: { get: (k: string) => env[k] }, serve: (h: any) => { handler = h; } }, console: { ...console, error: () => {} } });
  const call = async (body: unknown) => (await handler(new Request('https://x', { method: 'POST', headers: { Authorization: 'Bearer t' }, body: JSON.stringify(body) }))).status;
  const prompt = () => JSON.stringify(sent[sent.length - 1]?.messages ?? '');
  return { call, prompt, queried };
}

test('live coaching: the summary is written from the start of a long conversation too; a cue from the latest words', async () => {
  const lc = liveCoach();
  const talk = `START-OF-TALK ${'we argued about money and it got loud. '.repeat(400)} calm at the end.`;
  assert.equal(await lc.call({ kind: 'debrief', transcript: talk }), 200);
  assert.match(lc.prompt(), /START-OF-TALK/);
  assert.equal(await lc.call({ kind: 'cue', transcript: talk }), 200);
  assert.doesNotMatch(lc.prompt(), /START-OF-TALK/);
});

test("live coaching and the coach use the open family's guidance only, when it is one of the caller's own", async () => {
  const lc = liveCoach();
  await lc.call({ kind: 'cue', transcript: 'hello', familyId: 'fb' });
  const links = lc.queried.filter((q) => q.table === 'family_links').pop()!;
  assert.deepEqual(links.filters.find((f) => f[0] === 'in'), ['in', 'family_id', ['fb']]);
  // Not one of theirs: all of their own, as before (never another family's).
  await lc.call({ kind: 'cue', transcript: 'hello', familyId: 'someone-else' });
  assert.deepEqual(lc.queried.filter((q) => q.table === 'family_links').pop()!.filters.find((f) => f[0] === 'in'), ['in', 'family_id', ['fa', 'fb']]);
  assert.match(readFileSync('supabase/functions/coach/index.ts', 'utf8'), /ownFamilies\.includes\(body\.familyId\) \? \[body\.familyId\] : ownFamilies/);
});

/* ---------- Helpers-only material stays helpers-only ---------- */
test("a family-program question added to the meeting agenda is for helpers only", () => {
  assert.match(readFileSync('app/tools/lesson/[key].tsx', 'utf8'), /source: 'lesson', helpersOnly: true/);
});

test('the person who ran a Family Insights read is not sent its heads-up', () => {
  const src = readFileSync('supabase/functions/insights/index.ts', 'utf8');
  assert.match(src, /m\.user_id && m\.user_id !== reader/);
  assert.match(src, /'manual', body\.language === 'es' \? 'es' : 'en', charge, u\.user\.id\)/);
});
