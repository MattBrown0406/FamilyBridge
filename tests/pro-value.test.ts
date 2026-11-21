// Reasons for a practice to subscribe (November 20): the morning list, progress-note drafts, a taste of the paid plan.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { loadModule } from './helpers/module';

const careMap = { serverNowMs: (n = Date.now()) => n, isLinkLive: () => true };
const NOW = Date.parse('2026-11-20T15:00:00Z');
const today = loadModule('src/components/pro/NeedsYouToday.tsx', {
  '@expo/vector-icons': { Ionicons: 'I' }, 'expo-router': { router: { push: () => {} } }, 'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) },
  'react-native': { Pressable: 'P', View: 'V' }, '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }),
  '@/lib/chatRelease': loadModule('src/lib/chatRelease.ts', { '@/store/careMap': careMap, '@/types': loadModule('src/types.ts', {}) }),
  '@/lib/serverClock': { serverNowMs: () => NOW }, '@/theme': { colors: {}, space: () => 0 }, 'react/jsx-runtime': { jsx: () => null, jsxs: () => null, Fragment: 'F' },
});

const row = (id: string, o: any = {}): any => ({
  c: {
    link: { id, familyId: id, orgId: 'o', leadStaffId: o.lead, licensed: o.licensed },
    family: { familyName: id, members: o.members ?? [], chatReleases: o.releases ?? [], drugTests: o.tests ?? [], appointments: o.appts ?? [] },
  },
  status: o.status ?? 'green', awaitingSince: o.awaiting ? NOW - 3600e3 : null, overdue: o.overdue ?? 0, nextSession: o.next ? { at: o.next } : undefined,
  messages: o.awaiting ? [{ senderMemberId: 'm', at: o.awaiting }] : [],
});
const staff = [{ id: 'own', role: 'owner', status: 'active' }, { id: 'sam', role: 'staff', status: 'active' }];
const ago = (h: number) => new Date(NOW - h * 3600e3).toISOString();

test("needs you today: the families I'm responsible for, by the morning summary's own rules", () => {
  const rows = [
    row('mine-reply', { lead: 'sam', awaiting: ago(2) }),
    row('mine-old-reply', { lead: 'sam', awaiting: ago(24 * 9) }),
    row('mine-test', { lead: 'sam', tests: [{ result: 'positive', day: ago(20).slice(0, 10) }], overdue: 1 }),
    row('mine-old-test', { lead: 'sam', tests: [{ result: 'positive', day: ago(24 * 5).slice(0, 10) }] }),
    row('mine-appt', { lead: 'sam', appts: [{ status: 'missed', at: ago(30) }] }),
    row('mine-session', { lead: 'sam', next: new Date(NOW + 3 * 3600e3).toISOString() }),
    row('mine-red-only', { lead: 'sam', status: 'red' }),
    row('someone-elses', { lead: 'own', awaiting: ago(1) }),
    row('nobodys', { awaiting: ago(1) }),
    row('mine-release', { lead: 'sam', licensed: true, members: [{ id: 'm', name: 'M', userId: 'u' }] }),
    row('mine-declined', { lead: 'sam', licensed: true, members: [{ id: 'm', name: 'M', userId: 'u' }], releases: [{ memberId: 'm', orgId: 'o', answer: 'declined', answeredAt: ago(5) }] }),
  ];
  const sam = today.needsToday(rows, { meId: 'sam', staff }, NOW);
  assert.deepEqual(sam.map((x: any) => [x.row.c.link.id, x.reasons]), [
    ['mine-reply', ['reply']], ['mine-session', ['session']], ['mine-test', ['test', 'task']], ['mine-appt', ['appointment']], ['mine-release', ['release']],
  ]);
  // A family with nobody responsible is the owner's.
  assert.deepEqual(today.needsToday(rows, { meId: 'own', staff }, NOW).map((x: any) => x.row.c.link.id), ['someone-elses', 'nobodys']);
  // The person responsible deleted their account: the family is the owner's again, as in the morning summary.
  const withAccounts = [{ id: 'own', role: 'owner', status: 'active', userId: 'u1' }, { id: 'sam', role: 'staff', status: 'active' }];
  assert.deepEqual(today.needsToday([row('gone-lead', { lead: 'sam', awaiting: ago(1) })], { meId: 'own', staff: withAccounts }, NOW).map((x: any) => x.row.c.link.id), ['gone-lead']);
  // A one-person practice is responsible for every family.
  assert.equal(today.needsToday([row('a', { awaiting: ago(1) })], { meId: 'solo', staff: [{ id: 'solo', role: 'staff', status: 'active' }] }, NOW).length, 1);
});

