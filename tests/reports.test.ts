// Progress reports (November 20): a practice makes a PDF report about the person in recovery only under their signed
// authorization (recipient, what's in it, until when). The report is logged on the server before it's made; it holds
// only the sections asked for (allowed and visible to the practice) and only what happened in the dates chosen.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { loadModule, tick } from './helpers/module';
import { miniReact, nodes, texts } from './helpers/miniReact';

const dayKeys = loadModule('src/lib/dayKeys.ts', {});
const reportsLib = (over: Record<string, any> = {}) => ({
  ...loadModule('src/lib/reports.ts', { '@/i18n': { __esModule: true, default: { t: (k: string) => k } }, '@/lib/errors': { friendlyError: (m: string) => m }, '@/lib/supabase': { supabase: null } }),
  ...over,
});
const labels = { apptName: (a: any, t: any) => a.title || t(`appointments:kinds.${a.kind}`) };
const rules = (lib = reportsLib()) => loadModule('src/lib/reportHtml.ts', { '@/lib/dayKeys': dayKeys, '@/lib/labels': labels, '@/lib/reports': lib });
const R = rules();
const t = (k: string, o?: any) => (o ? `${k}:${JSON.stringify(o)}` : k);
const today = dayKeys.dayKey();
const ago = (n: number) => dayKeys.dayKey(dayKeys.addDays(new Date(), -n));
const isoAgo = (n: number) => { const d = dayKeys.addDays(new Date(), -n); d.setHours(12, 0, 0, 0); return d.toISOString(); };

const family = (o: any = {}) => ({
  familyName: 'The Riveras',
  members: [
    { id: 'jo', name: 'Jo', role: 'recovery', userId: 'u-jo', relation: '', color: '#000' },
    { id: 'mom', name: 'Ana', role: 'parent', userId: 'u-ana', relation: '', color: '#000' },
  ],
  meetings: [
    { id: 'm1', memberId: 'jo', type: 'AA', name: 'Tuesday <b>Big Book</b>', date: ago(5), verification: 'self' },
    { id: 'm2', memberId: 'jo', type: 'NA', name: 'Long ago meeting', date: ago(80), verification: 'self' },
    { id: 'm3', memberId: 'mom', type: 'Al-Anon', name: 'Mom Al-Anon', date: ago(3), verification: 'self' },
  ],
  drugTests: [
    { id: 't1', memberId: 'jo', day: ago(4), kind: 'urine', source: 'home', result: 'negative', substances: [], observed: false, createdAt: isoAgo(4) },
    { id: 't2', memberId: 'jo', day: ago(70), kind: 'saliva', source: 'lab', result: 'positive', substances: ['cocaine'], observed: true, createdAt: isoAgo(70) },
  ],
  appointments: [
    { id: 'a1', memberId: 'jo', kind: 'therapy', title: 'Dr. Lee', provider: '', at: isoAgo(6), status: 'attended' },
    { id: 'a2', memberId: 'jo', kind: 'psychiatry', title: 'Psych', provider: '', at: isoAgo(8), status: 'missed' },
    { id: 'a3', memberId: 'jo', kind: 'IOP', title: 'Old IOP', provider: '', at: isoAgo(100), status: 'attended' },
  ],
  checkIns: [
    { id: 'c1', memberId: 'jo', day: ago(2), mood: 4, stress: 2, craving: 2, selfCare: [], note: 'PRIVATE NOTE' },
    { id: 'c2', memberId: 'jo', day: ago(1), mood: 2, stress: 3, craving: 6, selfCare: [] },
    { id: 'c3', memberId: 'jo', day: ago(200), mood: 1, stress: 5, craving: 9, selfCare: [] },
  ],
  boundaries: [{ id: 'b1', ownerId: 'mom', category: 'money', ifText: 'you ask for cash', thenText: 'we pay the bill directly', agreements: {}, log: [{ day: ago(3), held: true }, { day: ago(2), held: false }, { day: ago(150), held: false }] }],
  goals: [{ id: 'g1', title: 'Find a sponsor', ownerId: 'jo', why: '', steps: [{ text: 'a', done: true }, { text: 'b', done: false }] }, { id: 'g2', title: "Mom's own goal", ownerId: 'mom', why: '', steps: [] }],
  ...o,
});
const sessions = [
  { id: 's1', familyId: 'f1', orgId: 'o1', at: isoAgo(7), kind: 'family_session', status: 'attended' },
  { id: 's2', familyId: 'f1', orgId: 'o1', at: isoAgo(120), kind: 'family_session', status: 'missed' },
];
const meta = (o: any = {}) => ({ practice: 'Harbor <Recovery>', person: 'Jo', familyName: 'The Riveras', from: ago(29), to: today, recipient: 'Clark County <Drug> Court', madeOn: today, madeBy: 'Sam Pro', signedName: 'Jo Rivera', signedOn: ago(10), validUntil: ago(-60), ...o });

