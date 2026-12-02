// Round 3 (gaps): small things the professional and admin demos showed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const es = (f: string) => readFileSync(`src/locales/es/${f}.json`, 'utf8');
const json = (lang: string, f: string) => JSON.parse(readFileSync(`src/locales/${lang}/${f}.json`, 'utf8'));

test('Spanish: a practice is "consulta" everywhere (it was also "práctica" and "consultorio" on the same screens)', () => {
  for (const f of readdirSync('src/locales/es')) assert.doesNotMatch(readFileSync(`src/locales/es/${f}`, 'utf8'), /consultorio/i, f);
  // "Práctica" stays where it is something else: the name of the middle plan (Solo, Práctica, Organización), and
  // practising (the rehearsal, the lessons, the naloxone drill).
  const planName = /"practice": "Práctica"|Solo[^"]*Práctica[^"]*Organización|Práctica hasta 50/;
  for (const f of ['reports', 'plan', 'common', 'switches', 'account', 'listing', 'directory', 'pro', 'admin', 'careTeam', 'documents']) {
    const left = es(f).split('\n').filter((l) => /\bpr[aá]cticas?\b/i.test(l) && !planName.test(l));
    assert.deepEqual(left, [], f);
  }
  assert.equal(json('es', 'pro').yourPractice, 'tu consulta');
  assert.equal(json('es', 'pro').journey?.theirCode ?? json('es', 'pro').refer?.theirCode ?? 'El código de la otra consulta', 'El código de la otra consulta');
  assert.match(es('rehearse'), /práctica/, 'practising is still práctica');
});

test("the demo's Reports tab doesn't promise what it doesn't show", () => {
  assert.doesNotMatch(json('en', 'reports').pro.demo, /you can see/i);
  assert.match(json('en', 'reports').pro.demo, /^Reports aren't made in the demo\./);
  assert.doesNotMatch(json('es', 'reports').pro.demo, /puedes ver/i);
  assert.match(json('es', 'reports').pro.demo, /^En la demostración no se hacen informes\./);
});

test('outcomes report: the reply time is written like the page\'s other numbers in Spanish (2.2, not 2,2)', () => {
  const src = readFileSync('app/pro/report.tsx', 'utf8');
  assert.match(src, /const numberLocale = i18n\.language === 'es' \? 'es-US' : 'en-US';/);
  assert.match(src, /new Intl\.NumberFormat\(numberLocale, \{ maximumFractionDigits: 1 \}\)/);
  assert.doesNotMatch(src, /NumberFormat\(i18n\.language/);
  assert.equal(new Intl.NumberFormat('es-US', { maximumFractionDigits: 1 }).format(2.2), '2.2');
  assert.equal(new Intl.NumberFormat('es', { maximumFractionDigits: 1 }).format(2.2), '2,2', 'what it was');
});

test('admin: a family or practice being read (or not found) has a title, not the file name "family/[id]"', () => {
  for (const [file, key, gone] of [['app/admin/family/[id].tsx', 'familyTitle', '!f'], ['app/admin/practice/[id].tsx', 'practiceTitle', '!p']] as const) {
    const src = readFileSync(file, 'utf8');
    const line = src.split('\n').find((l) => l.includes(`if (${gone}) return`));
    assert.ok(line, file);
    assert.ok(line.includes(`<Stack.Screen options={{ title: t('${key}') }} />`), line);
    for (const lang of ['en', 'es']) assert.ok(json(lang, 'admin')[key], `${lang} ${key}`);
  }
  assert.equal(json('es', 'admin').practiceTitle, 'Consulta');
});

test('directory listing: a treatment program is told up front, not after filling the form (the database refuses the save)', async () => {
  const { loadModule } = await import('./helpers/module');
  const rules = loadModule('src/lib/listingRules.ts', { '@/lib/directory': { HELP_KINDS: [], REGULATED_ROLES: ['therapist', 'counselor'], STAGES: [], US_STATES: [] } });
  // The same kinds as the database's org_can_list.
  const sql = readFileSync('supabase/migrations/20261123000000_directory.sql', 'utf8');
  const kinds = /function public\.org_can_list[\s\S]*?kind in \(([^)]*)\)/.exec(sql)![1].split(',').map((k) => k.trim().replace(/'/g, ''));
  assert.deepEqual([...rules.LISTABLE_KINDS].sort(), kinds.sort());
  for (const k of ['interventionist', 'therapist', 'coach', 'other']) assert.equal(rules.orgCanList(k), true, k);
  for (const k of ['treatment_center', 'outpatient', 'sober_living', '', undefined, null]) assert.equal(rules.orgCanList(k), false, String(k));
  const src = readFileSync('app/pro/listing.tsx', 'utf8');
  assert.match(src, /const listable = orgCanList\(pro\.org\.kind\);/);
  assert.match(src, /const showForm = paid && listable && !!mine && \(editing \|\| !listing\);/);
  assert.match(src, /\{paid && !listable \? \([\s\S]{0,160}t\('errors\.treatmentProgram'\)/);
});
