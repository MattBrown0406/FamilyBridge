// The intake package (November 20): the practice owner sets up questions, a service agreement and a cancellation
// policy; each family helper (not the person in recovery, not a professional in the family) answers and signs with a
// typed name; the practice sees each one on the family's file and prints the signed agreement.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { loadModule, tick } from './helpers/module';
import { miniReact, nodes, texts } from './helpers/miniReact';

const realIntake = loadModule('src/lib/intake.ts', { '@/i18n': { __esModule: true, default: { t: (k: string) => k } }, '@/lib/errors': { friendlyError: (m: string) => m }, '@/lib/supabase': { supabase: null } });
const { INTAKE_LIBRARY, INTAKE_MAX } = realIntake;
const rulesWith = (intake: any = realIntake) => loadModule('src/components/intake/intakeRules.ts', { '@/lib/intake': intake, '@/lib/serverClock': { serverNowMs: (n = Date.now()) => n } });
const rules = rulesWith();
const t = (k: string, o?: any) => (o ? `${k}:${JSON.stringify(o)}` : k);

const member = (o: any = {}) => ({ id: 'm1', name: 'Ana', role: 'parent', relation: 'Mom', color: '#000', userId: 'u1', status: 'active', ...o });
const link = (o: any = {}) => ({ id: 'l1', familyId: 'f1', orgId: 'o1', status: 'active', scopes: {}, guidance: '', createdAt: '2026-11-01T00:00:00Z', kind: 'ongoing', ...o });
const template = (o: any = {}) => ({ orgId: 'o1', questions: [{ id: 'substances', key: 'substances' }, { id: 'c1', text: 'Anything else?' }], agreement: 'We meet weekly.', policy: '24 hours notice.', version: 3, updatedAt: '2026-11-19T00:00:00Z', ...o });
const response = (o: any = {}) => ({ id: 'r1', orgId: 'o1', familyId: 'f1', memberId: 'm1', version: 3, questions: template().questions, answers: { substances: 'Alcohol <and> pills' }, agreement: 'We meet weekly.', policy: '24 hours notice.', signedName: 'Ana Rivera', signedAt: '2026-11-20T15:00:00Z', ...o });

test('who fills in the intake: a family helper with an account in a live family, never the person in recovery or a professional', () => {
  assert.equal(rules.isIntakeHelper(member(), 'synced'), true);
  for (const role of ['parent', 'spouse', 'sibling', 'child', 'grandparent']) assert.equal(rules.isIntakeHelper(member({ role }), 'synced'), true, role);
  assert.equal(rules.isIntakeHelper(member({ role: 'recovery' }), 'synced'), false, 'recovery');
  assert.equal(rules.isIntakeHelper(member({ role: 'professional' }), 'synced'), false, 'professional in the family');
  assert.equal(rules.isIntakeHelper(member({ userId: undefined }), 'synced'), false, 'placeholder');
  assert.equal(rules.isIntakeHelper(member({ left: true }), 'synced'), false, 'left');
  assert.equal(rules.isIntakeHelper(member({ status: 'pending' }), 'synced'), false, 'pending');
  for (const mode of ['demo', 'offline', 'pro', 'proDemo']) assert.equal(rules.isIntakeHelper(member(), mode), false, mode);
});

test('only live ongoing connections ask for an intake; only the active owner edits it', () => {
  const now = Date.parse('2026-11-20T12:00:00Z');
  const care = { links: [link(), link({ id: 'l2', orgId: 'o2', kind: 'crisis', expiresAt: '2026-11-21T00:00:00Z' }), link({ id: 'l3', orgId: 'o3', status: 'revoked' }), link({ id: 'l4', orgId: 'o4', kind: undefined }), link({ id: 'l5', orgId: 'o1' })], orgs: [] };
  assert.deepEqual(rules.ongoingOrgIds(care, now), ['o1', 'o4']);
  assert.deepEqual(rules.ongoingOrgIds(undefined, now), []);
  const staff = [{ id: 'own', role: 'owner', status: 'active' }, { id: 'sam', role: 'staff', status: 'active' }, { id: 'new', role: 'owner', status: 'pending' }];
  assert.equal(rules.isIntakeOwner({ meId: 'own', staff }), true);
  assert.equal(rules.isIntakeOwner({ meId: 'sam', staff }), false);
  assert.equal(rules.isIntakeOwner({ meId: 'new', staff }), false);
  assert.equal(rules.isIntakeOwner(null), false);
  assert.equal(rules.hasIntake(null), false);
  assert.equal(rules.hasIntake(template({ questions: [], agreement: ' ', policy: '' })), false, 'an empty template asks nothing');
  assert.equal(rules.hasIntake(template({ questions: [], agreement: '', policy: 'Fees' })), true);
});

