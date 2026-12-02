import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import * as careMap from '../src/store/careMap';
import { loadModule, tick } from './helpers/module';

// Deep audit of the professional side (December 2): the access log read per practice, the directory kept to the
// family's helpers, a request's message checked before it is sent, and the migration's rules as the app relies on them.
// (The Chat tab's one-family read: pro-one-family-read.test.ts. A handoff's starting switches: handoff-existing-link.test.ts.
// The database's side: supabase/tests/pro-fixes/pro_fixes.test.sql.)

const json = (p: string) => JSON.parse(readFileSync(p, 'utf8'));
const el = (type: any, props: any) => ({ type, props });
const all = (n: any): any[] => (!n || typeof n !== 'object' ? [] : Array.isArray(n) ? n.flatMap(all) : [n, ...all(n.props?.children)]);

/* ---------- the family's access log, practice by practice ---------- */

const sync = loadModule('src/store/sync.ts', { '@/lib/dates': { dayKey: () => '2026-12-02' }, '@/store/careMap': careMap });

test('the access log is read for each practice the family is connected with, so one busy practice cannot push out another', async () => {
  const at = (n: number) => new Date(Date.UTC(2026, 11, 1, 0, n)).toISOString();
  // Practice A opened the file 80 times since practice B last did; C's care has ended.
  const rows = [
    ...Array.from({ length: 80 }, (_, i) => ({ id: `a${i}`, family_id: 'f', org_id: 'A', staff_id: 'sa', action: 'viewed_chat', at: at(100 + i) })),
    { id: 'b1', family_id: 'f', org_id: 'B', staff_id: 'sb', action: 'viewed_overview', at: at(5) },
    { id: 'c1', family_id: 'f', org_id: 'C', staff_id: 'sc', action: 'viewed', at: at(1) },
  ];
  const links = [
    { id: 'la', family_id: 'f', org_id: 'A', status: 'active', scopes: {}, kind: 'ongoing', created_at: at(0) },
    { id: 'lb', family_id: 'f', org_id: 'B', status: 'active', scopes: {}, kind: 'ongoing', created_at: at(0) },
    { id: 'lc', family_id: 'f', org_id: 'C', status: 'revoked', scopes: {}, kind: 'ongoing', created_at: at(0) },
  ];
  const asked: { org?: string; limit?: number }[] = [];
  const from = (table: string) => {
    const q: { eq: Record<string, unknown>; limit?: number; desc?: boolean } = { eq: {} };
    const chain: any = {
      select: () => chain, in: () => chain, range: () => chain,
      eq: (k: string, v: unknown) => { q.eq[k] = v; return chain; },
      order: (_c: string, o?: { ascending?: boolean }) => { q.desc = o?.ascending === false; return chain; },
      limit: (n: number) => { q.limit = n; return chain; },
      then: (a: any, b: any) => tick().then(() => {
        if (table === 'family_links') return { data: links, error: null };
        if (table !== 'access_log') return { data: [], error: null };
        asked.push({ org: q.eq.org_id as string | undefined, limit: q.limit });
        const mine = rows.filter((r) => r.family_id === q.eq.family_id && (!q.eq.org_id || r.org_id === q.eq.org_id)).sort((x, y) => y.at.localeCompare(x.at));
        return { data: mine.slice(0, q.limit ?? mine.length), error: null };
      }).then(a, b),
    };
    return chain;
  };
  const care = await sync.loadCare({ from, rpc: () => from('rpc') }, 'f');
  assert.deepEqual(asked.map((a) => a.org).sort(), ['A', 'B'], 'one read for each practice connected now (not the ended one)');
  assert.ok(asked.every((a) => a.limit === sync.ACCESS_PER_PRACTICE));
  const byOrg = (org: string) => care.access.filter((a: { orgId: string }) => a.orgId === org);
  assert.equal(byOrg('B').length, 1, "practice B's entry is there, however busy practice A was");
  assert.equal(byOrg('A').length, sync.ACCESS_PER_PRACTICE);
  assert.ok(sync.ACCESS_PER_PRACTICE >= 15, "a practice's page shows its newest 15");
  assert.deepEqual(care.access.map((a: { at: string }) => a.at), [...care.access.map((a: { at: string }) => a.at)].sort().reverse(), 'newest first');
});

