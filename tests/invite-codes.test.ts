// Family invite, practice and staff codes (December 2 end-to-end run on 7.0): a code typed or pasted with a dash, a space
// in the middle or the period after it in a message was refused as "didn't match"; a join whose answer was lost said
// "Couldn't connect" while the person was already waiting for approval; the "didn't match" stayed on screen after the
// code was fixed; the share texts put a period right after the code; a link's areas missing from its saved switches
// showed "on" though the server treats them as off; and a full free practice was only found out after setup.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadModule } from './helpers/module';

const { cleanCode } = loadModule('src/lib/codes.ts', {});
const NET = 'TypeError: Failed to fetch';

test('cleanCode: the same code however it was typed or pasted', () => {
  for (const typed of ['AB12CD34', 'ab12cd34', ' ab12-cd34 ', 'AB12 CD34', 'AB12CD34.', '"AB12CD34",', 'ab12\tcd34\n']) assert.equal(cleanCode(typed), 'AB12CD34', typed);
  assert.equal(cleanCode(null), '');
  assert.equal(cleanCode(undefined), '');
});

/** familyOnboarding's join functions over a scripted server; `family`/`staff` are what this account's reads find. */
function onboarding(opts: { answer: { data: any; error: any }; family?: any; staff?: any; familyRead?: 'throw' }) {
  const rpcs: [string, any][] = [];
  const notified: any[] = [];
  const modes: string[] = [];
  let mode = 'noFamily';
  const sb = { rpc: async (fn: string, args: any) => (rpcs.push([fn, args]), opts.answer) };
  const mod = loadModule('src/store/familyOnboarding.ts', {
    '@/i18n': { __esModule: true, default: { t: (k: string) => k } },
    '@/data/familyData': { isNetworkFailure: (m?: string | null) => /failed to fetch|network request failed/i.test(m ?? '') },
    '@/data/familyStart': { saveStartPatch: async () => null, startFresh: () => false },
    '@/lib/dates': { dayKey: () => '2026-12-02' },
    '@/lib/errors': { alreadySetUp: (m?: string) => /already a member of a family|already on a practice team/i.test(m ?? ''), friendlyError: (m: string) => `friendly:${m}` },
    '@/lib/notify': { notifyFamily: (...a: any[]) => notified.push(a) },
    '@/lib/pendingConnect': { clearFreshFamily: async () => {} },
    '@/lib/usage': { track() {} },
    '@/store/proSync': { findMyStaff: async () => opts.staff ?? null },
    '@/store/sync': { findMyFamily: async () => { if (opts.familyRead === 'throw') throw new Error(NET); return opts.family ?? null; } },
  });
  const ctx = {
    sb, session: { user: { id: 'u1' } }, stale: () => false, go: (m: string) => { modes.push(m); mode = m; },
    loadSynced: async () => { mode = opts.family?.status === 'pending' ? 'pending' : opts.family || opts.staff ? 'synced' : 'noFamily'; },
    mode: () => mode, shown: () => ({}), setSyncError() {}, unsavedStart: { current: null },
  };
  const you = { name: ' Ben ', role: 'sibling', relation: ' Brother ' };
  return { mod, ctx, you, rpcs, notified, modes };
}

test('joining a family sends the code as the server keeps it (a dash, an inner space, a trailing period)', async () => {
  for (const typed of ['ab12-cd34', 'AB12 CD34', 'AB12CD34.']) {
    const o = onboarding({ answer: { data: 'f1', error: null }, family: { familyId: 'f1', memberId: 'm9', status: 'pending' } });
    assert.equal(await o.mod.joinFamilyIn(o.ctx, typed, o.you), null);
    assert.deepEqual(o.rpcs[0], ['join_family', { p_code: 'AB12CD34', p_member_name: 'Ben', p_role: 'sibling', p_relation: 'Brother' }]);
  }
});

