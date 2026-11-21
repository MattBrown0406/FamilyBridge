// Practices and families (November 20): the owner assigns the person responsible; a practice that pays for a family sees
// every family-wide area, and each person's own things under their own release. The database rules are checked on a
// local replica (see the migration); these hold the app's side in place.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { loadModule } from './helpers/module';

const careMap = { serverNowMs: (n = Date.now()) => n, isLinkLive: (l: any, now = Date.now()) => l.status === 'active' && (!l.expiresAt || Date.parse(l.expiresAt) > now) };
const lib = loadModule('src/lib/chatRelease.ts', { '@/store/careMap': careMap, '@/types': loadModule('src/types.ts', {}) });
const later = new Date(Date.now() + 864e5).toISOString();
const earlier = new Date(Date.now() - 4 * 864e5).toISOString(); // past the 3 days to renew
const lapsedYesterday = new Date(Date.now() - 864e5).toISOString();

test('a paid, current plan counts; none, lapsed or missing does not', () => {
  assert.equal(lib.orgPaid({ plan: 'solo', planUntil: later }), true);
  assert.equal(lib.orgPaid({ plan: 'none', planUntil: later }), false);
  assert.equal(lib.orgPaid({ plan: 'practice', planUntil: earlier }), false);
  // Lapsed yesterday: still within its 3 days to renew.
  assert.equal(lib.orgPaid({ plan: 'practice', planUntil: lapsedYesterday }), true);
  assert.ok(lib.planGraceEnds({ plan: 'practice', planUntil: lapsedYesterday }) > Date.now());
  assert.equal(lib.planEnded({ plan: 'practice', planUntil: earlier }), true);
  assert.equal(lib.planEnded({ plan: 'none', planUntil: earlier }), false);
  assert.equal(lib.orgPaid(undefined), false);
});

test('practice side: an ongoing live link to a paying practice is licensed, every area on, AI allowed; SOS and unpaid links unchanged', () => {
  const link: any = { id: 'l', orgId: 'o', status: 'active', kind: 'ongoing', aiAllowed: false, scopes: { chat: false, money: false } };
  const lic = lib.licensedLink(link, true);
  assert.equal(lic.licensed, true);
  assert.equal(lic.aiAllowed, true);
  assert.ok(Object.values(lic.scopes).every(Boolean) && Object.keys(lic.scopes).length === 8);
  assert.equal(lib.licensedLink(link, false), link);
  assert.equal(lib.licensedLink({ ...link, kind: 'crisis' }, true).licensed, undefined);
  assert.equal(lib.licensedLink({ ...link, status: 'revoked' }, true).licensed, undefined);
});

test('family side: every connected practice on a paid, current plan counts (two at once too); unpaid, ended and SOS do not', () => {
  const org = (id: string, plan: string, until: string, brandName?: string) => ({ id, name: `${id} Practice`, brandName, plan, planUntil: until });
  const state: any = {
    care: {
      links: [
        { orgId: 'a', status: 'active', kind: 'ongoing' }, { orgId: 'b', status: 'active' }, { orgId: 'c', status: 'active', kind: 'ongoing' },
        { orgId: 'd', status: 'revoked', kind: 'ongoing' }, { orgId: 'e', status: 'active', kind: 'crisis' },
      ],
      orgs: [org('a', 'solo', later, 'Hope'), org('b', 'practice', later), org('c', 'none', later), org('d', 'solo', later), org('e', 'solo', later)],
    },
  };
  assert.deepEqual(lib.licensedPractices(state).map((p: any) => [p.orgId, p.name]), [['a', 'Hope'], ['b', 'b Practice']]);
  assert.equal(lib.licensedPractice(state, 'b').orgId, 'b');
  assert.equal(lib.licensedPractice(state, 'c'), null);
  assert.equal(lib.licensedPractice({ care: { ...state.care, orgs: [org('a', 'solo', earlier)] } }, 'a'), null);
  assert.equal(lib.licensedPractice(undefined), null);
});

