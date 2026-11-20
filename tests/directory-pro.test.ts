// "Find a professional", the practice side (November 20): a professional's own listing (a therapist or counselor needs a
// license number and the states it's valid in, and every save confirms no payment from treatment programs), families'
// requests in Messages (answered only by the professional asked or the practice's owner), and the admin's review.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { loadModule, tick } from './helpers/module';
import { miniReact, nodes, texts } from './helpers/miniReact';

const directory = (supabase: any = null) =>
  loadModule('src/lib/directory.ts', { '@/i18n': { __esModule: true, default: { t: (k: string) => k } }, '@/lib/errors': { friendlyError: (m: string) => m }, '@/lib/supabase': { supabase } });
const rules = loadModule('src/lib/listingRules.ts', { '@/lib/directory': directory() });

const base = (o: any = {}) => ({ ...rules.listingDraft(null), roles: ['interventionist', 'family_coach'], noKickbacks: true, ...o });

test('a therapist or counselor needs a license number and licensed states; an interventionist or coach does not', () => {
  assert.deepEqual(rules.listingProblems(base()), [], 'interventionist and family coach, by video');
  for (const role of ['therapist', 'counselor']) {
    assert.deepEqual(rules.listingProblems(base({ roles: [role] })), ['license', 'licensedStates'], role);
    assert.deepEqual(rules.listingProblems(base({ roles: [role], licenseNumber: '   ', licensedStates: ['TX'] })), ['license'], `${role}: a blank number`);
    assert.deepEqual(rules.listingProblems(base({ roles: [role], licenseNumber: 'LCDC-123', licensedStates: [] })), ['licensedStates'], `${role}: no states`);
    assert.deepEqual(rules.listingProblems(base({ roles: ['interventionist', role], licenseNumber: 'LCDC-123', licensedStates: ['TX'] })), [], role);
  }
  assert.equal(rules.needsLicense(['family_coach']), false);
  assert.equal(rules.needsLicense(['family_coach', 'counselor']), true);
});

test('the rest of the form: a role, somewhere to be found, a language, the lengths, and the no-kickbacks box every save', () => {
  assert.deepEqual(rules.listingProblems(base({ roles: [] })), ['roles']);
  assert.deepEqual(rules.listingProblems(base({ telehealth: false, inPerson: false })), ['where']);
  assert.deepEqual(rules.listingProblems(base({ telehealth: false, inPerson: true, servesStates: [] })), ['where']);
  assert.deepEqual(rules.listingProblems(base({ telehealth: false, inPerson: true, servesStates: ['CA'] })), []);
  assert.deepEqual(rules.listingProblems(base({ languages: [] })), ['languages']);
  assert.deepEqual(rules.listingProblems(base({ bio: 'x'.repeat(1201) })), ['tooLong']);
  assert.deepEqual(rules.listingProblems(base({ bio: '👍'.repeat(1200) })), [], 'counted as the database counts (code points)');
  assert.deepEqual(rules.listingProblems(base({ noKickbacks: false })), ['noKickbacks']);
  // An existing listing's form asks for the confirmation again.
  const saved = { ...base(), id: 'l', staffId: 's', orgId: 'o', status: 'approved', reviewNote: null, createdAt: '', updatedAt: '', licenseNumber: null, city: null, feeNote: null };
  assert.equal(rules.listingDraft(saved).noKickbacks, false);
  assert.deepEqual(rules.cleanStates(['TX', 'XX', 'AL']), ['AL', 'TX']);
});

test('the listing screen checks the form before saving, and only a paying practice sees the form', () => {
  const src = readFileSync('app/pro/listing.tsx', 'utf8');
  assert.match(src, /if \(listingProblems\(x\)\.length\) return setShowProblems\(true\);[\s\S]{0,80}await saveMyListing\(x\)/);
  assert.match(src, /const showForm = paid && /);
  assert.match(src, /accessibilityRole="checkbox"\s+aria-checked=\{draft\.noKickbacks\}/);
  assert.match(src, /owner \? <Button small icon="card" title=\{t\('paid\.billing'\)\} onPress=\{\(\) => router\.push\('\/pro\/billing'\)\} \/> : null/);
  assert.match(readFileSync('app/pro/_layout.tsx', 'utf8'), /<Stack\.Screen name="listing" \/>/);
});

test('who answers a request: the professional asked, or the owner', () => {
  const staff = [{ id: 'own', role: 'owner', status: 'active' }, { id: 'sam', role: 'staff', status: 'active' }, { id: 'kim', role: 'staff', status: 'active' }];
  const r = { staffId: 'sam' };
  assert.equal(rules.mayAnswer(r, 'sam', staff), true);
  assert.equal(rules.mayAnswer(r, 'own', staff), true);
  assert.equal(rules.mayAnswer(r, 'kim', staff), false);
  assert.equal(rules.mayAnswer(r, undefined, staff), false);
  assert.equal(rules.mayAnswer(r, 'own', [{ id: 'own', role: 'owner', status: 'pending' }]), false);
});