test('a failed access-log read fails the care read (never shown as "no one has opened your file")', async () => {
  const from = (table: string) => {
    const chain: any = {
      select: () => chain, in: () => chain, range: () => chain, eq: () => chain, order: () => chain, limit: () => chain,
      then: (a: any, b: any) => tick().then(() => table === 'family_links'
        ? { data: [{ id: 'l', family_id: 'f', org_id: 'A', status: 'active', scopes: {}, kind: 'ongoing', created_at: '2026-12-01T00:00:00Z' }], error: null }
        : table === 'access_log' ? { data: null, error: { message: 'boom' } } : { data: [], error: null }).then(a, b),
    };
    return chain;
  };
  await assert.rejects(sync.loadCare({ from }, 'f'), (e: { message?: string }) => e.message === 'boom');
});

/* ---------- the directory is for the family's helpers ---------- */

const stub = new Proxy({}, { get: (_o, k) => (k === '__esModule' ? false : String(k)) });
const moderation = loadModule('src/lib/moderation.ts', {});
function findScreen(me: unknown) {
  return loadModule('app/tools/find-professional.tsx', {
    '@expo/vector-icons': { Ionicons: 'I' }, 'expo-router': { Stack: { Screen: 'S' }, router: { push() {} }, useFocusEffect() {} },
    react: { useCallback: (f: any) => f, useRef: (v: any) => ({ current: v }), useState: (v: any) => [typeof v === 'function' ? v() : v, () => {}] },
    'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' }, 'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) },
    'react-native': { Pressable: 'P', View: 'V' }, '@/components/callNumber': { callNumber() {} }, '@/components/ConfirmButton': { ConfirmButton: 'CB' },
    '@/components/ui': stub, '@/components/useBusy': { useBusy: () => ({ busy: false, guard: (f: any) => f() }) }, '@/lib/dates': { fmtWhen: () => '' },
    '@/lib/directory': loadModule('src/lib/directory.ts', { '@/i18n': { __esModule: true, default: { t: (k: string) => k } }, '@/lib/errors': { friendlyError: (m: string) => m }, '@/lib/supabase': { supabase: null } }),
    '@/lib/errors': { friendlyError: () => 'generic' }, '@/lib/moderation': moderation, '@/store/careMap': { isLinkLive: () => true },
    '@/store/FamilyStore': { useFamily: () => ({ me, state: { familyId: 'f' }, mode: 'synced' }) },
    '@/store/useCare': { useCare: () => ({ care: { links: [], orgs: [], staff: [] }, canDecide: false }) }, '@/theme': { colors: {}, radius: {}, space: () => 0 },
  });
}

test('Find a professional: only family helpers get the questions; a professional added to the family is told so up front', () => {
  const shows = (role: string) => {
    const tree = all(findScreen({ id: 'm', role }).default());
    return { intro: tree.filter((n) => n.type === 'Intro').map((n) => n.props.children), asks: tree.some((n) => n.props?.children === 'safety.question') };
  };
  for (const role of ['parent', 'partner', 'sibling', 'friend']) assert.equal(shows(role).asks, true, role);
  assert.deepEqual(shows('professional'), { intro: ['errors.helpersOnly'], asks: false });
  assert.deepEqual(shows('recovery'), { intro: ['recoveryRole'], asks: false });
  for (const l of ['en', 'es']) assert.ok(json(`src/locales/${l}/directory.json`).errors.helpersOnly, l);
});