test('the morning summary: counts only, once a day per person, given back when nothing went out', () => {
  const src = readFileSync('supabase/functions/pro-digest/index.ts', 'utf8');
  assert.match(src, /x-internal-secret/);
  assert.match(src, /pro_digest_sent'\)\.upsert\(\{ staff_id: staffId, day: today \}, \{ onConflict: 'staff_id,day', ignoreDuplicates: true \}\)/);
  assert.match(src, /if \(!sent\) \{\s*const \{ error \} = await admin\.from\('pro_digest_sent'\)\.delete\(\)/);
  // No family name or id goes into the push or the email.
  assert.doesNotMatch(src, /familyName|family_name/);
  assert.match(readFileSync('supabase/config.toml', 'utf8'), /\[functions\.pro-digest\]\nverify_jwt = false/);
});

test('progress-note drafts: two Assistant tasks, a draft for the professional to edit, offered on the latest recapped session', () => {
  const fn = readFileSync('supabase/functions/pro-assistant/index.ts', 'utf8');
  for (const k of ['note_dap', 'note_soap']) {
    const prompt = fn.match(new RegExp(`${k}: '([^']*)'`))?.[1] ?? '';
    assert.match(prompt, /^Draft a progress note in (DAP|SOAP) format/);
    assert.match(prompt, /never diagnose/);
    assert.match(prompt, /DRAFT: review and edit before filing/);
  }
  assert.match(readFileSync('app/pro/(tabs)/assistant.tsx', 'utf8'), /'handoff', 'note_dap', 'note_soap'\]/);
  assert.match(readFileSync('app/pro/family/[id].tsx', 'utf8'), /s\.id === latestRecapped \?/);
  for (const lang of ['en', 'es']) {
    const tasks = JSON.parse(readFileSync(`src/locales/${lang}/pro.json`, 'utf8')).aiTasks;
    assert.ok(tasks.note_dap && tasks.note_soap, lang);
  }
});

test('the trial: 5 answers counted on the server, given back on every failure, never on a licensed path', () => {
  const fn = readFileSync('supabase/functions/pro-assistant/index.ts', 'utf8');
  assert.match(fn, /const trialLink = paidLinks\.length \? null : links\.find\(\(l\) => l\.ai_allowed === true\) \?\? null;/);
  assert.match(fn, /admin\.rpc\('use_trial_ai', \{ p_org: trialLink\.org_id \}\)/);
  // Given back on: a failed usage check, the daily limit, failed reads, a refusal, a cut-off or empty answer, a throw.
  assert.equal((fn.match(/await giveBack\(\);/g) ?? []).length, 7);
  assert.ok(fn.indexOf("admin.rpc('use_trial_ai'") < fn.indexOf("sb.rpc('bump_pro_usage')"), 'the trial is counted before the daily allowance');
  assert.match(fn, /const licensed = !trialLink && link\.kind === 'ongoing';/);
  const screen = readFileSync('app/pro/(tabs)/assistant.tsx', 'utf8');
  assert.match(screen, /const canAsk = paid \|\| trialLeft !== 0;/);
  assert.match(screen, /askProAssistant\(familyId, task, question, setTrialLeft\)/);
});

test('the new wording is in both languages with the same placeholders', () => {
  const en = JSON.parse(readFileSync('src/locales/en/pro.json', 'utf8'));
  const es = JSON.parse(readFileSync('src/locales/es/pro.json', 'utf8'));
  const vars = (s: string) => (s.match(/\{\{\w+\}\}/g) ?? []).sort().join();
  for (const k of ['today', 'morningSummary', 'assistantTrial', 'paidPreview']) {
    assert.deepEqual(Object.keys(es[k]).sort(), Object.keys(en[k]).sort(), k);
    for (const kk of Object.keys(en[k])) assert.equal(vars(es[k][kk]), vars(en[k][kk]), `${k}.${kk}`);
  }
});

test('the monthly directory email: last month, to the owner, totals only, once per practice per month', () => {
  const src = readFileSync('supabase/functions/pro-monthly/index.ts', 'utf8');
  assert.match(src, /x-internal-secret/);
  assert.match(src, /pro_monthly_sent'\)\.upsert\(\{ org_id: orgId, month \}, \{ onConflict: 'org_id,month', ignoreDuplicates: true \}\)/);
  assert.match(src, /\.eq\('role', 'owner'\)\.eq\('status', 'active'\)/);
  assert.match(src, /if \(!sent\) \{\s*const \{ error \} = await admin\.from\('pro_monthly_sent'\)\.delete\(\)/);
  assert.doesNotMatch(src, /family_name|familyName|asker/);
  const sql = readFileSync('supabase/migrations/20261123000000_directory.sql', 'utf8');
  // A view is counted on the server, once per person searching per day.
  assert.match(sql, /primary key \(staff_id, viewer, day\)/);
  assert.match(sql, /insert into listing_views \(staff_id, org_id, viewer, day\)/);
  assert.match(readFileSync('supabase/config.toml', 'utf8'), /\[functions\.pro-monthly\]\nverify_jwt = false/);
});