test('the report holds only the sections asked for and only what happened in the dates, about the person in recovery', () => {
  const model = R.reportModel({ family: family(), sessions, memberId: 'jo', sections: ['meetings', 'tests', 'appointments', 'sessions', 'checkins', 'plan'], from: ago(29), to: today, t });
  assert.deepEqual(model.meetings.rows.map((r: any) => r.name), ['Tuesday <b>Big Book</b>'], 'not the one 80 days ago, not mom\'s Al-Anon');
  assert.deepEqual(model.tests.rows.map((r: any) => r.result), ['negative']);
  assert.deepEqual([model.appointments.kept, model.appointments.missed], [1, 1]);
  assert.deepEqual([model.sessions.attended, model.sessions.missed], [1, 0]);
  assert.equal(model.checkins.count, 2);
  const moods = model.checkins.weeks.flatMap((w: any) => (w.mood === null ? [] : [w.mood]));
  assert.ok(moods.every((m: number) => m >= 2 && m <= 4), 'the check-in 200 days ago is not averaged in');
  assert.deepEqual(model.plan.boundaries.map((b: any) => [b.held, b.notHeld]), [[1, 1]]);
  assert.deepEqual(model.plan.goals.map((g: any) => g.title), ['Find a sponsor']);

  const only = R.reportModel({ family: family(), sessions, memberId: 'jo', sections: ['meetings'], from: ago(29), to: today, t });
  assert.deepEqual(Object.keys(only), ['meetings']);
  const html = R.reportHtml(only, meta({ summary: 'Doing well.\n<script>alert(1)</script>' }), t, (d: string) => `D(${d})`);
  assert.match(html, /sections\.meetings/);
  for (const s of ['tests', 'appointments', 'sessions', 'checkins', 'plan']) assert.doesNotMatch(html, new RegExp(`sections\\.${s}`), s);
  assert.doesNotMatch(html, /Long ago meeting|Mom Al-Anon|PRIVATE NOTE|negative/);
  assert.match(html, /D\(/);
  // Every text is escaped: the meeting name, the recipient, the practice and the summary.
  assert.doesNotMatch(html, /<script>|<b>Big|<Drug>|<Recovery>/);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(html, /Tuesday &lt;b&gt;Big Book&lt;\/b&gt;/);
  assert.match(html, /Harbor &lt;Recovery&gt;/);
  assert.match(html, /Doing well\.<br>/);
  // Self-contained, with the authorization and the app named in the footer.
  assert.doesNotMatch(html, /<link|<script|src=/);
  assert.match(html.replace(/&quot;/g, '"'), /pdf\.authorized:\{"name":"Jo Rivera","date":"D\([\d-]+\)","recipient":"Clark County &lt;Drug&gt; Court","until":"D\([\d-]+\)"\}/);
  assert.match(html, /pdf\.madeWith/);
  assert.match(html, /pdf\.preparedFor/);
  assert.equal(R.esc(`a&"'<>`), 'a&amp;&quot;&#39;&lt;&gt;');
});

test('sections offered: what the authorization allows AND what the practice can see; sessions are always its own', () => {
  const scopes = { meetings: true, tests: false, appointments: false, plan: true, checkins: false };
  assert.deepEqual(R.sectionsOffered(['plan', 'tests', 'meetings', 'sessions'], { scopes }), ['meetings', 'sessions', 'plan']);
  assert.deepEqual(R.sectionsOffered(['tests', 'checkins'], { scopes }), []);
  assert.deepEqual(R.sectionsOffered(['tests', 'checkins', 'appointments'], { scopes, licensed: true }), ['tests', 'appointments', 'checkins'], 'a family the practice pays for');
  assert.deepEqual(R.sectionsOffered(['sessions'], { scopes: {} }), ['sessions']);
});

test('states, date ranges and end days', () => {
  assert.equal(R.authorizationState({ status: 'signed', expiresOn: ago(1) }, today), 'ended');
  assert.equal(R.authorizationState({ status: 'signed', expiresOn: today }, today), 'signed');
  for (const s of ['requested', 'declined', 'revoked']) assert.equal(R.authorizationState({ status: s, expiresOn: ago(1) }, today), s);
  assert.deepEqual(R.reportRange('d30', today), { from: ago(29), to: today });
  assert.deepEqual(R.reportRange('d90', today), { from: ago(89), to: today });
  assert.deepEqual(R.reportRange('since', today, ago(12)), { from: ago(12), to: today });
  assert.equal(R.reportRange('since', today, ago(-1)), null, 'never in the future');
  assert.equal(R.reportRange('since', today, null), null);
  assert.equal(R.endDayOk(today, today), false);
  assert.equal(R.endDayOk(ago(-1), today), true);
  assert.equal(R.endDayOk(R.endDayIn(today, 365), today), true);
  assert.equal(R.endDayOk(R.endDayIn(today, 366), today), false);
});

const auth = (o: any = {}) => ({ id: 'a1', familyId: 'f1', orgId: 'o1', memberId: 'jo', requestedBy: 'sam', recipient: 'Clark County Drug Court', purpose: 'Monthly update', sections: ['meetings', 'tests', 'sessions'], expiresOn: ago(-60), status: 'signed', signedName: 'Jo Rivera', signedAt: isoAgo(10), answeredAt: isoAgo(10), createdAt: isoAgo(12), ...o });

function mountPro(opts: { auths?: any[]; scopes?: any; mode?: string; logFails?: string } = {}) {
  const { react, jsx, render } = miniReact();
  const calls: any[] = [];
  const lib = reportsLib({
    familyAuthorizations: async (f: string) => (calls.push(['readAuths', f]), opts.auths ?? [auth()]),
    familyReports: async (f: string) => (calls.push(['readReports', f]), []),
    logReport: async (...a: any[]) => { calls.push(['log', ...a]); if (opts.logFails) throw new Error(opts.logFails); return 'log1'; },
    requestAuthorization: async (...a: any[]) => (calls.push(['request', ...a]), 'new'),
  });
  const row = { c: { link: { familyId: 'f1', orgId: 'o1', licensed: false, scopes: opts.scopes ?? { meetings: true, tests: false } }, family: family() }, sessions };
  const mod = loadModule('src/components/reports/ProReports.tsx', {
    react, 'react/jsx-runtime': { jsx, jsxs: jsx, Fragment: 'F' },
    'react-i18next': { useTranslation: () => ({ t }) }, 'react-native': { View: 'View' },
    '@/components/DateTimeField': { DateTimeField: 'DateTimeField' }, '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }),
    '@/components/useBusy': loadModule('src/components/useBusy.ts', { react }),
    '@/lib/dates': { addDays: dayKeys.addDays, dayKey: dayKeys.dayKey, fmtDayYear: (d: string) => d },
    '@/lib/reportHtml': rules(lib), '@/lib/reports': lib,
    '@/components/reports/printReport': { printReport: async (html: string) => { calls.push(['print', html]); } },
    '@/store/FamilyStore': { useFamily: () => ({ mode: opts.mode ?? 'pro' }) },
    '@/store/ProStore': { usePro: () => ({ pro: { org: { id: 'o1', name: 'Harbor', brandName: 'Harbor Recovery' }, meId: 'sam' }, me: { name: 'Sam' }, staffName: (id?: string) => (id === 'sam' ? 'Sam Pro' : '') }) },
    '@/theme': { colors: {}, space: () => 0 },
  });
  const view = () => render(() => jsx(mod.ProReports, { row }));
  const settle = async () => { view(); await tick(); await tick(); return view(); };
  return { view, settle, calls, mod };
}
const press = async (tree: any, title: string) => {
  const b = nodes(tree).find((n) => n.type === 'Button' && n.props.title === title);
  assert.ok(b, `a "${title}" button`);
  await b.props.onPress();
};

test('making a report logs it on the server first, then prints the HTML; a refused log prints nothing', async () => {
  const m = mountPro();
  let tree = await m.settle();
  assert.match(texts(tree).join('\n'), /Clark County Drug Court/);
  await press(tree, 'make.open');
  tree = m.view();
  // Offered: allowed (meetings, tests, sessions) AND visible (meetings shared, tests not; sessions always).
  const sheet = nodes(tree).find((n) => n.type === 'Sheet' && String(n.props.title).startsWith('make.title'));
  const chips = nodes(sheet).find((n) => n.type === 'MultiChips');
  assert.deepEqual(chips.props.options, ['meetings', 'sessions']);
  assert.match(texts(tree).join('\n'), /make\.notShared/);
  await press(tree, 'make.make');
  const order = m.calls.filter((c) => c[0] === 'log' || c[0] === 'print').map((c) => c[0]);
  assert.deepEqual(order, ['log', 'print']);
  const log = m.calls.find((c) => c[0] === 'log');
  assert.deepEqual(log.slice(1), ['a1', ['meetings', 'sessions'], ago(29), today]);
  const html = m.calls.find((c) => c[0] === 'print')[1];
  assert.match(html, /Harbor Recovery/);
  assert.match(html, /sections\.meetings/);
  assert.doesNotMatch(html, /sections\.tests/);
  assert.match(html.replace(/&quot;/g, '"'), /pdf\.madeOn:\{"date":"[\d-]+","name":"Sam Pro"\}/);

  const refused = mountPro({ logFails: 'reports:errors.notSigned' });
  tree = await refused.settle();
  await press(tree, 'make.open');
  tree = refused.view();
  await press(tree, 'make.make');
  assert.equal(refused.calls.filter((c) => c[0] === 'print').length, 0);
  assert.match(texts(refused.view()).join('\n'), /reports:errors\.notSigned/);
});

test('a practice only sees Make a report under a live authorization; the demo explains instead', async () => {
  for (const [a, can] of [[auth(), true], [auth({ status: 'requested', signedName: null, signedAt: null }), false], [auth({ expiresOn: ago(1) }), false], [auth({ status: 'revoked' }), false]] as const) {
    const tree = await mountPro({ auths: [a] }).settle();
    assert.equal(!!nodes(tree).find((n) => n.type === 'Button' && n.props.title === 'make.open'), can, a.status + a.expiresOn);
  }
  const demo = mountPro({ mode: 'proDemo' });
  const tree = await demo.settle();
  assert.match(texts(tree).join('\n'), /pro\.demo/);
  assert.equal(demo.calls.length, 0, 'nothing read in the demo');
  assert.equal(nodes(tree).find((n) => n.type === 'Button'), undefined);
});

test('asking: only people in recovery with their own account; the request is sent with the end day chosen', async () => {
  const m = mountPro();
  let tree = await m.settle();
  await press(tree, 'ask.open');
  tree = m.view();
  const who = nodes(tree).find((n) => n.type === 'Chips' && n.props.options.includes('jo'));
  assert.deepEqual(who.props.options, ['jo']);
  nodes(tree).find((n) => n.type === 'Field' && n.props.label === 'ask.recipient').props.onChangeText('Clark County Drug Court');
  tree = m.view();
  await press(tree, 'ask.send');
  const req = m.calls.find((c) => c[0] === 'request');
  assert.deepEqual(req.slice(1, 4), ['f1', 'jo', 'Clark County Drug Court']);
  assert.equal(req[6], R.endDayIn(today, 90));
  assert.deepEqual(m.mod.askable([{ id: 'a', role: 'recovery', userId: 'u' }, { id: 'b', role: 'recovery' }, { id: 'c', role: 'recovery', userId: 'u', left: true }, { id: 'd', role: 'parent', userId: 'u' }]).map((x: any) => x.id), ['a']);
});

function mountFamily(role: string, auths: any[], opts: { mode?: string } = {}) {
  const { react, jsx, render } = miniReact();
  const calls: any[] = [];
  const pushed: string[] = [];
  const lib = reportsLib({
    familyAuthorizations: async (f: string) => (calls.push(['readAuths', f]), auths),
    familyReports: async (f: string) => (calls.push(['readReports', f]), [{ id: 'r1', familyId: 'f1', orgId: 'o1', authorizationId: 'a1', staffId: 'sam', recipient: 'Clark County Drug Court', sections: ['meetings'], fromDay: ago(29), toDay: today, createdAt: isoAgo(1) }]),
    answerAuthorization: async (...a: any[]) => { calls.push(['answer', ...a]); },
    revokeAuthorization: async (...a: any[]) => { calls.push(['revoke', ...a]); },
  });
  const me = { id: role === 'recovery' ? 'jo' : 'mom', name: 'Jo', role, userId: 'u' };
  const state = { familyId: 'f1', care: { links: [{ orgId: 'o1', status: 'active' }], orgs: [{ id: 'o1', name: 'Harbor', brandName: 'Harbor Recovery' }], staff: [{ id: 'sam', name: 'Sam Pro' }] } };
  const mod = loadModule('src/components/reports/FamilyAuthorizations.tsx', {
    react, 'react/jsx-runtime': { jsx, jsxs: jsx, Fragment: 'F' },
    'expo-router': { router: { push: (p: string) => pushed.push(p) }, useFocusEffect: (fn: () => any) => react.useEffect(fn, [fn]) },
    'react-i18next': { useTranslation: () => ({ t }) }, 'react-native': { View: 'View' },
    '@/components/ConfirmButton': { ConfirmButton: 'ConfirmButton' }, '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }),
    '@/components/useBusy': loadModule('src/components/useBusy.ts', { react }),
    '@/lib/dates': { dayKey: dayKeys.dayKey, fmtDayYear: (d: string) => d },
    '@/lib/reportHtml': R, '@/lib/reports': lib,
    '@/store/FamilyStore': { useFamily: () => ({ state, me, mode: opts.mode ?? 'synced' }) },
    '@/theme': { colors: {}, space: () => 0 },
  });
  const view = (C: any, props: any = {}) => render(() => jsx(C, props));
  const settle = async (C: any, props: any = {}) => { view(C, props); await tick(); await tick(); return view(C, props); };
  return { mod, view, settle, calls, pushed };
}

test('only the person in recovery sees and answers authorization cards; signing sends the typed name', async () => {
  const requested = auth({ status: 'requested', signedName: null, signedAt: null });
  for (const role of ['parent', 'spouse']) {
    const f = mountFamily(role, [requested]);
    assert.equal(await f.settle(f.mod.AuthorizationCards, { orgId: 'o1' }), null, role);
    assert.equal(await f.settle(f.mod.AuthorizationPrompt), null, role);
    assert.deepEqual(f.calls, [], `${role}: nothing read`);
  }
  const offline = mountFamily('recovery', [requested], { mode: 'demo' });
  assert.equal(await offline.settle(offline.mod.AuthorizationCards, { orgId: 'o1' }), null, 'the demo has none');

  const f = mountFamily('recovery', [requested]);
  let tree = await f.settle(f.mod.AuthorizationCards, { orgId: 'o1' });
  const shown = texts(tree).join('\n');
  assert.match(shown, /family\.askTitle:\{"name":"Sam Pro","practice":"Harbor Recovery"\}/);
  assert.match(shown, /family\.statement:\{"practice":"Harbor Recovery","recipient":"Clark County Drug Court","date":"[\d-]+"\}/);
  for (const s of ['meetings', 'tests', 'sessions']) assert.match(shown, new RegExp(`plain\\.${s}`), s);
  const sign = () => nodes(tree).find((n) => n.type === 'Button' && n.props.title === 'family.sign');
  assert.equal(sign().props.disabled, true, 'no name typed yet');
  nodes(tree).find((n) => n.type === 'Field' && n.props.label === 'family.nameLabel').props.onChangeText('  Jo Rivera ');
  tree = f.view(f.mod.AuthorizationCards, { orgId: 'o1' });
  await sign().props.onPress();
  assert.deepEqual(f.calls.find((c) => c[0] === 'answer'), ['answer', 'a1', true, 'Jo Rivera']);

  // The prompt on Today links to the practice's page.
  tree = await f.settle(f.mod.AuthorizationPrompt);
  assert.match(texts(tree).join('\n'), /prompt\.title/);
  await nodes(tree).find((n) => n.type === 'Button' && n.props.title === 'prompt.open').props.onPress();
  assert.deepEqual(f.pushed, ['/tools/professional/o1']);

  // Signed: a Revoke (confirmed) and the reports made under it.
  const s = mountFamily('recovery', [auth()]);
  tree = await s.settle(s.mod.AuthorizationCards, { orgId: 'o1' });
  const revoke = nodes(tree).find((n) => n.type === 'ConfirmButton');
  assert.equal(revoke.props.title, 'family.revoke');
  await revoke.props.onConfirm();
  assert.deepEqual(s.calls.find((c) => c[0] === 'revoke'), ['revoke', 'a1']);
  assert.match(texts(tree).join('\n'), /family\.reportLine/);
  assert.equal(await s.settle(s.mod.AuthorizationPrompt), null, 'nothing waiting');
});

const keysOf = (o: any, p = ''): string[] => Object.entries(o).flatMap(([k, v]) => (v && typeof v === 'object' ? keysOf(v, `${p}${k}.`) : [`${p}${k}`]));
const at = (o: any, k: string) => k.split('.').reduce((x, y) => x?.[y], o);

test('reports: English and Spanish match (keys and placeholders), every key used exists, and every mapped error has words', () => {
  const en = JSON.parse(readFileSync('src/locales/en/reports.json', 'utf8'));
  const es = JSON.parse(readFileSync('src/locales/es/reports.json', 'utf8'));
  assert.deepEqual(keysOf(es).sort(), keysOf(en).sort());
  const ph = (s: string) => (s.match(/\{\{\w+\}\}/g) ?? []).sort();
  for (const k of keysOf(en)) {
    assert.deepEqual(ph(at(es, k)), ph(at(en, k)), k);
    assert.ok(String(at(es, k)).trim(), `es ${k}`);
  }
  const has = (k: string) => at(en, k) !== undefined || at(en, `${k}_one`) !== undefined;
  const files = ['src/components/reports/ProReports.tsx', 'src/components/reports/FamilyAuthorizations.tsx', 'src/lib/reportHtml.ts'];
  for (const f of files) for (const [, k] of readFileSync(f, 'utf8').matchAll(/\bt\('([a-zA-Z.]+)'/g)) assert.ok(has(k), `${f}: ${k}`);
  for (const s of ['meetings', 'tests', 'appointments', 'sessions', 'checkins', 'plan']) assert.ok(at(en, `sections.${s}`) && at(en, `plain.${s}`), s);
  for (const s of ['requested', 'signed', 'declined', 'revoked', 'ended']) assert.ok(at(en, `status.${s}`), s);
  for (const p of ['d30', 'd60', 'd90', 'since']) assert.ok(at(en, `make.presets.${p}`), p);
  for (const s of ['attended', 'missed', 'rescheduled']) assert.ok(at(en, `pdf.apptStatus.${s}`), s);
  for (const s of ['attended', 'missed', 'cancelled']) assert.ok(at(en, `pdf.sessionStatus.${s}`), s);
  const mapped = [...readFileSync('src/lib/errors.ts', 'utf8').matchAll(/'reports:(errors\.\w+)'/g)].map((m) => m[1]);
  assert.ok(mapped.length >= 6);
  for (const k of mapped) assert.ok(at(en, k) && at(es, k), k);
  // The reader is addressed as tú; the authorization's plain statement is there in both.
  assert.match(es.family.statement, /Puedes retirarla/);
  assert.match(en.family.statement, /reports already sent can't be unsent/);
});

test('the screens place the parts, and the SOS line has no Reports tab', () => {
  const file = readFileSync('app/pro/family/[id].tsx', 'utf8');
  assert.match(file, /tab === 'reports' \? <ProReports row=\{row\} \/> : null/);
  assert.match(file, /x !== 'reports'\)/);
  assert.match(readFileSync('app/tools/professional/[orgId].tsx', 'utf8'), /<AuthorizationCards orgId=\{orgId\} \/>/);
  assert.match(readFileSync('app/(tabs)/index.tsx', 'utf8'), /<AuthorizationPrompt \/>/);
  const parts = readFileSync('src/components/reports/ReportParts.tsx', 'utf8');
  assert.match(parts, /export \{ ProReports \}/);
  assert.match(parts, /export \{ AuthorizationCards, AuthorizationPrompt \}/);
  // Web prints the report's own HTML in a frame (expo-print alone would print the app's page).
  assert.match(readFileSync('src/components/reports/printReport.ts', 'utf8'), /Print\.printAsync\(\{ html \}\)[\s\S]*createElement\('iframe'\)/);
});

// Round 2 journeys (December 2): an authorization ends with the connection it was given under.
test('a practice that is no longer connected: a standing authorization can still be taken back, nothing new is signed, reports made stay listed', async () => {
  const signed = auth();
  const requested = auth({ id: 'a2', recipient: 'Probation officer', status: 'requested', signedName: null, signedAt: null });
  // Connected: the request to sign and the signed card, as before.
  const live = mountFamily('recovery', [signed, requested]);
  const both = await live.settle(live.mod.AuthorizationCards, { orgId: 'o1' });
  assert.ok(nodes(both).some((n) => n.type === 'Button' && n.props.title === 'family.sign'), 'connected: the request can be signed');
  // Not connected (the page's `ended`): only what is still standing, with Take back; no request to sign.
  const f = mountFamily('recovery', [signed, requested]);
  const tree = await f.settle(f.mod.AuthorizationCards, { orgId: 'o1', ended: true });
  assert.ok(!nodes(tree).some((n) => n.type === 'Button' && n.props.title === 'family.sign'), 'nothing to sign for a practice that is not connected');
  assert.doesNotMatch(texts(tree).join('\n'), /Probation officer/);
  const revoke = nodes(tree).find((n) => n.type === 'ConfirmButton' && n.props.title === 'family.revoke');
  assert.ok(revoke, 'a signed one can be taken back there');
  await revoke.props.onConfirm();
  assert.deepEqual(f.calls.find((c) => c[0] === 'revoke'), ['revoke', 'a1']);
  assert.match(texts(tree).join('\n'), /family\.reportsTitle/, 'the reports made under it stay listed');
  // Nothing standing and no report made: no card at all.
  const none = mountFamily('recovery', [auth({ id: 'a9', orgId: 'o2', status: 'revoked' })]);
  assert.equal(await none.settle(none.mod.AuthorizationCards, { orgId: 'o2', ended: true }), null);
  // The practice's page shows them when it isn't connected, above the review card.
  const page = readFileSync('app/tools/professional/[orgId].tsx', 'utf8');
  assert.match(page, /if \(!link \|\| !org\) \{[\s\S]{0,700}<AuthorizationCards orgId=\{orgId\} ended \/>[\s\S]{0,300}<RateProfessionals orgId=\{orgId\} \/>/);
});

test('the database ends report authorizations with the connection, and never honors one from before the current connection', () => {
  const sql = readFileSync('supabase/migrations/20261202000600_journey_fixes.sql', 'utf8');
  // The same trigger that ends chat releases (a link that stops being active; ongoing links only).
  assert.match(sql, /create or replace function public\.end_releases_with_link\(\)[\s\S]*update chat_releases set ended_at = now\(\)[\s\S]*update report_authorizations set status = 'revoked', answered_at = now\(\)\s+where family_id = new\.family_id and org_id = new\.org_id and status in \('signed', 'requested'\);/);
  assert.match(sql, /when \(old\.status = 'active' and new\.status <> 'active' and coalesce\(new\.kind, 'ongoing'\) = 'ongoing'\)/);
  // log_report: signed under the connection that is live now.
  assert.match(sql, /if a\.signed_at is null or a\.signed_at < coalesce\(l\.connected_at, l\.created_at\) then\s+raise exception 'this authorization is not signed or has ended';/);
  // Those an earlier disconnect left standing are taken back once.
  assert.match(sql, /update public\.report_authorizations a\s+set status = 'revoked', answered_at = now\(\)\s+where a\.status in \('signed', 'requested'\)\s+and not exists \(/);
});