test("the editor's draft: stable ids, at most 30 questions, own questions need text, and what save_intake_template gets", () => {
  let d = rules.draftFrom(template({ questions: [{ id: 'q7', key: 'goals' }] }));
  d = rules.toggleLibrary(d, 'substances');
  assert.deepEqual(d.questions, [{ id: 'q7', key: 'goals' }, { id: 'substances', key: 'substances' }]);
  d = rules.toggleLibrary(d, 'goals');
  assert.deepEqual(d.questions, [{ id: 'substances', key: 'substances' }], 'off keeps the rest');
  d = rules.addOwn(d, 'c-1');
  assert.deepEqual(rules.draftProblems(d), ['blank']);
  d = rules.editOwn(d, 'c-1', '  Who referred you?  ');
  assert.deepEqual(rules.draftProblems(d), []);
  assert.deepEqual(rules.cleanDraft(d).questions, [{ id: 'substances', key: 'substances' }, { id: 'c-1', text: 'Who referred you?' }]);
  assert.equal(rules.addOwn(d, 'c-1'), d, 'an id is never reused');
  // Full at 30: nothing more is added, library or own.
  let full = rules.draftFrom(null);
  for (let i = 0; i < INTAKE_MAX.questions; i++) full = rules.addOwn(full, `c${i}`);
  assert.equal(full.questions.length, 30);
  assert.equal(rules.isFull(full), true);
  assert.equal(rules.addOwn(full, 'c99').questions.length, 30);
  assert.equal(rules.toggleLibrary(full, 'goals').questions.length, 30);
  assert.deepEqual(rules.draftProblems({ ...full, questions: [...full.questions, { id: 'x', text: 'one more' }].map((q: any) => ({ ...q, text: 'q' })) }), ['tooMany']);
  assert.deepEqual(rules.draftProblems({ questions: [{ id: 'a', text: 'x'.repeat(301) }], agreement: '', policy: '' }), ['tooLong']);
  assert.deepEqual(rules.draftProblems({ questions: [], agreement: 'x'.repeat(20001), policy: '' }), ['tooLong']);
  assert.deepEqual(rules.draftProblems({ questions: [], agreement: ' ', policy: '' }), ['empty']);
  assert.equal(rules.sameDraft({ questions: [], agreement: 'a ', policy: '' }, { questions: [], agreement: 'a', policy: '' }), true);
});

test('answers sent are only the current questions, trimmed; a name to sign has two letters; pending = an intake not yet submitted', () => {
  assert.deepEqual(rules.answersFor(template().questions, { substances: ' Alcohol ', c1: '   ', old: 'gone' }), { substances: 'Alcohol' });
  assert.equal(rules.nameOk(' A '), false);
  assert.equal(rules.nameOk('Al'), true);
  assert.deepEqual(rules.pendingOrgs([
    { orgId: 'o1', template: template(), mine: null },
    { orgId: 'o2', template: template(), mine: response() },
    { orgId: 'o3', template: null, mine: null },
  ]), ['o1']);
  assert.equal(rules.questionLabel({ id: 'x', key: 'substances' }, t), 'intake:library.substances');
  assert.equal(rules.questionLabel({ id: 'x', text: 'Own' }, t), 'Own');
});

test('the signed copy escapes what families and practices typed', () => {
  const html = rules.intakeHtml({ practice: 'Harbor <Care>', family: 'The "Riveras"', member: 'Ana', response: response({ signedName: "Ana <script>alert('x')</script>" }), signedAt: 'Nov 20, 2026 3:00 PM', t });
  assert.ok(!html.includes('<script>'), 'no markup from what was typed');
  assert.match(html, /Harbor &lt;Care&gt;/);
  assert.match(html, /The &quot;Riveras&quot;/);
  assert.match(html, /Alcohol &lt;and&gt; pills/);
  assert.match(html, /intake:library\.substances/);
  assert.match(html, /We meet weekly\./);
  assert.match(html, /24 hours notice\./);
  assert.match(html, /Nov 20, 2026 3:00 PM/);
  assert.match(html, /intake:print\.noAnswer/, 'the unanswered question says so');
});