test('requests: waiting first, then newest; the answers shown only as known words', () => {
  const list = [
    { id: 'a', status: 'declined', createdAt: '2026-11-20T10:00:00Z' },
    { id: 'b', status: 'sent', createdAt: '2026-11-18T10:00:00Z' },
    { id: 'c', status: 'sent', createdAt: '2026-11-19T10:00:00Z' },
    { id: 'd', status: 'accepted', createdAt: '2026-11-17T10:00:00Z' },
  ];
  assert.deepEqual(rules.sortRequests(list).map((r: any) => r.id), ['c', 'b', 'a', 'd']);
  assert.deepEqual(rules.readAnswers({ stage: 'still_using', help: ['coaching', 'nope', 'intervention'], telehealth: true, spanish: true, insurance: false } as any), { stage: 'still_using', help: ['intervention', 'coaching'], prefs: ['telehealth', 'spanish'] });
  assert.deepEqual(rules.readAnswers({ stage: '<b>', help: 'x' } as any), { stage: null, help: [], prefs: [] });
  assert.deepEqual(rules.readAnswers(null), { stage: null, help: [], prefs: [] });
});

function mountRequests(meId: string, list: any[], answers: any[] = []) {
  const { react, jsx, render } = miniReact();
  const pro = { org: { id: 'o1', connectCode: 'HARBOR1' }, meId, staff: [{ id: 'own', role: 'owner', status: 'active' }, { id: 'sam', role: 'staff', status: 'active' }, { id: 'kim', role: 'staff', status: 'active' }] };
  const reads: string[] = [];
  const dir = { ...directory(), practiceRequests: async (org: string) => (reads.push(org), list), answerRequest: async (...a: any[]) => { answers.push(a); } };
  const { DirectoryRequests } = loadModule('src/components/pro/DirectoryRequests.tsx', {
    react, 'react/jsx-runtime': { jsx, jsxs: jsx, Fragment: 'F' }, 'expo-router': { useFocusEffect: (fn: () => any) => react.useEffect(fn, [fn]) },
    'react-i18next': { useTranslation: () => ({ t: (k: string, o?: any) => (o ? `${k}:${JSON.stringify(o)}` : k) }) }, 'react-native': { View: 'View' },
    '@/components/ConfirmButton': { ConfirmButton: 'ConfirmButton' }, '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }),
    '@/components/useBusy': loadModule('src/components/useBusy.ts', { react }), '@/lib/dates': { relTime: () => 'when' }, '@/lib/directory': dir,
    '@/lib/limits': { limitTyped: (_a: string, b: string) => b }, '@/lib/listingRules': loadModule('src/lib/listingRules.ts', { '@/lib/directory': dir }),
    '@/lib/serverClock': { serverNowMs: () => Date.now() }, '@/store/careMap': { isFormerStaff: () => false },
    '@/store/FamilyStore': { useFamily: () => ({ mode: 'pro' }) }, '@/store/ProStore': { usePro: () => ({ pro, staffName: (id: string) => ({ own: 'Olivia', sam: 'Sam', kim: 'Kim' } as any)[id] ?? '' }) },
    '@/theme': { colors: {}, space: () => 0 },
  });
  const settle = async () => { render(DirectoryRequests); await tick(); await tick(); return render(DirectoryRequests); };
  return { settle, reads };
}

const req = (o: any = {}) => ({ id: 'r1', familyId: 'f', memberId: 'm', staffId: 'sam', orgId: 'o1', answers: { stage: 'considering', help: ['intervention'], telehealth: true }, message: 'Please help', state: 'TX', familyName: 'The Riveras', askerName: 'Ana', status: 'sent', connectCode: null, answerNote: null, createdAt: '2026-11-20T10:00:00Z', answeredAt: null, ...o });

test('Accept and Decline only for the professional asked or the owner; others read the request', async () => {
  for (const [me, can] of [['sam', true], ['own', true], ['kim', false]] as const) {
    const m = mountRequests(me, [req()]);
    const tree = await m.settle();
    const all = nodes(tree);
    assert.equal(!!all.find((n) => n.type === 'Button' && n.props.title === 'requests.accept'), can, `${me}: accept`);
    assert.equal(!!all.find((n) => n.type === 'ConfirmButton' && n.props.title === 'requests.decline'), can, `${me}: decline`);
    const shown = texts(tree).join('\n');
    assert.match(shown, /The Riveras/);
    assert.match(shown, /requests\.from:\{"name":"Ana","state":"TX"\}/);
    assert.match(shown, /stages\.considering/);
    assert.match(shown, /help\.intervention/);
    assert.match(shown, /prefs\.telehealth/);
    assert.match(shown, /Please help/);
    assert.ok(shown.includes(`requests.sentTo:{"name":"${me === 'sam' ? 'common:you' : 'Sam'}"}`), `${me}: sent to`);
    if (!can) assert.match(shown, /requests\.notYours/);
    assert.deepEqual(m.reads, m.reads.map(() => 'o1'));
    assert.ok(m.reads.length >= 1, 'read on focus');
  }
});

