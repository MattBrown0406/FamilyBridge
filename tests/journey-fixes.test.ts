// Round 2 (December 2): whole journeys across screens, where the bugs were in the hand-offs between features.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { miniReact, nodes, texts } from './helpers/miniReact';
import { loadModule } from './helpers/module';
import { sharedPause } from './helpers/shared-pause';

type Row = Record<string, any>;
const json = (p: string) => JSON.parse(readFileSync(p, 'utf8'));

/* ---------- 1. Joined in Easy view, then left: not "your request wasn't approved" ---------- */

function home(mode: string, easy: boolean) {
  let forgot = 0;
  const names = () => new Proxy({}, { get: (_o, k) => (k === '__esModule' ? true : String(k)) });
  const base: Row = {
    'react/jsx-runtime': { jsx: (type: any, props: any) => ({ type, props }), jsxs: (type: any, props: any) => ({ type, props }), Fragment: 'F' },
    'react-native': { StyleSheet: { create: (s: any) => s } },
    react: { useEffect: (fn: () => void) => { fn(); } },
    '@/components/EasyView': { useEasyView: () => ({ on: easy }) }, '@/components/EasyHome': { EasyHome: 'EasyHome' },
    '@/store/FamilyStore': { useFamily: () => ({ mode }) },
    '@/lib/pendingRequest': { forgetPendingRequest: async () => { forgot++; } },
  };
  const mod = loadModule('app/(tabs)/index.tsx', new Proxy(base, { has: () => true, get: (o, k) => (k in o ? o[k as string] : names()) }));
  const shown = mod.default();
  return { forgot: () => forgot, shown, Today: mod.Today };
}