test('a join whose answer was lost: already waiting for approval goes on as joined (and the approvers are told)', async () => {
  const o = onboarding({ answer: { data: null, error: { message: NET } }, family: { familyId: 'f1', memberId: 'm9', status: 'pending' } });
  assert.equal(await o.mod.joinFamilyIn(o.ctx, 'AB12CD34', o.you), null, 'no "Couldn\'t connect"');
  assert.deepEqual(o.notified, [['member_pending', 'm9']]);
  assert.deepEqual(o.modes, ['loading'], 'the account is read again (the waiting screen opens)');
});

test('a join that never got through still says it couldn\'t connect, and nothing opens', async () => {
  const none = onboarding({ answer: { data: null, error: { message: NET } } });
  assert.equal(await none.mod.joinFamilyIn(none.ctx, 'AB12CD34', none.you), `friendly:${NET}`);
  assert.deepEqual(none.modes, []);
  const offline = onboarding({ answer: { data: null, error: { message: NET } }, familyRead: 'throw' });
  assert.equal(await offline.mod.joinFamilyIn(offline.ctx, 'AB12CD34', offline.you), `friendly:${NET}`, 'the check itself offline');
  assert.deepEqual(offline.notified, []);
  // A real answer is shown as before (not checked again).
  const wrong = onboarding({ answer: { data: null, error: { message: 'invalid invite code' } }, family: { familyId: 'f1', memberId: 'm9', status: 'pending' } });
  assert.equal(await wrong.mod.joinFamilyIn(wrong.ctx, 'ZZZZ9999', wrong.you), 'friendly:invalid invite code');
});

test('joining a practice team: the staff code is cleaned, and a lost answer with the request made goes on', async () => {
  const ok = onboarding({ answer: { data: 'o1', error: null }, staff: { orgId: 'o1', staffId: 's1', status: 'pending' } });
  assert.equal(await ok.mod.joinOrgIn(ok.ctx, ' st-af f123 ', { name: ' Pat ', title: ' LCDC ' }), null);
  assert.deepEqual(ok.rpcs[0], ['join_org', { p_code: 'STAFF123', p_staff_name: 'Pat', p_title: 'LCDC' }]);
  const lost = onboarding({ answer: { data: null, error: { message: NET } }, staff: { orgId: 'o1', staffId: 's1', status: 'pending' } });
  assert.equal(await lost.mod.joinOrgIn(lost.ctx, 'STAFF123', { name: 'Pat', title: '' }), null);
  assert.deepEqual(lost.modes, ['loading']);
  const gone = onboarding({ answer: { data: null, error: { message: NET } } });
  assert.equal(await gone.mod.joinOrgIn(gone.ctx, 'STAFF123', { name: 'Pat', title: '' }), `friendly:${NET}`);
});

/** useCare over a scripted server: `links` is what a read of the family's active link to the practice finds. */
function care(rpc: (fn: string, args: any) => Promise<any>, links: any[] | 'throw' = []) {
  const reads: any[] = [];
  let refreshed = 0;
  const chain = (filters: any[]): any => ({
    eq: (k: string, v: any) => chain([...filters, [k, v]]),
    then: (ok: any, bad: any) => (reads.push(filters), links === 'throw' ? Promise.reject(new Error(NET)) : Promise.resolve({ data: links, error: null })).then(ok, bad),
  });
  const c = loadModule('src/store/useCare.ts', {
    react: { useCallback: (f: any) => f },
    '@/i18n': { __esModule: true, default: { t: (s: string) => s } },
    '@/lib/errors': { friendlyError: (m: string) => `friendly:${m}` },
    '@/lib/id': { uid: () => 'id' },
    '@/lib/scores': { canManageFamily: () => true },
    '@/lib/supabase': { supabase: { rpc, from: (t: string) => ({ select: () => chain([['table', t]]) }) } },
    '@/data/familyData': { isNetworkFailure: (m?: string | null) => /failed to fetch/i.test(m ?? '') },
    '@/store/careMap': { DEFAULT_SCOPES: {}, isLinkLive: () => true, messageTo: () => null },
    '@/lib/purchases': { buyCrisisSession: async () => false, getCrisisPackage: async () => null },
    '@/store/FamilyStore': { useFamily: () => ({ state: { members: [], familyId: 'f1' }, me: { id: 'm1' }, mode: 'synced', update: () => {}, refresh: async () => { refreshed++; }, poll: async () => {} }) },
  }).useCare();
  return { c, reads, refreshed: () => refreshed };
}

