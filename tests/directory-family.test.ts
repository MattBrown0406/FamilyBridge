// "Find a professional", the family's side (November 20): a safety question first, a short questionnaire, listings,
// requests for help and reviews. The database decides who is shown (supabase/migrations/20261123000000_directory.sql);
// these hold the app's side: a family whose loved one is in treatment or early recovery is only offered help for the
// family, what a request shares is said before it's sent, and the wording exists in both languages.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { loadModule, tick } from './helpers/module';

const json = (p: string) => JSON.parse(readFileSync(p, 'utf8'));
const en = json('src/locales/en/directory.json');
const es = json('src/locales/es/directory.json');
const screenSrc = readFileSync('app/tools/find-professional.tsx', 'utf8');
const rateSrc = readFileSync('src/components/directory/RateProfessionals.tsx', 'utf8');
const pickerSrc = readFileSync('src/components/directory/StatePicker.tsx', 'utf8');

const calls: { name: string; args: any }[] = [];
const supabase = { rpc: async (name: string, args: any) => { calls.push({ name, args }); return { data: 'r1', error: null }; } };
const lib = loadModule('src/lib/directory.ts', { '@/i18n': { __esModule: true, default: { t: (k: string) => k } }, '@/lib/errors': { friendlyError: (m: string) => m }, '@/lib/supabase': { supabase } });

const el = (type: any, props: any) => ({ type, props });
const stub = new Proxy({}, { get: (_o, k) => (k === '__esModule' ? false : String(k)) });
const screen = loadModule('app/tools/find-professional.tsx', {
  '@expo/vector-icons': { Ionicons: 'I' }, 'expo-router': { Stack: { Screen: 'S' }, router: { push() {} }, useFocusEffect() {} },
  react: { useCallback: (f: any) => f, useRef: (v: any) => ({ current: v }), useState: (v: any) => [typeof v === 'function' ? v() : v, () => {}] },
  'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' }, 'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) },
  'react-native': { Pressable: 'P', View: 'V' }, '@/components/callNumber': { callNumber() {} }, '@/components/ConfirmButton': { ConfirmButton: 'CB' },
  '@/components/ui': stub, '@/components/useBusy': { useBusy: () => ({ busy: false, guard: (f: any) => f() }) }, '@/lib/dates': { fmtWhen: () => '' },
  '@/lib/directory': lib, '@/lib/errors': { friendlyError: () => 'generic' }, '@/store/careMap': { isLinkLive: () => true },
  '@/store/FamilyStore': { useFamily: () => ({}) }, '@/store/useCare': { useCare: () => ({}) }, '@/theme': { colors: {}, radius: {}, space: () => 0 },
});

const keys = (o: any, pre = ''): string[] => Object.entries(o).flatMap(([k, v]) => (v && typeof v === 'object' ? keys(v, `${pre}${k}.`) : [`${pre}${k}`]));
const at = (o: any, path: string) => path.split('.').reduce((x, k) => x?.[k], o);
const holes = (s: string) => [...s.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]).sort();