test('accepting sends the note, reads again, and an accepted request says the family can connect with the code', async () => {
  const answers: any[] = [];
  const list = [req()];
  const m = mountRequests('sam', list, answers);
  let tree = await m.settle();
  const before = m.reads.length;
  await nodes(tree).find((n) => n.type === 'Button' && n.props.title === 'requests.accept').props.onPress();
  assert.deepEqual(answers, [['r1', true, '']]);
  assert.ok(m.reads.length > before, 'read again after answering');
  list[0] = req({ status: 'accepted', connectCode: 'HARBOR1' });
  tree = await m.settle();
  assert.match(texts(tree).join('\n'), /requests\.canConnect:\{"code":"HARBOR1"\}/);
  assert.equal(nodes(tree).find((n) => n.type === 'Button' && n.props.title === 'requests.accept'), undefined, 'answered: no buttons');
});

test('the Messages tab, Practice tab and admin console show the directory pieces', () => {
  assert.match(readFileSync('app/pro/(tabs)/inbox.tsx', 'utf8'), /<ProErrorBanner \/>[\s\S]{0,200}<DirectoryRequests \/>/);
  const practice = readFileSync('app/pro/(tabs)/practice.tsx', 'utf8');
  assert.match(practice, /<ListingSection \/>/);
  assert.match(practice, /function MorningSummary/);
  const admin = readFileSync('app/admin/index.tsx', 'utf8');
  assert.match(admin, /'practices', 'directory', 'accounts'/);
  assert.match(admin, /section === 'directory' \? <DirectoryAdmin \/> : null/);
  const da = readFileSync('src/components/admin/DirectoryAdmin.tsx', 'utf8');
  assert.match(da, /reviewListing\(l\.id, true/);
  assert.match(da, /hideReview\(r\.id, true/);
  assert.match(da, /t\('admin\.hideRule'\)/);
  for (const k of ['license', 'licensedStates', 'credentials', 'roles', 'noKickbacks']) assert.match(da, new RegExp(`t\\('admin\\.${k}'`), k);
});

const keysOf = (o: any, p = ''): string[] => Object.entries(o).flatMap(([k, v]) => (v && typeof v === 'object' ? keysOf(v, `${p}${k}.`) : [`${p}${k}`]));
const at = (o: any, k: string) => k.split('.').reduce((x, y) => x?.[y], o);

test('listing: English and Spanish have the same keys and placeholders, and every key the screens use exists', () => {
  const en = JSON.parse(readFileSync('src/locales/en/listing.json', 'utf8'));
  const es = JSON.parse(readFileSync('src/locales/es/listing.json', 'utf8'));
  assert.deepEqual(keysOf(es).sort(), keysOf(en).sort());
  for (const k of keysOf(en)) {
    const ph = (s: string) => (s.match(/\{\{\w+\}\}/g) ?? []).sort();
    assert.deepEqual(ph(at(es, k)), ph(at(en, k)), k);
    assert.ok(String(at(es, k)).trim(), `es ${k}`);
  }
  const files = ['app/pro/listing.tsx', 'src/components/pro/ListingSection.tsx', 'src/components/pro/DirectoryRequests.tsx', 'src/components/admin/DirectoryAdmin.tsx'];
  const has = (k: string) => at(en, k) !== undefined || at(en, `${k}_one`) !== undefined;
  for (const f of files) {
    for (const [, k] of readFileSync(f, 'utf8').matchAll(/\bt\('([a-zA-Z.]+)'/g)) assert.ok(has(k), `${f}: ${k}`);
  }
  // The keys built from the contract's lists.
  for (const r of ['interventionist', 'family_coach', 'therapist', 'counselor']) assert.ok(at(en, `roles.${r}`), r);
  for (const s of ['still_using', 'considering', 'in_treatment', 'early_recovery', 'long_recovery', 'unsure']) assert.ok(at(en, `stages.${s}`), s);
  for (const h of ['intervention', 'coaching', 'therapy', 'counseling']) assert.ok(at(en, `help.${h}`), h);
  for (const s of ['pending', 'approved', 'rejected', 'paused']) assert.ok(at(en, `status.${s}.title`) && at(en, `line.${s}`) && at(en, `admin.status.${s}`), s);
  for (const s of ['sent', 'accepted', 'declined', 'withdrawn']) assert.ok(at(en, `requests.status.${s}`), s);
  assert.equal(at(es, 'admin.section'), 'Directorio');
  assert.match(at(es, 'admin.noListingsBody'), /Consulta/);
});