test("a release's answers: the standing one, what was shared when, and who said what", () => {
  const t = (d: number) => new Date(Date.UTC(2026, 10, d)).toISOString();
  const releases: any[] = [
    { id: '1', memberId: 'ann', orgId: 'o', answer: 'signed', answeredAt: t(1), endedAt: t(5) },
    { id: '2', memberId: 'ann', orgId: 'o', answer: 'declined', answeredAt: t(5) },
    { id: '3', memberId: 'rob', orgId: 'o', answer: 'signed', answeredAt: t(2) },
    { id: '4', memberId: 'rob', orgId: 'other', answer: 'declined', answeredAt: t(3) },
  ];
  assert.equal(lib.currentRelease(releases, 'ann', 'o').answer, 'declined');
  assert.equal(lib.currentRelease(releases, 'rob', 'o').answer, 'signed');
  assert.equal(lib.currentRelease(releases, 'hal', 'o'), undefined);
  // Written while it stood: shared; before signing or after taking it back: not.
  assert.equal(lib.releasedAt(releases, 'ann', 'o', t(3)), true);
  assert.equal(lib.releasedAt(releases, 'ann', 'o', t(6)), false);
  assert.equal(lib.releasedAt(releases, 'rob', 'o', t(1)), false);
  assert.equal(lib.releasedAt(releases, undefined, 'o', t(3)), false);
  const members: any[] = [
    { id: 'ann', name: 'Ann', userId: 'u1' }, { id: 'rob', name: 'Rob', userId: 'u2', status: 'active' }, { id: 'hal', name: 'Hal', userId: 'u3' },
    { id: 'kid', name: 'Kid (no app)' }, { id: 'gone', name: 'Gone', userId: 'u4', left: true },
  ];
  const s = lib.releaseStatus(members, releases, 'o');
  assert.deepEqual([s.shared, s.declined, s.waiting].map((x: any[]) => x.map((m) => m.name)), [['Rob'], ['Ann'], ['Hal']]);
  // The demo has no accounts at all: everyone in it has a say (seen in the browser: Dana's signature was missed).
  const demo = lib.releaseStatus([{ id: 'ann', name: 'Ann' }, { id: 'rob', name: 'Rob' }, { id: 'old', name: 'Old', left: true }], releases, 'o');
  assert.deepEqual([demo.shared, demo.declined, demo.waiting].map((x: any[]) => x.map((m) => m.name)), [['Rob'], ['Ann'], []]);
});

function useCareWith(mode: string, rpc: (n: string, a: any) => Promise<any>) {
  let state: any = { familyId: 'f1', currentMemberId: 'm1', chatReleases: [], care: { links: [], orgs: [], staff: [], tasks: [], messages: [], sessions: [], access: [] } };
  let refreshed = 0;
  const care = loadModule('src/store/useCare.ts', {
    react: { useCallback: (f: any) => f }, '@/i18n': { default: { t: (s: string) => s, language: 'es-US' }, __esModule: true }, '@/lib/errors': { friendlyError: (s: string) => `friendly:${s}` }, '@/lib/id': { uid: () => 'id' },
    '@/lib/scores': { canManageFamily: () => true }, '@/lib/supabase': { supabase: { rpc } }, '@/store/careMap': { DEFAULT_SCOPES: {}, isLinkLive: () => true, messageTo: (x: any) => x, serverNowMs: () => 0 },
    '@/lib/purchases': { buyCrisisSession: async () => false, getCrisisPackage: async () => null },
    '@/store/FamilyStore': { useFamily: () => ({ state, me: { id: 'm1' }, mode, update: (fn: any) => { state = fn(state); }, save: async () => null, refresh: async () => { refreshed++; }, poll: async () => {} }) },
  }).useCare();
  return { care, state: () => state, refreshed: () => refreshed };
}