test('a loved one in treatment or early recovery: only coaching and therapy are offered, never intervention or counseling', () => {
  for (const stage of ['in_treatment', 'early_recovery']) assert.deepEqual(lib.helpForStage(stage), ['coaching', 'therapy'], stage);
  for (const stage of ['still_using', 'considering', 'long_recovery', 'unsure']) assert.deepEqual(lib.helpForStage(stage), lib.HELP_KINDS, stage);
  // Kinds picked at another stage are dropped when the stage changes (the search always matches what's offered).
  const all = ['intervention', 'coaching', 'therapy', 'counseling'];
  for (const stage of ['in_treatment', 'early_recovery']) {
    const a = screen.buildAnswers({ stage, help: all, usState: 'TX', prefs: [] });
    assert.deepEqual(a.help, ['coaching', 'therapy']);
    assert.equal(screen.buildAnswers({ stage, help: ['intervention', 'counseling'], usState: 'TX', prefs: [] }), null, 'nothing left to search for');
  }
  assert.deepEqual(screen.buildAnswers({ stage: 'still_using', help: all, usState: 'TX', prefs: [] }).help, all);
  // The screen shows the stage's options and filters the picked ones on a stage change.
  assert.match(screenSrc, /const offered = stage \? helpForStage\(stage\) : \[\];/);
  assert.match(screenSrc, /<MultiChips options=\{offered\}/);
  assert.match(screenSrc, /const pickStage = \(s: LovedOneStage\) => \{\s+setStage\(s\);\s+const allowed = helpForStage\(s\);\s+setHelp\(\(h\) => h\.filter\(\(x\) => allowed\.includes\(x\)\)\);/);
  // ...and says so kindly.
  assert.match(screenSrc, /familyOnly \? \(/);
  assert.match(en.help.familyOnly, /help for you and your family/);
  assert.match(en.help.familyOnly, /not other treatment/);
});

test('answers: incomplete is null; insurance only with therapy or counseling; the preferences as chosen', () => {
  assert.equal(screen.buildAnswers({ stage: null, help: ['coaching'], usState: 'TX', prefs: [] }), null);
  assert.equal(screen.buildAnswers({ stage: 'unsure', help: ['coaching'], usState: null, prefs: [] }), null);
  assert.equal(screen.buildAnswers({ stage: 'unsure', help: [], usState: 'TX', prefs: [] }), null);
  const full = screen.buildAnswers({ stage: 'unsure', help: ['therapy'], usState: 'OK', prefs: ['telehealth', 'spanish', 'insurance'] });
  assert.deepEqual(full, { stage: 'unsure', help: ['therapy'], state: 'OK', telehealth: true, inPerson: false, spanish: true, insurance: true });
  assert.equal(screen.buildAnswers({ stage: 'unsure', help: ['coaching'], usState: 'OK', prefs: ['insurance'] }).insurance, false);
  assert.deepEqual(screen.prefOptions(['coaching']), ['telehealth', 'inPerson', 'spanish']);
  assert.deepEqual(screen.prefOptions(['coaching', 'counseling']), ['telehealth', 'inPerson', 'spanish', 'insurance']);
});

test('a request shares the answers searched with and the message, nothing else, after saying so in both languages', async () => {
  calls.length = 0;
  const answers = { stage: 'in_treatment', help: ['coaching'], state: 'TX', telehealth: true, inPerson: false, spanish: false, insurance: false };
  await lib.sendRequest('f1', 's1', answers, 'hello');
  assert.deepEqual(calls, [{ name: 'send_directory_request', args: { p_family: 'f1', p_staff: 's1', p_state: 'TX', p_answers: answers, p_message: 'hello' } }]);
  assert.match(screenSrc, /await sendRequest\(familyId, askFor\.staffId, searched, message\.trim\(\)\.slice\(0, MESSAGE_MAX\)\);/);
  assert.match(screenSrc, /t\('ask\.consent', \{ name: askFor\.name, practice: askFor\.orgName \}\)/);
  assert.match(en.ask.consent, /your first name, your family's name, your answers to these questions and this message with \{\{name\}\} and their practice, \{\{practice\}\}/);
  assert.match(es.ask.consent, /tu nombre de pila, el nombre de tu familia, tus respuestas a estas preguntas y este mensaje con \{\{name\}\} y su consulta, \{\{practice\}\}/);
  // The server's refusal (three waiting, already asked) is shown as it came back.
  assert.match(screenSrc, /setSendErr\(e instanceof Error \? e\.message : friendlyError\(null\)\)/);
});

test('safety first: "yes" shows crisis help and never searches; every result page says it is not for emergencies', () => {
  assert.match(screenSrc, /useState<Step>\('safety'\)/);
  assert.match(screenSrc, /title=\{t\('safety\.yes'\)\} onPress=\{\(\) => setStep\('danger'\)\}/);
  const danger = screenSrc.slice(screenSrc.indexOf("{step === 'danger' ?"), screenSrc.indexOf("{step === 'stage' ?"));
  assert.match(danger, /callNumber\('tel:911'\)/);
  assert.match(danger, /router\.push\('\/tools\/crisis'\)/);
  assert.doesNotMatch(danger, /runSearch|searchDirectory/);
  // Only the last step searches.
  assert.equal(screenSrc.match(/runSearch\b/g)!.length, 3);
  const results = screenSrc.slice(screenSrc.indexOf("{step === 'results' ?"));
  assert.match(results, /t\('trust\.noKickbacks'\)/);
  assert.match(results, /t\('trust\.order'\)/);
  assert.match(results, /t\('trust\.notEmergency'\)/);
  // The founder disclosure is generic: no names.
  for (const l of [en, es]) assert.doesNotMatch(l.trust.order, /Matt|Brown|Freedom/);
  assert.match(en.trust.noKickbacks, /no payment from treatment programs for placements/);
  for (const l of [en, es]) assert.doesNotMatch(JSON.stringify(l), /doctor|médic[oa] (lo|la|los) revis/i);
});

test('demo and offline: an explanation instead of a server call; requests and reviews are read only when synced', () => {
  assert.match(screenSrc, /const live = mode === 'synced' && !!familyId;/);
  assert.match(screenSrc, /if \(!live\) \{\s+setResults\(null\);\s+return;\s+\}\s+const n = \+\+searchN\.current;/);
  assert.match(screenSrc, /t\(demo \? \(process\.env\.EXPO_PUBLIC_DEMO_SITE === '1' \? 'demoSite' : 'demo'\) : 'offline'\)/);
  assert.match(screenSrc, /if \(!live \|\| !familyId\) return;\s+const n = \+\+reqN\.current;/);
  assert.match(rateSrc, /const live = mode === 'synced' && !!familyId;/);
});

test('requests: withdraw while waiting; once accepted, the note and Connect with the code (parents and partners only)', () => {
  // Only the person who asked can take it back (the server holds to it).
  assert.match(screenSrc, /r\.status === 'sent' && mine \? \(\s+<ConfirmButton title=\{t\('requests\.withdraw'\)\}/);
  assert.match(screenSrc, /mine=\{\(!!me && r\.memberId === me\.id\) \|\| canDecide\}/);
  assert.match(screenSrc, /r\.connectCode && canConnect \?/);
  assert.match(screenSrc, /router\.push\(\{ pathname: '\/tools\/professionals', params: \{ code: r\.connectCode! \} \}\)/);
  assert.match(screenSrc, /canConnect=\{canDecide\}/);
  // Our Professionals looks a code from its route up by itself (and only a parent or partner can connect there).
  const pros = readFileSync('app/tools/professionals.tsx', 'utf8');
  assert.match(pros, /const params = useLocalSearchParams<\{ code\?: string \}>\(\);/);
  assert.match(pros, /if \(!loaded \|\| !canDecide \|\| !prefilled\.current/);
  // ...and opens the directory from the top.
  assert.match(pros, /router\.push\('\/tools\/find-professional'\)/);
});

test('entry points: Our Professionals and the Tools list (helpers only)', () => {
  const tools = readFileSync('src/data/tools.ts', 'utf8');
  assert.match(tools, /\{ key: 'directory', icon: 'compass', color: colors\.bridge, href: '\/tools\/find-professional', group: 'samePage', helpersOnly: true \}/);
  for (const l of ['en', 'es']) {
    const t = json(`src/locales/${l}/tools.json`);
    assert.ok(t.items.directory.title && t.items.directory.blurb, l);
  }
});

test('reviews: on the practice page, nothing when the server lists no one, and what a review shows is said first', async () => {
  const page = readFileSync('app/tools/professional/[orgId].tsx', 'utf8');
  assert.equal(page.match(/<RateProfessionals orgId=\{orgId\} \/>/g)!.length, 2);
  assert.match(en.rate.intro, /only your first name and state/);
  assert.match(en.rate.intro, /never include anyone's private details/);
  assert.match(es.rate.intro, /nombre de pila y tu estado/);
  assert.match(rateSrc, /maxLength=\{REVIEW_MAX\}/);
  assert.match(rateSrc, /export const REVIEW_MAX = 1000;/);
  assert.match(rateSrc, /await saveReview\(familyId, row\.staffId, rating, body\.trim\(\)\.slice\(0, REVIEW_MAX\), usState\)/);

  // Mounted with a small hook runner: rows for another practice don't count; an empty list renders nothing.
  const mount = (rows: any[]) => {
    const slots: any[] = []; let i = 0; const effects: (() => void)[] = [];
    const react = {
      useState: (v: any) => { const k = i++; if (!(k in slots)) slots[k] = typeof v === 'function' ? v() : v; return [slots[k], (n: any) => { slots[k] = typeof n === 'function' ? n(slots[k]) : n; }]; },
      useRef: (v: any) => { const k = i++; if (!(k in slots)) slots[k] = { current: v }; return slots[k]; },
      useEffect: (f: () => void) => { effects.push(f); },
    };
    const mod = loadModule('src/components/directory/RateProfessionals.tsx', {
      '@expo/vector-icons': { Ionicons: 'I' }, react, 'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' },
      'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) }, 'react-native': { View: 'V' }, '@/components/ChoicePressable': { ChoicePressable: 'CP' },
      '@/components/directory/StatePicker': { StatePicker: 'SP' }, '@/components/ui': stub, '@/components/useBusy': { useBusy: () => ({ busy: false, guard: (f: any) => f() }) },
      '@/lib/directory': { reviewable: async () => rows, saveReview: async () => {} }, '@/lib/errors': { friendlyError: () => 'generic' },
      '@/store/FamilyStore': { useFamily: () => ({ state: { familyId: 'f1' }, mode: 'synced' }) }, '@/theme': { colors: {}, space: () => 0 },
    });
    const render = () => { i = 0; effects.length = 0; const tree = mod.RateProfessionals({ orgId: 'o1' }); const run = [...effects]; return { tree, run }; };
    return { render };
  };
  const none = mount([{ staffId: 's', staffName: 'Sam', orgId: 'other', orgName: 'Other', reviewId: null, rating: null, body: null }]);
  const first = none.render(); first.run.forEach((f) => f()); await tick();
  assert.equal(none.render().tree, null);
  const some = mount([{ staffId: 's', staffName: 'Sam', staffTitle: '', orgId: 'o1', orgName: 'Hope', reviewId: null, rating: null, body: null }]);
  const r1 = some.render(); assert.equal(r1.tree, null); r1.run.forEach((f) => f()); await tick();
  assert.notEqual(some.render().tree, null);
});

test('en and es: the same keys and the same placeholders; every key the screens use exists; states by full name', () => {
  assert.deepEqual(keys(es).sort(), keys(en).sort());
  for (const k of keys(en)) assert.deepEqual(holes(at(es, k)), holes(at(en, k)), k);
  for (const s of lib.US_STATES) assert.ok(en.states[s] && es.states[s], s);
  const used = new Set<string>();
  for (const src of [screenSrc, rateSrc, pickerSrc]) {
    for (const m of src.matchAll(/\bt\('([\w.]+)'/g)) used.add(m[1]);
    // Keys built from a list: stage.${s}, help.${h}, help.about.${h}, prefs.${p}, roles.${r}, langs.${x}, requests.status.${r.status}.
  }
  for (const k of used) if (!k.includes(':')) assert.ok(at(en, k) !== undefined || at(en, `${k}_one`) !== undefined, `missing en key ${k}`);
  for (const s of lib.STAGES) assert.ok(en.stage[s] && es.stage[s], s);
  for (const h of lib.HELP_KINDS) assert.ok(en.help[h] && en.help.about[h] && es.help.about[h], h);
  for (const r of lib.LISTING_ROLES) assert.ok(en.roles[r] && es.roles[r], r);
  for (const s of ['sent', 'accepted', 'declined', 'withdrawn']) assert.ok(en.requests.status[s], s);
  for (const p of screen.PREFS) assert.ok(en.prefs[p], p);
  // Spanish speaks to the reader as tú, in the feminine where a word is about her.
  assert.match(es.stage.unsure, /segura/);
  assert.doesNotMatch(JSON.stringify(es), /\busted\b/i);
  // No hard-coded words on the screens: text goes through t().
  for (const src of [screenSrc, rateSrc, pickerSrc]) assert.doesNotMatch(src, />\s*[A-Z][a-z]+ [a-z]+[^<{]*</);
});