test('Our Professionals: the practice code is cleaned for the lookup and for connecting', async () => {
  const calls: [string, any][] = [];
  const { c } = care(async (fn, args) => (calls.push([fn, args]), fn === 'preview_org' ? { data: [{ id: 'o1', name: 'Hope', kind: 'coach' }], error: null } : { data: 'l1', error: null }));
  assert.equal((await c.previewOrg('f269-ef75.')).org.id, 'o1');
  assert.equal(await c.connect('F269 EF75', { money: true }, { id: 'o1', name: 'Hope', kind: 'coach' }), null);
  assert.deepEqual(calls.map(([fn, a]) => [fn, a.p_code]), [['preview_org', 'F269EF75'], ['connect_org', 'F269EF75']]);
});

test('connecting: an answer lost after the family was connected goes on; one that never got through says so', async () => {
  const lost = care(async () => ({ data: null, error: { message: NET } }), [{ id: 'l1' }]);
  assert.equal(await lost.c.connect('F269EF75', {}, { id: 'o1', name: 'Hope', kind: 'coach' }), null);
  assert.equal(lost.refreshed(), 1, 'the family is read again, showing the practice');
  assert.deepEqual(lost.reads[0], [['table', 'family_links'], ['family_id', 'f1'], ['org_id', 'o1'], ['status', 'active'], ['kind', 'ongoing']]);
  const none = care(async () => ({ data: null, error: { message: NET } }), []);
  assert.equal(await none.c.connect('F269EF75', {}, { id: 'o1', name: 'Hope', kind: 'coach' }), `friendly:${NET}`);
  const offline = care(async () => ({ data: null, error: { message: NET } }), 'throw');
  assert.equal(await offline.c.connect('F269EF75', {}, { id: 'o1', name: 'Hope', kind: 'coach' }), `friendly:${NET}`);
  const refused = care(async () => ({ data: null, error: { message: 'practice at capacity' } }), [{ id: 'l1' }]);
  assert.equal(await refused.c.connect('F269EF75', {}, { id: 'o1', name: 'Hope', kind: 'coach' }), 'friendly:practice at capacity');
  assert.equal(refused.reads.length, 0, 'a real answer isn\'t second-guessed');
});

test('checkPracticeCode: a full practice is reported when preview_org\'s at_capacity says so, and nothing changes when it doesn\'t', async () => {
  const check = (row: any) => loadModule('src/lib/practiceCode.ts', { '@/lib/supabase': { supabase: { rpc: async (_f: string, a: any) => ({ data: row ? [{ ...row, code: a.p_code }] : [], error: null }) } } }).checkPracticeCode;
  assert.deepEqual(await check({ id: 'o1', name: ' Hope ', at_capacity: true })('f269-ef75'), { found: true, name: 'Hope', full: true });
  assert.deepEqual(await check({ id: 'o1', name: 'Hope', full: true })('F269EF75'), { found: true, name: 'Hope' }, 'only preview_org\'s at_capacity counts');
  assert.deepEqual(await check({ id: 'o1', name: 'Hope', at_capacity: false })('F269EF75'), { found: true, name: 'Hope' });
  assert.deepEqual(await check({ id: 'o1', name: 'Hope', paid: false })('F269EF75'), { found: true, name: 'Hope' }, 'a server without the field');
  assert.deepEqual(await check(null)('F269EF75'), { found: false });
});

test('a link\'s switches show what the server lets the practice see: a missing area is off', () => {
  const careMap = loadModule('src/store/careMap.ts', { '@/lib/serverClock': { serverNowMs: (n: number) => n, syncServerClock() {} } });
  const link = (scopes: any) => careMap.linkFrom({ id: 'l', family_id: 'f', org_id: 'o', status: 'active', created_at: '2026-12-01T00:00:00Z', scopes }).scopes;
  assert.deepEqual(link({ money: true }), { money: true, meetings: false, appointments: false, meds: false, tests: false, plan: false, checkins: false, chat: false });
  assert.deepEqual(link(null), { money: false, meetings: false, appointments: false, meds: false, tests: false, plan: false, checkins: false, chat: false });
  // As scope_on reads them: JSON true, 'yes'/'on'/'1' and their starts, trimmed; anything else is off.
  const s = link({ money: 'yes', meetings: ' TRUE ', appointments: 1, meds: 'y', tests: 'false', plan: 0, checkins: { on: true }, chat: 'no' });
  assert.deepEqual(s, { money: true, meetings: true, appointments: true, meds: true, tests: false, plan: false, checkins: false, chat: false });
  assert.equal(careMap.scopeOn([true], '0'), false, 'an array is not a switch list');
});