/* ---------- Screens ---------- */
function harness(o: { mode?: string; me?: any; staffMe?: string; links?: any[]; tpl?: any; mine?: any; list?: any[]; submitErr?: string[] } = {}) {
  const { react, jsx, render } = miniReact();
  const calls: any[] = [];
  const pushed: string[] = [];
  const printed: string[] = [];
  let tpl = o.tpl === undefined ? template() : o.tpl;
  const submitErr = [...(o.submitErr ?? [])];
  const intake = {
    ...realIntake,
    intakeTemplate: async (org: string) => (calls.push(['template', org]), tpl),
    myIntake: async (...a: any[]) => (calls.push(['mine', ...a]), o.mine ?? null),
    familyIntakes: async (...a: any[]) => (calls.push(['family', ...a]), o.list ?? []),
    submitIntake: async (...a: any[]) => {
      calls.push(['submit', ...a]);
      const e = submitErr.shift();
      if (e) throw new Error(e);
    },
    saveIntakeTemplate: async (...a: any[]) => (calls.push(['save', ...a]), 4),
  };
  const staff = [{ id: 'own', role: 'owner', status: 'active' }, { id: 'sam', role: 'staff', status: 'active' }];
  const pro = { org: { id: 'o1', name: 'Harbor Care' }, meId: o.staffMe ?? 'own', staff };
  const state = { familyId: 'f1', familyName: 'The Riveras', members: [], care: { links: o.links ?? [link()], orgs: [{ id: 'o1', name: 'Harbor Care', kind: 'interventionist' }] } };
  const common = {
    react, 'react/jsx-runtime': { jsx, jsxs: jsx, Fragment: 'F' }, '@expo/vector-icons': { Ionicons: 'Ionicons' },
    'expo-router': { router: { push: (p: string) => pushed.push(p) }, useFocusEffect: (fn: () => any) => react.useEffect(fn, [fn]), Stack: { Screen: 'StackScreen' } },
    'react-i18next': { useTranslation: () => ({ t }) }, 'react-native': { View: 'View', Switch: 'Switch' },
    '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }), '@/components/useBusy': loadModule('src/components/useBusy.ts', { react }),
    '@/lib/dates': { dayKey: () => '2026-11-20', fmtDayYear: () => 'Nov 20, 2026', fmtTime: () => '3:00 PM' }, '@/lib/intake': intake,
    '@/lib/limits': loadModule('src/lib/limits.ts', {}), '@/store/FamilyStore': { useFamily: () => ({ state, me: o.me ?? member(), mode: o.mode ?? 'synced' }) },
    '@/store/ProStore': { usePro: () => ({ pro }) }, '@/theme': { colors: {}, space: () => 0 },
  };
  const ruleMod = rulesWith(intake);
  const parts = loadModule('src/components/intake/IntakeParts.tsx', { ...common, './intakeRules': ruleMod, './printHtml': { printHtml: async (h: string) => (printed.push(h), true) } });
  const editor = () => loadModule('app/pro/intake.tsx', {
    ...common, '@/components/intake/intakeRules': ruleMod, '@/components/pro/ProNotLoaded': { ProNotLoaded: 'ProNotLoaded' },
    '@/components/unsavedChanges': { useUnsavedGuard() {} }, '@/lib/id': { uid: () => 'new-id' },
  }).default;
  const settle = async (C: any) => { render(C); await tick(); await tick(); await tick(); return render(C); };
  return { parts, editor, render, settle, calls, pushed, printed, setTpl: (x: any) => { tpl = x; } };
}
const btn = (tree: any, title: string) => nodes(tree).find((n) => n.type === 'Button' && n.props.title === title);

test('Practice tab: the owner of a live practice opens the editor; staff read a line; the demo explains', async () => {
  let h = harness({ mode: 'pro' });
  let tree = await h.settle(h.parts.IntakeSetupSection);
  assert.match(texts(tree).join('\n'), /setup\.isSet:\{"version":3\}/);
  btn(tree, 'setup.edit').props.onPress();
  assert.deepEqual(h.pushed, ['/pro/intake']);
  h = harness({ mode: 'pro', staffMe: 'sam', tpl: null });
  tree = await h.settle(h.parts.IntakeSetupSection);
  assert.match(texts(tree).join('\n'), /setup\.notSet/);
  assert.match(texts(tree).join('\n'), /setup\.staffBody/);
  assert.equal(btn(tree, 'setup.start'), undefined, 'staff: no button');
  h = harness({ mode: 'proDemo' });
  tree = await h.settle(h.parts.IntakeSetupSection);
  assert.match(texts(tree).join('\n'), /setup\.demo/);
  assert.deepEqual(h.calls, [], 'the demo reads nothing');
});