test('the "waiting to join" mark is cleared once the person is in the family, in Easy view too (Today never mounts there)', () => {
  const easy = home('synced', true);
  assert.equal(easy.shown.type, 'EasyHome');
  assert.equal(easy.forgot(), 1, 'Easy view: cleared by Home itself');
  const full = home('synced', false);
  assert.equal(full.shown.type, full.Today);
  assert.equal(full.forgot(), 1, 'the full app: cleared once, as before');
  // Not in the demo (a real request may still be waiting behind it).
  assert.equal(home('demo', true).forgot(), 0);
  // It is Home's now, not Today's: one place, before the Easy view branch.
  const src = readFileSync('app/(tabs)/index.tsx', 'utf8');
  assert.equal(src.match(/forgetPendingRequest\(\)/g)?.length, 1);
  assert.match(src, /export default function Home\(\) \{[\s\S]{0,700}if \(mode === 'synced'\) void forgetPendingRequest\(\);[\s\S]{0,80}return useEasyView\(\)\.on \? <EasyHome \/> : <Today \/>;/);
  // What onboarding would otherwise have said to someone who left a family they were approved into.
  assert.match(json('src/locales/en/auth.json').onboarding.requestEnded, /wasn't approved/);
});

test('Easy Home says when the practice\'s plan (and Family Plus with it) ended, as Today does', () => {
  const easy = readFileSync('src/components/EasyHome.tsx', 'utf8');
  assert.match(easy, /import \{ FamilyPlanEnded \} from '@\/components\/plan\/PlanNotices';/);
  assert.match(easy, /<AuthorizationPrompt \/>[\s\S]{0,260}<FamilyPlanEnded state=\{state\} isRecovery=\{me\.role === 'recovery'\} \/>/);
  assert.match(readFileSync('app/(tabs)/index.tsx', 'utf8'), /<FamilyPlanEnded state=\{state\} isRecovery=\{me\.role === 'recovery'\} \/>/);
});

/* ---------- 3. A parent's decision on a receipt reaches the person whose receipt it is ---------- */

function db(tables: Record<string, Row[]>, user: { id: string }, claims: string[]) {
  const from = (t: string) => {
    const f: ((r: Row) => boolean)[] = []; let one = false;
    const run = () => { const m = (tables[t] ?? []).filter((r) => f.every((fn) => fn(r))); return { data: one ? m[0] ?? null : m, error: null }; };
    const q: any = { select: () => q, order: () => q, limit: () => q, not: () => q, neq: () => q,
      eq: (c: string, v: unknown) => (f.push((r) => r[c] === v), q),
      in: (c: string, vs: unknown[]) => (f.push((r) => vs.includes(r[c])), q),
      maybeSingle: () => ((one = true), q), single: () => ((one = true), q), then: (res: any) => res(run()) };
    return q;
  };
  const rpc = async (name: string, args: Row) => {
    if (name !== 'claim_push') return { data: true, error: null };
    const key = `${args.p_event}|${args.p_key}`;
    if (claims.includes(key)) return { data: false, error: null };
    claims.push(key);
    return { data: true, error: null };
  };
  return { from, rpc, auth: { getUser: async () => ({ data: { user } }), admin: { getUserById: async () => ({ data: { user: { email: 'x@example.com' } } }) } } };
}
function notifyFn(tables: Record<string, Row[]>) {
  const sent: Row[] = [];
  const claims: string[] = [];
  const user = { id: 'u-mom' };
  const fetch = async (_u: string, init: any) => { const msgs = JSON.parse(init.body); sent.push(...msgs); return { ok: true, status: 200, json: async () => ({ data: msgs.map(() => ({ status: 'ok' })) }) }; };
  let handler: any;
  const env: Row = { SUPABASE_URL: 'http://x', SUPABASE_SERVICE_ROLE_KEY: 'k', SUPABASE_ANON_KEY: 'a', INTERNAL_HOOK_SECRET: 'sec' };
  const push = loadModule('supabase/functions/_shared/push.ts', {}, { fetch });
  loadModule('supabase/functions/notify/index.ts', {
    'npm:@supabase/supabase-js@2': { createClient: () => db(tables, user, claims) },
    '../_shared/email.ts': { esc: (s: string) => s, sendEmail: async () => ({ ok: true }), sendEach: async () => ({ sent: 0, failed: 0 }) },
    '../_shared/pause.ts': sharedPause(), '../_shared/push.ts': push,
  }, { Deno: { serve: (h: any) => (handler = h), env: { get: (k: string) => env[k] } }, fetch });
  const call = async (id: string) => {
    const r: Response = await handler(new Request('http://x/notify', { method: 'POST', headers: { Authorization: 'Bearer x' }, body: JSON.stringify({ event: 'finance_receipt_decision', id }) }));
    return { status: r.status, body: await r.json() };
  };
  return { sent, user, call, claims };
}
const members = [
  { id: 'mom', family_id: 'f1', user_id: 'u-mom', name: 'Dana', role: 'parent', status: 'active' },
  { id: 'dad', family_id: 'f1', user_id: 'u-dad', name: 'Mike', role: 'spouse', status: 'active' },
  { id: 'jo', family_id: 'f1', user_id: 'u-jo', name: 'Jordan', role: 'recovery', status: 'active' },
  { id: 'sam', family_id: 'f1', user_id: 'u-sam', name: 'Sam', role: 'sibling', status: 'active' },
  { id: 'gran', family_id: 'f1', user_id: null, name: 'Rosa', role: 'grandparent', status: 'active' },
];
const tokens = [
  { user_id: 'u-mom', token: 'T-mom', locale: 'en' }, { user_id: 'u-dad', token: 'T-dad', locale: 'en' },
  { user_id: 'u-jo', token: 'T-jo', locale: 'en' }, { user_id: 'u-jo', token: 'T-jo-es', locale: 'es' }, { user_id: 'u-sam', token: 'T-sam', locale: 'en' },
];
const request = (o: Row = {}): Row => ({ id: 'r1', family_id: 'f1', requester_id: 'jo', logged_by: 'jo', amount: 61.25, purpose: 'gas for the week', status: 'approved', receipt_path: 'f1/r1-1.jpg', ...o });

test('notify: accept, a new photo and unlock each tell the requester alone, in their language, with nothing private on the lock screen', async () => {
  const cases: [Row, RegExp, RegExp][] = [
    [{ receipt_accepted_at: '2026-12-02T10:00:00Z', receipt_accepted_by: 'mom' }, /^Receipt accepted$/, /^Recibo aceptado$/],
    [{ receipt_retake_at: '2026-12-02T10:00:00Z', receipt_retake_by: 'mom' }, /^New photo needed$/, /^Hace falta otra foto$/],
    [{ receipt_waived_at: '2026-12-02T10:00:00Z', receipt_waived_by: 'mom' }, /^You can ask again$/, /^Ya puedes pedir de nuevo$/],
  ];
  for (const [state, en, es] of cases) {
    const h = notifyFn({ family_members: members, finance_requests: [request(state)], push_tokens: tokens });
    const out = await h.call('r1');
    assert.equal(out.status, 200);
    assert.deepEqual(h.sent.map((m) => m.to).sort(), ['T-jo', 'T-jo-es'], 'only the person whose receipt it is');
    assert.match(h.sent.find((m) => m.to === 'T-jo')!.title, en);
    assert.match(h.sent.find((m) => m.to === 'T-jo-es')!.title, es);
    for (const m of h.sent) {
      assert.deepEqual(m.data, { event: 'finance_receipt_decision', id: 'r1' });
      assert.doesNotMatch(`${m.title} ${m.body}`, /\$|61|gas|Dana|Jordan/, 'no amount, purpose or name on a lock screen');
    }
    // Spanish speaks to them as tú.
    assert.match(h.sent.find((m) => m.to === 'T-jo-es')!.body, /^(Tu recibo|Ya puedes)/);
    assert.doesNotMatch(h.sent.find((m) => m.to === 'T-jo-es')!.body, /\b(su recibo|usted|puede)\b/i);
  }
});

test('notify: once per decision; only the one who decided announces it; a later decision is announced again', async () => {
  const row = request({ receipt_retake_at: '2026-12-02T10:00:00Z', receipt_retake_by: 'mom' });
  const h = notifyFn({ family_members: members, finance_requests: [row], push_tokens: tokens });
  await h.call('r1');
  assert.equal(h.sent.length, 2);
  // Asked again (a retry, a second tap): nothing more.
  assert.deepEqual((await h.call('r1')).body, { sent: 0 });
  assert.equal(h.sent.length, 2);
  assert.deepEqual(h.claims, ['finance_receipt_decision|r1:retake:2026-12-02T10:00:00Z']);
  // A new photo came and she accepts it: that decision is announced too.
  Object.assign(row, { receipt_retake_at: null, receipt_retake_by: null, receipt_accepted_at: '2026-12-02T11:00:00Z', receipt_accepted_by: 'mom' });
  await h.call('r1');
  assert.equal(h.sent.length, 4);
  assert.match(h.sent[3].title, /Receipt accepted|Recibo aceptado/);
  // Someone who didn't decide (the other parent, the requester himself, a sibling) can't make the phone ring.
  for (const uid of ['u-dad', 'u-jo', 'u-sam']) {
    const other = notifyFn({ family_members: members, finance_requests: [request({ receipt_accepted_at: '2026-12-02T10:00:00Z', receipt_accepted_by: 'mom' })], push_tokens: tokens });
    other.user.id = uid;
    assert.deepEqual((await other.call('r1')).body, { sent: 0 }, uid);
    assert.equal(other.sent.length, 0, uid);
  }
  // Nothing decided, or a request that isn't approved: nothing.
  for (const r of [request(), request({ status: 'pending', receipt_accepted_at: 'x', receipt_accepted_by: 'mom' })]) {
    const none = notifyFn({ family_members: members, finance_requests: [r], push_tokens: tokens });
    assert.deepEqual((await none.call('r1')).body, { sent: 0 });
  }
  // Someone outside the family is refused.
  const outsider = notifyFn({ family_members: members, finance_requests: [request({ receipt_accepted_at: 'x', receipt_accepted_by: 'mom' })], push_tokens: tokens });
  outsider.user.id = 'u-nobody';
  assert.equal((await outsider.call('r1')).status, 403);
});

test('notify: a receipt logged for someone with no account tells whoever logged it; her own unlock tells nobody', async () => {
  const forGran = notifyFn({ family_members: members, finance_requests: [request({ requester_id: 'gran', logged_by: 'sam', receipt_accepted_at: '2026-12-02T10:00:00Z', receipt_accepted_by: 'mom' })], push_tokens: tokens });
  await forGran.call('r1');
  assert.deepEqual(forGran.sent.map((m) => m.to), ['T-sam']);
  // The person has left the family since: nobody is told (not whoever logged it either).
  const left = notifyFn({ family_members: members.map((m) => (m.id === 'jo' ? { ...m, left_at: '2026-12-01T00:00:00Z' } : m)), finance_requests: [request({ logged_by: 'sam', receipt_accepted_at: '2026-12-02T10:00:00Z', receipt_accepted_by: 'mom' })], push_tokens: tokens });
  assert.equal((await left.call('r1')).body.sent, 0);
  assert.equal(left.sent.length, 0);
  const own = notifyFn({ family_members: members, finance_requests: [request({ requester_id: 'mom', logged_by: 'mom', receipt_waived_at: '2026-12-02T10:00:00Z', receipt_waived_by: 'mom' })], push_tokens: tokens });
  assert.equal((await own.call('r1')).body.sent, 0);
  assert.equal(own.sent.length, 0);
});

// Round 3: someone removed while a receipt was owed who joined again is still locked by it (money_person_rows: the lock
// follows the person, through the account their old row had), but the word about a parent's decision went by member
// row, so they were never told. Their old row keeps no account (remove_member clears it; money_former_accounts keeps it).
test('notify: the person who left and joined again is told on the row they have now; someone who hasn\'t come back is not', async () => {
  const decided = { receipt_waived_at: '2026-12-02T10:00:00Z', receipt_waived_by: 'mom' };
  const gone = (id: string) => members.map((m) => (m.id === id ? { ...m, user_id: null, left_at: '2026-12-01T00:00:00Z' } : m));
  const again = (id: string, uid: string, o: Row = {}) => ({ id: `${id}2`, family_id: 'f1', user_id: uid, name: 'Back', role: 'recovery', status: 'active', ...o });
  const former = (id: string, uid: string) => [{ member_id: id, family_id: 'f1', user_id: uid }];

  // Jordan left owing the receipt and joined again: his phone hears he can ask again.
  const back = notifyFn({ family_members: [...gone('jo'), again('jo', 'u-jo')], money_former_accounts: former('jo', 'u-jo'), finance_requests: [request(decided)], push_tokens: tokens });
  assert.equal((await back.call('r1')).status, 200);
  assert.deepEqual(back.sent.map((m) => m.to).sort(), ['T-jo', 'T-jo-es'], 'the same person, on the row they have now');
  assert.match(back.sent.find((m) => m.to === 'T-jo')!.title, /^You can ask again$/);
  assert.deepEqual(back.claims, ['finance_receipt_decision|r1:unlocked:2026-12-02T10:00:00Z'], 'once per decision, as for anyone');
  assert.deepEqual((await back.call('r1')).body, { sent: 0 });

  // He left and hasn't come back; he asked again but isn't approved yet; he came back and left once more; the account
  // on record is somebody else's row; or his old row has no account on record at all: nobody is told.
  const nobody: [string, Row[], Row[]][] = [
    ['not back', gone('jo'), former('jo', 'u-jo')],
    ['waiting to be approved', [...gone('jo'), again('jo', 'u-jo', { status: 'pending' })], former('jo', 'u-jo')],
    ['back and gone again', [...gone('jo'), again('jo', 'u-jo', { left_at: '2026-12-02T00:00:00Z' })], former('jo', 'u-jo')],
    ['no account on record', [...gone('jo'), again('jo', 'u-jo')], []],
    ['another member\'s record', [...gone('jo'), again('jo', 'u-jo')], former('sam', 'u-jo')],
  ];
  for (const [what, fam, kept] of nobody) {
    const h = notifyFn({ family_members: fam, money_former_accounts: kept, finance_requests: [request(decided)], push_tokens: tokens });
    assert.equal((await h.call('r1')).body.sent, 0, what);
    assert.equal(h.sent.length, 0, what);
  }

  // The one who decided is never told, also when the request is on her own earlier row (her own unlock).
  const own = notifyFn({ family_members: [...gone('mom'), { ...again('mom', 'u-mom', { role: 'parent' }) }], money_former_accounts: former('mom', 'u-mom'),
    finance_requests: [request({ requester_id: 'mom', logged_by: 'mom', receipt_waived_at: '2026-12-02T10:00:00Z', receipt_waived_by: 'mom2' })], push_tokens: tokens });
  const answer = await own.call('r1');
  assert.equal(answer.status, 200);
  assert.equal(answer.body.sent, 0);
  assert.equal(own.claims.length, 1, 'read as her decision (it got as far as the claim), with nobody to tell');
  assert.equal(own.sent.length, 0);

  // Logged for someone with no account by a sibling who left and joined again: the sender's lock follows her too.
  const sender = notifyFn({ family_members: [...gone('sam'), again('sam', 'u-sam', { role: 'sibling' })], money_former_accounts: former('sam', 'u-sam'),
    finance_requests: [request({ requester_id: 'gran', logged_by: 'sam', ...decided })], push_tokens: tokens });
  await sender.call('r1');
  assert.deepEqual(sender.sent.map((m) => m.to), ['T-sam']);
});

test('notify: a failed read of the account a left row had is an error to try again, never "nobody to tell" with the decision used up', async () => {
  const tables: Record<string, Row[]> = {
    family_members: [...members.map((m) => (m.id === 'jo' ? { ...m, user_id: null, left_at: '2026-12-01T00:00:00Z' } : m)), { id: 'jo2', family_id: 'f1', user_id: 'u-jo', name: 'Back', role: 'recovery', status: 'active' }],
    finance_requests: [request({ receipt_accepted_at: '2026-12-02T10:00:00Z', receipt_accepted_by: 'mom' })], push_tokens: tokens,
  };
  // The read fails once (a getter that throws stands in for the table being unreadable), then works.
  let fails = 1;
  Object.defineProperty(tables, 'money_former_accounts', { enumerable: true, get: () => { if (fails-- > 0) throw new Error('read failed'); return [{ member_id: 'jo', family_id: 'f1', user_id: 'u-jo' }]; } });
  const h = notifyFn(tables);
  const e = console.error;
  console.error = () => {};
  try {
    assert.ok((await h.call('r1')).status >= 500);
  } finally {
    console.error = e;
  }
  assert.deepEqual(h.claims, [], 'nothing claimed: the app\'s retry can still send it');
  assert.equal(h.sent.length, 0);
  assert.equal((await h.call('r1')).status, 200);
  assert.deepEqual(h.sent.map((m) => m.to).sort(), ['T-jo', 'T-jo-es']);
});

test('the decision push opens Money, and the app only asks for it after the server took the decision', () => {
  const { routeForNotification } = loadModule('src/lib/notificationRoute.ts', {});
  assert.equal(routeForNotification({ event: 'finance_receipt_decision', id: 'r1' }, { mode: 'family' }), '/tools/finances');
  assert.equal(routeForNotification({ event: 'finance_receipt_decision', id: 'r1' }, { mode: 'practice' }), null);
  assert.match(readFileSync('src/store/sync.ts', 'utf8'), /\| 'finance_receipt_decision'/);
  // An app ahead of the function (not redeployed yet) gets "unknown event" (400): final, never asked again.
  assert.match(readFileSync('supabase/functions/notify/index.ts', 'utf8'), /if \(!table\) return json\(\{ error: 'unknown event' \}, 400\);/);
  assert.match(readFileSync('src/lib/notify.ts', 'utf8'), /if \(ctx\.status < 500\) return 'done';/);
});

/* ---------- 4. Crisis words in a check-in are still Today's safety step the next morning ---------- */

test('a person\'s own check-in note from today or yesterday with crisis words is a safety step; never anyone else\'s note', () => {
  const { crisisInOwnCheckIn, nextStep, isCrisisStep } = loadModule('src/lib/nextStep.ts', {});
  const looks = (s: string) => /kill myself|overdos/i.test(s);
  const mine = (day: string, note?: string) => ({ memberId: 'mom', day, note });
  assert.equal(crisisInOwnCheckIn([mine('2026-12-01', 'I think he overdosed last night')], 'mom', '2026-12-02', '2026-12-01', looks), true, 'written last night, read this morning');
  assert.equal(crisisInOwnCheckIn([mine('2026-12-02', 'I want to kill myself')], 'mom', '2026-12-02', '2026-12-01', looks), true, 'today');
  assert.equal(crisisInOwnCheckIn([mine('2026-11-30', 'I think he overdosed')], 'mom', '2026-12-02', '2026-12-01', looks), false, 'two days ago: over');
  assert.equal(crisisInOwnCheckIn([mine('2026-12-02', 'a hard day'), mine('2026-12-01')], 'mom', '2026-12-02', '2026-12-01', looks), false, 'no such words, or no note');
  assert.equal(crisisInOwnCheckIn([{ memberId: 'dad', day: '2026-12-02', note: 'I think he overdosed' }], 'mom', '2026-12-02', '2026-12-01', looks), false, 'someone else\'s note is never read');
  // And it leads Today: the safety step, which can't be put aside.
  const step = nextStep({ role: 'parent', stage: 'active', helper: true, canManage: true, todos: [{ key: 'checkin', kind: 'checkIn', href: '/tools/check-in' }], crisisWords: true, skip: ['crisisWords'] });
  assert.equal(step.kind, 'crisisWords');
  assert.equal(step.href, '/tools/crisis');
  assert.ok(isCrisisStep(step));
  const focus = readFileSync('src/components/today/TodayFocus.tsx', 'utf8');
  assert.match(focus, /crisisInOwnCheckIn\(state\.checkIns \?\? \[\], me\.id, today, dayKey\(addDays\(new Date\(now\), -1\)\), looksLikeCrisis\)/);
});

/* ---------- 6. Plan a talk, How did it go? and Check my reply are the helpers' ---------- */

function talkScreen(file: string, role: string) {
  const { react, jsx, render } = miniReact();
  const t = (k: string) => k;
  const me = { id: 'me', name: 'Me', role };
  const state = { familyId: 'f1', members: [me, { id: 'jo', name: 'Jordan', role: 'recovery' }] };
  const names = () => new Proxy({}, { get: (_o, k) => (k === '__esModule' ? true : String(k)) });
  const base: Row = {
    react: { ...react, useFocusEffect: () => {} }, 'react/jsx-runtime': { jsx, jsxs: jsx, Fragment: 'F' },
    'react-i18next': { useTranslation: () => ({ t }) }, 'react-native': { View: 'View', Platform: { OS: 'ios' } },
    'expo-router': { Stack: { Screen: 'StackScreen' }, router: { dismissTo: () => {}, push: () => {} }, useFocusEffect: () => {} },
    '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }),
    '@/lib/scores': { familyMembers: (s: Row) => s.members }, '@/lib/labels': { memberRelation: () => 'relation' },
    '@/lib/limits': { limitTyped: (_a: string, b: string) => b },
    '@/lib/talk': { armAutoSend: (q: string) => q, planQuestion: () => 'q', replyQuestion: () => 'q', debriefQuestion: () => 'q', saveTalkPlan: async () => {}, readTalkPlan: async () => null, TALK_GOALS: ['boundary'] },
    '@/lib/crisisCheck': { useCrisisCheck: () => () => {} }, '@/lib/coach': { looksLikeCrisis: () => false },
    'expo-speech-recognition': { useSpeechRecognitionEvent: () => {}, ExpoSpeechRecognitionModule: { stop: () => {}, abort: () => {} } },
    '@/store/FamilyStore': { useFamily: () => ({ state, me, mode: 'synced', session: { user: { id: 'u' } }, update: () => {} }) },
    '@/theme': { colors: names(), space: (n: number) => n },
  };
  const mod = loadModule(file, new Proxy(base, { has: () => true, get: (o, k) => (k in o ? o[k as string] : names()) }));
  return render(() => jsx(mod.default, {}));
}

test('the person in recovery who opens a helper\'s talk tool by its address gets the "for your family" note; a helper gets the tool', () => {
  for (const [file, title] of [['app/tools/talk-plan.tsx', 'plan.title'], ['app/tools/talk-debrief.tsx', 'debrief.title'], ['app/tools/reply-check.tsx', 'reply.title']] as const) {
    const refused = talkScreen(file, 'recovery');
    const empty = nodes(refused).find((n) => n.type === 'Empty');
    assert.ok(empty, `${file}: the note`);
    assert.deepEqual([empty.props.title, empty.props.body], ['forHelpers.title', 'forHelpers.body']);
    assert.equal(nodes(refused).find((n) => n.type === 'StackScreen')?.props.options.title, title);
    assert.equal(nodes(refused).filter((n) => n.type === 'Field' || n.type === 'Button' || n.type === 'Chips').length, 0, `${file}: nothing to fill in`);
    const helper = talkScreen(file, 'parent');
    assert.equal(nodes(helper).find((n) => n.type === 'Empty'), undefined, `${file}: a helper sees the tool`);
    assert.ok(nodes(helper).some((n) => n.type === 'Field'), `${file}: with its fields`);
  }
  for (const lang of ['en', 'es']) {
    const talk = json(`src/locales/${lang}/talk.json`);
    assert.ok(talk.forHelpers.title && talk.forHelpers.body, lang);
  }
  // Spanish speaks to them as tú.
  assert.match(json('src/locales/es/talk.json').forHelpers.body, /Tú puedes/);
  assert.equal(texts(talkScreen('app/tools/talk-plan.tsx', 'recovery')).join(' ').includes('plan.intro'), false);
});