test('answering the release: the RPC with its arguments (typed name only when signing), then a read; the demo keeps one standing answer', async () => {
  const calls: any[] = [];
  let u = useCareWith('synced', async (n, a) => { calls.push([n, a]); return { error: null }; });
  assert.equal(await u.care.answerChatRelease('o', 'signed', '  Ann Smith '), null);
  assert.equal(await u.care.answerChatRelease('o', 'declined', 'ignored'), null);
  assert.deepEqual(calls, [
    ['answer_chat_release', { p_family: 'f1', p_org: 'o', p_answer: 'signed', p_name: 'Ann Smith', p_version: 1, p_language: 'es' }],
    ['answer_chat_release', { p_family: 'f1', p_org: 'o', p_answer: 'declined', p_name: null, p_version: 1, p_language: 'es' }],
  ]);
  assert.equal(u.refreshed(), 2);
  u = useCareWith('synced', async () => ({ error: { message: 'type your name to sign' } }));
  assert.equal(await u.care.answerChatRelease('o', 'signed', ''), 'friendly:type your name to sign');
  assert.equal(u.refreshed(), 0);
  u = useCareWith('demo', async () => { throw new Error('the demo reaches no server'); });
  await u.care.answerChatRelease('o', 'signed', 'Ann');
  await u.care.answerChatRelease('o', 'declined');
  const rows = u.state().chatReleases;
  assert.deepEqual(rows.map((r: any) => [r.answer, !!r.endedAt, r.signedName]), [['signed', true, 'Ann'], ['declined', false, undefined]]);
});

test('reads: the family always reads its releases; a practice only for a family its plan covers', () => {
  const sync = readFileSync('src/store/sync.ts', 'utf8');
  assert.match(sync, /opts\.asPro && !opts\.licensed\s*\? Promise\.resolve\(\{ data: \[\], error: null \}\)/);
  assert.match(sync, /sponsorOrgId: opt\(plan\.sponsor_org_id\)/);
  const pro = readFileSync('src/store/proSync.ts', 'utf8');
  assert.match(pro, /\.map\(\(l\) => licensedLink\(l, paid\)\)/);
  assert.match(pro, /licensed: !!link\.licensed/);
});

test("practice screens: only the owner assigns who is responsible; one person is responsible alone; licensed documents and check-ins show", () => {
  const file = readFileSync('app/pro/family/[id].tsx', 'utf8');
  assert.match(file, /staff\.length <= 1 \? \(\s*<Small>\{t\('leadSolo'\)\}<\/Small>\s*\) : owner \? \(/);
  assert.match(file, /t\('leadOwnerOnly'\)/);
  assert.match(file, /checkins\.length \? \(/);
  assert.match(readFileSync('src/components/pro/ProDocuments.tsx', 'utf8'), /row\.c\.link\.licensed \|\| \(d\.sharePro && d\.audience !== 'mine'\)/);
});

test('the AI Assistant: a licensed family needs no separate AI permission, and gets the chat, notes, check-ins and documents', () => {
  const src = readFileSync('supabase/functions/pro-assistant/index.ts', 'utf8');
  assert.match(src, /paidLinks\.find\(\(l\) => l\.kind === 'ongoing'\) \?\? paidLinks\.find\(\(l\) => l\.ai_allowed === true\)/);
  assert.match(src, /const on = \(area: string\) => licensed \|\| scopeOn\(scopes\[area\]\)/);
  for (const table of ['chat_messages', 'conversation_logs', 'location_checkins', 'family_documents']) assert.match(src, new RegExp(`licensed \\? q\\('${table}'`));
});

test('the release form says every element in both languages, with the same placeholders', () => {
  const en = JSON.parse(readFileSync('src/locales/en/careTeam.json', 'utf8')).release;
  const es = JSON.parse(readFileSync('src/locales/es/careTeam.json', 'utf8')).release;
  assert.deepEqual(Object.keys(es).sort(), Object.keys(en).sort());
  const vars = (s: string) => (s.match(/\{\{\w+\}\}/g) ?? []).sort().join();
  for (const k of Object.keys(en)) assert.equal(vars(es[k]), vars(en[k]), k);
  // Who shares, who receives, what, why, when it ends, taking it back, it's a choice, and passing it on.
  assert.match(en.p1, /Who shares/); assert.match(en.p2, /Who receives/); assert.match(en.p3, /What is shared/);
  assert.match(en.p4, /Why/); assert.match(en.p5, /When it ends/); assert.match(en.p6, /take this release back/);
  assert.match(en.p7, /If I don't sign, I keep using FamilyBridge/); assert.match(en.p8, /may no longer protect/);
});