test('the editor: only the owner of a live practice edits; saving sends the cleaned draft and shows the new version', async () => {
  for (const [o, line] of [[{ mode: 'pro', staffMe: 'sam' }, 'editor.notOwner'], [{ mode: 'proDemo' }, 'editor.demo']] as const) {
    const h = harness(o);
    const tree = await h.settle(h.editor());
    assert.match(texts(tree).join('\n'), new RegExp(line.replace('.', '\\.')));
    assert.equal(btn(tree, 'editor.save'), undefined);
    assert.deepEqual(h.calls, [], 'not read');
  }
  const h = harness({ mode: 'pro' });
  const Editor = h.editor();
  let tree = await h.settle(Editor);
  assert.equal(btn(tree, 'editor.save').props.disabled, true, 'nothing changed yet');
  const toggles = nodes(tree).filter((n) => n.type === 'Switch');
  assert.equal(toggles.length, INTAKE_LIBRARY.length, 'every template question is a toggle');
  assert.equal(toggles.find((n) => n.props.accessibilityLabel === 'library.substances').props.value, true);
  toggles.find((n) => n.props.accessibilityLabel === 'library.goals').props.onValueChange(true);
  tree = h.render(Editor);
  await btn(tree, 'editor.save').props.onPress();
  const save = h.calls.find((c) => c[0] === 'save');
  assert.deepEqual(save, ['save', [{ id: 'substances', key: 'substances' }, { id: 'c1', text: 'Anything else?' }, { id: 'goals', key: 'goals' }], 'We meet weekly.', '24 hours notice.']);
  tree = await h.settle(Editor);
  assert.match(texts(tree).join('\n'), /editor\.saved:\{"version":4\}/);
  assert.match(readFileSync('app/pro/_layout.tsx', 'utf8'), /<Stack\.Screen name="intake" \/>/);
});

test("the intake card is for helpers only; recovery and professionals see nothing and read nothing", async () => {
  for (const role of ['recovery', 'professional']) {
    const h = harness({ me: member({ role }) });
    const tree = await h.settle(() => h.parts.IntakeCard({ orgId: 'o1' }));
    assert.equal(tree, null, role);
    assert.deepEqual(h.calls, [], `${role}: no read`);
    const p = harness({ me: member({ role }) });
    assert.equal(await p.settle(p.parts.IntakePrompt), null);
    assert.deepEqual(p.calls, []);
  }
  const crisis = harness({ links: [link({ kind: 'crisis' })] });
  assert.equal(await crisis.settle(() => crisis.parts.IntakeCard({ orgId: 'o1' })), null, 'an SOS session has no intake');
  assert.deepEqual(crisis.calls, []);
});

test('a helper fills in, signs and sends with the version read; a changed intake is read again with the answers kept', async () => {
  const h = harness({ submitErr: ['errors.changed'] });
  const Card = () => h.parts.IntakeCard({ orgId: 'o1' });
  let tree = await h.settle(Card);
  assert.match(texts(tree).join('\n'), /card\.ask:\{"practice":"Harbor Care"\}/);
  btn(tree, 'card.start').props.onPress();
  tree = h.render(Card);
  const shown = texts(tree).join('\n');
  for (const s of ['intake:library.substances', 'Anything else?', 'We meet weekly.', '24 hours notice.', 'card.consent:{"practice":"Harbor Care"}']) assert.ok(shown.includes(s), s);
  const fields = nodes(tree).filter((n) => n.type === 'Field');
  fields.find((n) => n.props.accessibilityLabel === 'intake:library.substances').props.onChangeText('Alcohol');
  fields.find((n) => n.props.label === 'card.nameLabel').props.onChangeText('Ana Rivera');
  tree = h.render(Card);
  h.setTpl(template({ version: 4 }));
  await btn(tree, 'card.sign').props.onPress();
  assert.deepEqual(h.calls.find((c) => c[0] === 'submit'), ['submit', 'f1', 'o1', { substances: 'Alcohol' }, 'Ana Rivera', 3]);
  tree = await h.settle(Card);
  assert.match(texts(tree).join('\n'), /errors\.changed/);
  assert.equal(nodes(tree).find((n) => n.type === 'Field' && n.props.accessibilityLabel === 'intake:library.substances').props.value, 'Alcohol', 'kept');
  await btn(tree, 'card.sign').props.onPress();
  assert.deepEqual(h.calls.filter((c) => c[0] === 'submit')[1], ['submit', 'f1', 'o1', { substances: 'Alcohol' }, 'Ana Rivera', 4], 'signed against the new version');
});