test('share texts put each code on its own line (no period copied with it), in English and Spanish', () => {
  const keys: Record<string, string[]> = {
    family: ['shareMessage', 'shareMessageLink'], recovery: ['invite.message'],
    pro: ['connectShare', 'connectSharePaid', 'staffShare', 'connectFamilies.message', 'connectFamilies.messagePaid'],
  };
  for (const lang of ['en', 'es']) {
    for (const [ns, list] of Object.entries(keys)) {
      const json = JSON.parse(readFileSync(`src/locales/${lang}/${ns}.json`, 'utf8'));
      for (const k of list) {
        const v: string = k.split('.').reduce((o: any, p) => o[p], json);
        assert.match(v, /:\n\n\{\{code\}\}(\n\n\S|$)/, `${lang}/${ns}:${k}`);
      }
    }
  }
});

test('the full-practice warning is in both languages', () => {
  for (const lang of ['en', 'es']) {
    const a = JSON.parse(readFileSync(`src/locales/${lang}/auth.json`, 'utf8')).onboarding;
    assert.match(a.codePracticeFull, /\{\{practice\}\}/);
    assert.ok(a.codePracticeFullNoName && !a.codePracticeFullNoName.includes('{{'));
  }
});

/** The onboarding screen with its own store and practice lookup. */
function screen(opts: { practice?: any; joinAnswer?: string | null } = {}) {
  const slots: any[] = []; let at = 0;
  const react = {
    useState: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = typeof init === 'function' ? init() : init; return [slots[k], (v: any) => (slots[k] = typeof v === 'function' ? v(slots[k]) : v)]; },
    useEffect: () => { at++; },
    useRef: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = { current: init }; return slots[k]; },
  };
  const el = (type: any, props: any) => ({ type, props });
  const created: any[] = []; const joined: string[] = [];
  const { default: Onboarding } = loadModule('app/onboarding.tsx', { 'react-native-keyboard-controller': { KeyboardAwareScrollView: 'KASV' },
    '@expo/vector-icons': { Ionicons: 'I' }, '@/components/AccountSection': { AccountSection: 'AS' }, react,
    'react-native': { ScrollView: 'SV', StyleSheet: { create: (s: any) => s }, Text: 'Text', View: 'View' },
    'react-native-safe-area-context': { SafeAreaView: 'SA' }, 'react-i18next': { useTranslation: () => ({ t: (k: string, o?: any) => (o?.practice ? `${k}:${o.practice}` : k) }) },
    'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' }, '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }),
    '@/lib/dates': { addDays: (d: Date) => d, dayKey: () => '2026-12-02' },
    '@/lib/pendingRequest': { takeEndedRequest: async () => null }, '@/lib/pendingConnect': { clearPendingConnect: async () => {}, clearPendingInvite: async () => {}, markFreshFamily: async () => {}, readPendingConnect: async () => null, readPendingInvite: async () => null, savePendingConnect: async () => {} },
    '@/lib/practiceCode': { practiceNameForCode: async () => null, checkPracticeCode: async () => opts.practice ?? 'failed' },
    '@/lib/onboardingForm': { asksStage: () => true, createReady: () => true, MAX_DAYS: 36500, parseDays: () => undefined, stageFor: () => null },
    '@/store/FamilyStore': { useFamily: () => ({ syncError: null, joinFamily: async (c: string) => { joined.push(c); return opts.joinAnswer === undefined ? 'onboarding.invalidCode' : opts.joinAnswer; }, createFamily: async (...a: any[]) => { created.push(a); return { error: null, created: true, familyId: 'f1' }; }, createOrg: async () => null, joinOrg: async () => null }) },
    '@/theme': { colors: {}, radius: {}, space: () => 0 }, '@/types': { FAMILY_FOCUSES: [], FAMILY_STAGES: [] },
    '@/components/ChoicePressable': { ChoicePressable: 'CP' },
    '@/components/safety/EmergencyFooter': { EmergencyFooter: 'EF' },
  });
  const all = (n: any): any[] => (!n || typeof n !== 'object' ? [] : Array.isArray(n) ? n.flatMap(all) : [n, ...all(n.props?.children)]);
  const render = () => { at = 0; return all(Onboarding()); };
  const field = (label: string) => render().find((n) => n.props?.label === label)?.props;
  return { render, field, created, joined, shows: (s: string) => render().some((n) => n.props?.children === s), press: (title: string) => render().find((n) => n.props?.title === title).props.onPress() };
}