test('Our Professionals: the directory entry is offered to family helpers only', () => {
  const entry = (role?: string) => {
    const slots: any[] = []; let at = 0;
    const react = {
      useState: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = typeof init === 'function' ? init() : init; return [slots[k], () => {}]; },
      useRef: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = { current: init }; return slots[k]; }, useEffect: () => {},
    };
    const { default: Screen } = loadModule('app/tools/professionals.tsx', {
      '@expo/vector-icons': { Ionicons: 'I' }, '@/store/careMap': { hasCareJourney: () => false, isLinkLive: () => true },
      'expo-router': { Stack: { Screen: 'S' }, router: {}, useLocalSearchParams: () => ({}) }, react, 'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' },
      'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) }, 'react-native': { Pressable: 'P', View: 'V' },
      '@/components/care/CareJourney': { CareJourney: 'CJ' }, '@/components/care/HandoffReview': { HandoffReview: 'HR' }, '@/components/care/ScopeToggles': { ScopeToggles: 'ST' },
      '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }), '@/lib/dates': { fmtWhen: () => '' }, '@/lib/handoffs': { familyPendingHandoffs: () => [] },
      '@/lib/pendingConnect': { clearPendingConnect: async () => {}, readPendingConnect: async () => null },
      '@/store/FamilyStore': { useFamily: () => ({ mode: 'synced', me: role ? { id: 'm', role } : undefined }) },
      '@/store/useCare': { useCare: () => ({ care: { links: [], orgs: [], staff: [], sessions: [], tasks: [], messages: [], handoffs: [] }, canDecide: false, defaultScopes: {}, previewOrg: async () => ({ org: null, error: null }), connect: async () => null }) },
      '@/theme': { colors: {}, radius: {}, space: () => 0 },
    });
    return all(Screen()).some((n) => n.props?.title === 'directory:entry.button');
  };
  for (const role of ['parent', 'partner', 'sibling', 'friend']) assert.equal(entry(role), true, role);
  assert.equal(entry('professional'), false, 'a professional the family added as a member');
  assert.equal(entry('recovery'), false, 'the person in recovery');
});

/* ---------- a request's message is checked before it is sent ---------- */