test('a submitted intake shows when it was signed and can be updated; Today asks only for one not yet submitted', async () => {
  const h = harness({ mine: response({ version: 2 }) });
  const tree = await h.settle(() => h.parts.IntakeCard({ orgId: 'o1' }));
  const shown = texts(tree).join('\n');
  assert.match(shown, /card\.signedOn:\{"date":"Nov 20, 2026","name":"Ana Rivera"\}/);
  assert.match(shown, /card\.newer/, 'signed an older version');
  assert.ok(btn(tree, 'card.update'));
  assert.equal(await h.settle(h.parts.IntakePrompt), null, 'already submitted: Today says nothing');
  const p = harness();
  const prompt = await p.settle(p.parts.IntakePrompt);
  assert.match(texts(prompt).join('\n'), /prompt\.title:\{"practice":"Harbor Care"\}/);
  btn(prompt, 'prompt.open').props.onPress();
  assert.deepEqual(p.pushed, ['/tools/professional/o1']);
  const none = harness({ links: [] });
  assert.equal(await none.settle(none.parts.IntakePrompt), null);
  assert.deepEqual(none.calls, [], 'no connection: nothing read');
});

test("the family file's Intake tab lists each helper's intake and prints the signed agreement", async () => {
  const h = harness({ mode: 'pro', list: [response()] });
  const row = { c: { link: link(), family: { familyName: 'The Riveras', members: [member()] } } };
  const tree = await h.settle(() => h.parts.ProIntake({ row }));
  const shown = texts(tree).join('\n');
  assert.match(shown, /Ana\n/);
  assert.match(shown, /pro\.signed:\{"name":"Ana Rivera","date":"Nov 20, 2026 3:00 PM"\}/);
  assert.match(shown, /Alcohol <and> pills/);
  assert.match(shown, /pro\.noAnswer/);
  assert.ok(h.calls.length >= 1 && h.calls.every((c) => JSON.stringify(c) === '["family","f1","o1"]'), 'this family, this practice');
  await btn(tree, 'pro.print').props.onPress();
  assert.equal(h.printed.length, 1);
  assert.match(h.printed[0], /Harbor Care/);
  assert.match(h.printed[0], /The Riveras/);
  const empty = harness({ mode: 'pro', list: [] });
  assert.ok(nodes(await empty.settle(() => empty.parts.ProIntake({ row }))).find((n) => n.type === 'Empty'));
  const demo = harness({ mode: 'proDemo' });
  assert.match(texts(await demo.settle(() => demo.parts.ProIntake({ row }))).join('\n'), /pro\.demo/);
  assert.deepEqual(demo.calls, []);
});

/* ---------- Words ---------- */
const keysOf = (o: any, p = ''): string[] => Object.entries(o).flatMap(([k, v]) => (v && typeof v === 'object' ? keysOf(v, `${p}${k}.`) : [`${p}${k}`]));
const at = (o: any, k: string) => k.split('.').reduce((x, y) => x?.[y], o);

test('intake: English and Spanish match, with every library question, every mapped error and every key the screens use', () => {
  const en = JSON.parse(readFileSync('src/locales/en/intake.json', 'utf8'));
  const es = JSON.parse(readFileSync('src/locales/es/intake.json', 'utf8'));
  assert.deepEqual(keysOf(es).sort(), keysOf(en).sort());
  const ph = (s: string) => (s.match(/\{\{\w+\}\}/g) ?? []).sort();
  for (const k of keysOf(en)) {
    assert.deepEqual(ph(at(es, k)), ph(at(en, k)), k);
    assert.ok(String(at(es, k)).trim(), `es ${k}`);
  }
  for (const k of INTAKE_LIBRARY) {
    assert.match(at(en, `library.${k}`), /\?$/, `en library.${k} is a question`);
    assert.match(at(es, `library.${k}`), /^¿.*\?$/, `es library.${k} is a question`);
  }
  const mapped = [...readFileSync('src/lib/errors.ts', 'utf8').matchAll(/'intake:(errors\.\w+)'/g)].map((m) => m[1]);
  assert.deepEqual(mapped.sort(), ['errors.changed', 'errors.helpersOnly', 'errors.none', 'errors.ownerOnly', 'errors.questions']);
  for (const k of mapped) assert.ok(at(en, k) && at(es, k), k);
  for (const f of ['src/components/intake/IntakeParts.tsx', 'src/components/intake/intakeRules.ts', 'app/pro/intake.tsx']) {
    for (const [, k] of readFileSync(f, 'utf8').matchAll(/\bt\('(?:intake:)?([a-zA-Z.]+)'/g)) assert.ok(at(en, k) !== undefined, `${f}: ${k}`);
  }
  for (const p of ['tooMany', 'blank', 'tooLong', 'empty']) assert.ok(at(en, `editor.problems.${p}`), p);
});