test('Join my family: the "didn\'t match" goes as soon as the code is edited', async () => {
  const m = screen();
  m.render().find((n) => n.type === 'CP' && n.props.testID === 'path-join').props.onPress();
  m.field('onboarding.inviteCode').onChangeText('zzzz9999');
  m.field('onboarding.firstName').onChangeText('Carrie');
  m.render().filter((n) => n.type === 'Chips')[0].props.onChange('spouse');
  await m.press('onboarding.joinSubmit');
  assert.ok(m.shows('onboarding.invalidCode'));
  m.field('onboarding.inviteCode').onChangeText('c2039a9f');
  assert.equal(m.shows('onboarding.invalidCode'), false);
  assert.equal(m.field('onboarding.inviteCode').value, 'C2039A9F');
});

test('Join my family: a code with a dash is long enough to send (the store cleans it)', async () => {
  const m = screen({ joinAnswer: null });
  m.render().find((n) => n.type === 'CP' && n.props.testID === 'path-join').props.onPress();
  m.field('onboarding.inviteCode').onChangeText('c203-9a9f');
  m.field('onboarding.firstName').onChangeText('Carrie');
  m.render().filter((n) => n.type === 'Chips')[0].props.onChange('spouse');
  await m.press('onboarding.joinSubmit');
  assert.deepEqual(m.joined, ['C203-9A9F']);
});

test('Start our family with a full practice\'s code: said once before the family is made, then it goes on', async () => {
  const m = screen({ practice: { found: true, name: 'Hope Practice', full: true } });
  m.render().find((n) => n.type === 'CP' && n.props.testID === 'situation-using').props.onPress();
  m.field('onboarding.firstName').onChangeText('Lucia');
  m.render().find((n) => n.props?.title === 'onboarding.haveCode').props.onPress();
  m.field('onboarding.providerCode').onChangeText('f269-ef75');
  await m.press('onboarding.createSubmit');
  assert.equal(m.created.length, 0, 'not made yet');
  assert.ok(m.shows('onboarding.codePracticeFull:Hope Practice'));
  await m.press('onboarding.createSubmit');
  assert.equal(m.created.length, 1, 'made on the second press');
  // A practice with room: made at once, no warning.
  const roomy = screen({ practice: { found: true, name: 'Hope Practice' } });
  roomy.render().find((n) => n.type === 'CP' && n.props.testID === 'situation-using').props.onPress();
  roomy.field('onboarding.firstName').onChangeText('Lucia');
  roomy.render().find((n) => n.props?.title === 'onboarding.haveCode').props.onPress();
  roomy.field('onboarding.providerCode').onChangeText('F269EF75');
  await roomy.press('onboarding.createSubmit');
  assert.equal(roomy.created.length, 1);
});