test('Find a professional: words the respect filter refuses are named under the message, before anything is sent', () => {
  const screen = findScreen({ id: 'm', role: 'parent' });
  assert.deepEqual(screen.flaggedInMessage('My son is using again and I am scared. Please call me.'), []);
  assert.deepEqual(screen.flaggedInMessage('His friends are all junkies.'), ['stigma']);
  assert.deepEqual(screen.flaggedInMessage('He is such an asshole when he drinks.'), ['profanity']);
  // Only what the server refuses stops it: a heated but allowed message (a nudge in the family chat) goes through.
  assert.equal(moderation.moderate('YOU NEVER LISTEN TO ME AT ALL').level, 'nudge');
  assert.deepEqual(screen.flaggedInMessage('YOU NEVER LISTEN TO ME AT ALL'), []);
  const src = readFileSync('app/tools/find-professional.tsx', 'utf8');
  assert.match(src, /const flagged = flaggedInMessage\(message\);\s+if \(flagged\.length\) return setSendErr\(t\('ask\.flagged', \{ reasons: [^\n]+\n\s+try \{\s+await sendRequest\(/, 'checked before the request is sent');
  for (const l of ['en', 'es']) {
    const d = json(`src/locales/${l}/directory.json`);
    assert.match(d.ask.flagged, /\{\{reasons\}\}/, l);
    for (const r of ['stigma', 'profanity', 'threat', 'insult']) assert.ok(json(`src/locales/${l}/moderation.json`).reasons[r], `${l} ${r}`);
  }
});

/* ---------- the migration, as the app relies on it ---------- */

/** The newest definition of a function: the last migration (in file order) that creates it. */
function newest(fn: string) {
  const files = readdirSync('supabase/migrations').filter((f) => f.endsWith('.sql')).sort();
  const made = `create or replace function public.${fn}(`;
  const hit = files.map((f) => ({ f, sql: readFileSync(`supabase/migrations/${f}`, 'utf8') })).filter((x) => x.sql.includes(made)).at(-1)!;
  const start = hit.sql.lastIndexOf(made);
  return { file: hit.f, body: hit.sql.slice(start, hit.sql.indexOf('$$', hit.sql.indexOf('$$', start) + 2)) };
}

test('reviews: care that has ended can be reviewed however long it lasted, once there was a session or a message, as the app and the refusal say', () => {
  const { body } = newest('reviewable_professionals');
  // Ended care is looked at however long it lasted…
  assert.match(body, /l\.status = 'active' and coalesce\(l\.connected_at, l\.created_at\) <= now\(\) - interval '14 days'\)\s+or l\.status = 'revoked'\)\)\s+or \(l\.kind = 'crisis' and l\.care_ended_at is not null\)/);
  // …but being the responsible person (filled in by itself for a one-person practice) counts only on two weeks of it;
  // a session the family attended or a message from the professional counts always.
  assert.match(body, /or \(l\.status = 'revoked' and l\.revoked_at - coalesce\(l\.connected_at, l\.created_at\) >= interval '14 days'\)\), false\) as two_weeks/);
  assert.match(body, /and \(\(l\.two_weeks and l\.lead_staff_id = s\.id\)\s+or exists \(select 1 from care_sessions c where c\.family_id = p_family and c\.staff_id = s\.id and c\.status = 'attended'\)\s+or exists \(select 1 from care_messages m where m\.family_id = p_family and m\.sender_staff_id = s\.id\)\s+or exists \(select 1 from chat_messages m where m\.family_id = p_family and m\.sender_staff_id = s\.id\)\)/);
  assert.doesNotMatch(body, /\n\s+and \(l\.lead_staff_id = s\.id/, 'never the responsible person alone');
  // The refusal says the rule, and begins as every build's error map expects.
  const refusal = newest('save_review');
  assert.equal(refusal.file, '20261202000100_pro_fixes.sql');
  const said = refusal.body.match(/raise exception '(you can review a professional[^']+)'/)![1];
  assert.equal(said, 'you can review a professional who has worked with your family for two weeks, or whose care has ended after a session or a message from them');
  const mapped = readFileSync('src/lib/errors.ts', 'utf8').match(/\[\/(you can review a professional[^/]+)\/i, 'directory:errors\.notEligible'\]/)![1];
  assert.match(said, new RegExp(mapped, 'i'));
  // The app's words promise no more than that, in both languages.
  assert.equal(json('src/locales/en/directory.json').errors.notEligible, 'You can review a professional who has worked with your family for two weeks, or one whose care has ended after a session or a message from them here.');
  assert.equal(json('src/locales/es/directory.json').errors.notEligible, 'Puedes calificar a un profesional que haya trabajado con tu familia durante dos semanas, o cuya atención haya terminado después de una sesión o de un mensaje suyo aquí.');
});

test('a handoff accepted without switches: the database falls back as the app starts them', () => {
  const { body } = newest('decide_handoff');
  assert.match(body, /and not \(coalesce\(l\.kind, 'ongoing'\) = 'ongoing' and org_plan_active\(l\.org_id\)\)/);
  // The same defaults as the app's (careMap DEFAULT_SCOPES).
  const defaults = JSON.parse(body.match(/'(\{"money":[^']+\})'::jsonb/)![1]);
  assert.deepEqual(defaults, careMap.DEFAULT_SCOPES);
});

test('intake answers are not held by the respect filter; the directory request and the practice\'s own text still are', () => {
  assert.doesNotMatch(newest('submit_intake').body, /chat_is_abusive/);
  assert.match(newest('save_intake_template').body, /chat_is_abusive\(coalesce\(p_agreement, ''\) \|\| ' ' \|\| coalesce\(p_policy, ''\)\)/);
  assert.match(newest('send_directory_request').body, /chat_is_abusive\(coalesce\(p_message, ''\)\)/);
});

test('the monthly directory email counts listings families can find or did, and the function reads the same columns', () => {
  const { body } = newest('pro_monthly_items');
  assert.match(body, /where c\.views > 0 or c\.families > 0 or listing_live\(c\.listing\)/);
  const fn = readFileSync('supabase/functions/pro-monthly/index.ts', 'utf8');
  for (const col of ['org_id', 'org_name', 'staff_id', 'staff_name', 'views', 'families', 'accepted']) {
    assert.match(body.split('language sql')[0], new RegExp(`\\b${col}\\b`), col);
    assert.match(fn, new RegExp(`\\b${col}\\b`), col);
  }
});