test('Our Professionals: editing the code clears the lookup\'s message', async () => {
  const slots: any[] = []; let at = 0; let effects: any[] = []; const prev: Record<number, any[]> = {};
  const react = {
    useState: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = typeof init === 'function' ? init() : init; return [slots[k], (v: any) => { slots[k] = typeof v === 'function' ? v(slots[k]) : v; }]; },
    useRef: (init: any) => { const k = at++; if (!(k in slots)) slots[k] = { current: init }; return slots[k]; },
    useEffect: (fn: any, deps?: any[]) => { effects.push({ k: at++, fn, deps }); },
  };
  const care = { links: [], orgs: [], staff: [], sessions: [], tasks: [], messages: [], handoffs: [] };
  const looked: string[] = [];
  const el = (type: any, props: any) => ({ type, props });
  const { default: Screen } = loadModule('app/tools/professionals.tsx', {
    '@expo/vector-icons': { Ionicons: 'I' }, '@/store/careMap': { hasCareJourney: () => false, isLinkLive: () => true },
    'expo-router': { Stack: { Screen: 'S' }, router: {}, useLocalSearchParams: () => ({}) },
    react, 'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' },
    'react-i18next': { useTranslation: () => ({ t: (k: string, o?: any) => (o?.name ? `${k}:${o.name}` : k) }) },
    'react-native': { Pressable: 'P', View: 'V' },
    '@/components/care/CareJourney': { CareJourney: 'CJ' }, '@/components/care/HandoffReview': { HandoffReview: 'HR' }, '@/components/care/ScopeToggles': { ScopeToggles: 'ST' },
    '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }),
    '@/lib/dates': { fmtWhen: () => '' }, '@/lib/handoffs': { familyPendingHandoffs: () => [] },
    '@/lib/pendingConnect': { clearPendingConnect: async () => {}, readPendingConnect: async () => null },
    '@/store/FamilyStore': { useFamily: () => ({ mode: 'synced' }) },
    '@/store/useCare': { useCare: () => ({ care, canDecide: true, defaultScopes: {}, previewOrg: async (c: string) => (looked.push(c), { org: null, error: null }), connect: async () => null }) },
    '@/theme': { colors: {}, radius: {}, space: () => 0 },
  });
  const find = (n: any, pred: (p: any) => boolean): any => { if (!n || typeof n !== 'object') return null; if (Array.isArray(n)) { for (const x of n) { const r = find(x, pred); if (r) return r; } return null; } if (n.props && pred(n.props)) return n.props; return find(n.props?.children, pred); };
  const render = () => { at = 0; effects = []; const tree = Screen(); for (const e of effects) { const p = prev[e.k]; if (!e.deps || !p || e.deps.some((d: any, j: number) => d !== p[j])) { prev[e.k] = e.deps; e.fn(); } } return tree; };
  const shown = (text: string) => !!find(render(), (p) => p.children === text);
  render();
  find(render(), (p) => p.placeholder === 'connect.placeholder').onChangeText('zz99-zz99');
  await find(render(), (p) => p.title === 'connect.lookUp').onPress();
  assert.ok(shown('connect.notFound'));
  find(render(), (p) => p.placeholder === 'connect.placeholder').onChangeText('F269EF75');
  assert.equal(shown('connect.notFound'), false, 'gone once the code changes');
});

test('the code-limit, role and practice-name refusals (server, December 2) read as plain words in both languages', () => {
  const { friendlyError } = loadModule('src/lib/errors.ts', { '@/i18n': { __esModule: true, default: { t: (k: string) => k } } });
  const cases: [string, string][] = [
    ['too many tries, wait a bit', 'auth:errors.codeTries'],
    ['unknown role', 'auth:errors.unknownRole'],
    ['practice name required', 'pro:onboarding.practiceNameRequired'],
  ];
  for (const [server, key] of cases) {
    assert.equal(friendlyError(server), key, server);
    const [ns, ...path] = key.split(/[:.]/);
    for (const lang of ['en', 'es']) {
      const v = path.reduce((o: any, k) => o?.[k], JSON.parse(readFileSync(`src/locales/${lang}/${ns}.json`, 'utf8')));
      assert.ok(typeof v === 'string' && v.length > 10 && !v.includes('{{'), `${lang} ${key}`);
    }
  }
  // Not the sign-in "wait a minute" (the code limit lasts up to the end of the hour), and not a dropped connection.
  assert.notEqual(friendlyError('too many tries, wait a bit'), 'auth:errors.tooMany');
  assert.notEqual(friendlyError('too many tries, wait a bit'), 'auth:errors.network');
});
