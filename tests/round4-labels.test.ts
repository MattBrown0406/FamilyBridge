import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { loadModule } from './helpers/module';
import { todayReminders } from './helpers/todayReminders';

const json = (path: string) => JSON.parse(readFileSync(path, 'utf8'));
const locales: Record<string, Record<string, any>> = {};
for (const lng of ['en', 'es']) for (const ns of ['appointments', 'auth', 'common']) (locales[lng] ??= {})[ns] = json(`src/locales/${lng}/${ns}.json`);
// The reader's t: "ns:a.b" looked up in that language's bundle.
const tIn = (lng: string) => (key: string) => {
  const [ns, path] = key.split(':');
  const value = path.split('.').reduce((o: any, k) => o?.[k], locales[lng][ns]);
  assert.equal(typeof value, 'string', `missing ${lng} key ${key}`);
  return value as string;
};
const labels = loadModule('src/lib/labels.ts', {
  '@/locales/en/appointments.json': locales.en.appointments, '@/locales/es/appointments.json': locales.es.appointments,
  '@/locales/en/auth.json': locales.en.auth, '@/locales/es/auth.json': locales.es.auth,
  '@/locales/en/common.json': locales.en.common, '@/locales/es/common.json': locales.es.common,
});

test('round 4: an unnamed appointment shows its type in the reader\'s language', () => {
  assert.equal(labels.apptName({ title: '', kind: 'therapy' }, tIn('es')), 'Terapia');
  assert.equal(labels.apptName({ title: '', kind: 'drug-test' }, tIn('en')), 'Drug test');
  // Saved by older versions in the adder's language, or as the type key by a plan import.
  for (const saved of ['Therapy', 'Terapia', 'therapy']) {
    assert.equal(labels.apptName({ title: saved, kind: 'therapy' }, tIn('es')), 'Terapia');
    assert.equal(labels.apptName({ title: saved, kind: 'therapy' }, tIn('en')), 'Therapy');
  }
  assert.equal(labels.apptName({ title: 'Dr. Lee check-up', kind: 'medical' }, tIn('es')), 'Dr. Lee check-up');
  // Another type's label is a name someone typed.
  assert.equal(labels.apptName({ title: 'Terapia', kind: 'medical' }, tIn('en')), 'Terapia');
});

test('round 4: a member with no relation typed shows their role in the reader\'s language', () => {
  assert.equal(labels.memberRelation({ relation: '', role: 'parent' }, tIn('es')), 'Padre / madre');
  for (const saved of ['Parent', 'Padre / madre']) assert.equal(labels.memberRelation({ relation: saved, role: 'parent' }, tIn('en')), 'Parent');
  // Onboarding's default for someone in recovery.
  assert.equal(labels.memberRelation({ relation: "I'm in recovery", role: 'recovery' }, tIn('es')), 'En recuperación');
  assert.equal(labels.memberRelation({ relation: 'Estoy en recuperación', role: 'recovery' }, tIn('en')), 'In recovery');
  assert.equal(labels.memberRelation({ relation: 'Mom', role: 'parent' }, tIn('es')), 'Mom');
});

test('save sites keep saving the label when nothing is typed (older builds show it as is)', () => {
  assert.match(readFileSync('app/tools/appointments.tsx', 'utf8'), /title: title\.trim\(\) \|\| KIND_LABEL\[kind\], provider/);
  assert.match(readFileSync('app/tools/family.tsx', 'utf8'), /relation: relation\.trim\(\) \|\| roleLabel\(role\), color/);
  assert.match(readFileSync('app/onboarding.tsx', 'utf8'), /relation: relation\.trim\(\) \|\| ROLE_LABEL\[role\] \}/);
});

test('the Coach context leaves out a saved role label', () => {
  for (const saved of ["I'm in recovery", 'Estoy en recuperación', 'In recovery', '', ' ']) assert.equal(labels.typedRelation({ relation: saved, role: 'recovery' }), '');
  assert.equal(labels.typedRelation({ relation: 'Padre / madre', role: 'parent' }), '');
  assert.equal(labels.typedRelation({ relation: 'Mom', role: 'parent' }), 'Mom');
  assert.match(readFileSync('app/(tabs)/coach.tsx', 'utf8'), /relationOf = \(m: Member\) => typedRelation\(m\) \|\|/);
});

test('round 4: an appointment reminder is told the type, so an unnamed one is titled in the reader\'s language', async () => {
  const scheduled: any[] = [];
  const reminders = loadModule('src/lib/reminders.ts', {
    '@/lib/todayReminders': todayReminders(),
    'react-native': { Platform: { OS: 'ios' } },
    '@/lib/dates': { dayKey: () => '2099-01-01', parseDay: (d: string) => new Date(d) },
    '@/lib/safety': { kitsToRemind: () => [], myDays: () => [] },
    'expo-notifications': { getPermissionsAsync: async () => ({ granted: true }), cancelAllScheduledNotificationsAsync: async () => {},
      scheduleNotificationAsync: async (item: any) => { scheduled.push(item); return 'id'; },
      SchedulableTriggerInputTypes: { DAILY: 'daily', DATE: 'date', WEEKLY: 'weekly' } },
  });
  const es = tIn('es');
  const text = { doseTitle: (s: string) => s, doseBody: (s: string) => s, apptBody: (s: string) => s, kitTitle: () => '', kitBody: () => '', outreachTitle: () => '', outreachBody: () => '',
    apptTitle: (title: string, kind: string) => labels.apptName({ title, kind }, es) };
  const state = { familyId: 'f', members: [], medications: [], appointments: [{ id: 'a', memberId: 'm', kind: 'psychiatry', status: 'upcoming', title: '', provider: 'Clinic', at: '2099-01-01T10:00:00Z' }] };
  await reminders.syncReminders(state, 'm', text);
  assert.equal(scheduled[0].content.title, 'Psiquiatría');
});

test('a missed unnamed appointment on the caseload is named by its type in the reader\'s language', () => {
  const signalText = loadModule('src/components/care/signalText.ts', { '@/lib/labels': labels }).signalText;
  const t = (key: string, params?: Record<string, unknown>) => (key.startsWith('signals.') ? `Missed ${params?.title}` : tIn('es')(key));
  assert.equal(signalText(t, { key: 'missedAppointment', level: 'high', params: { count: 1, title: '', kind: 'therapy' } }), 'Missed Terapia');
  assert.equal(signalText(t, { key: 'missedAppointment', level: 'high', params: { count: 1, title: 'Dr. Lee', kind: 'therapy' } }), 'Missed Dr. Lee');
});

test('the notify push names a missed unnamed appointment by its type in each language', () => {
  const src = readFileSync('supabase/functions/notify/index.ts', 'utf8');
  for (const lng of ['en', 'es'] as const) {
    const m = src.match(new RegExp(`const APPT_KIND_${lng.toUpperCase()}: Record<string, string> = (\\{[^}]*\\})`));
    assert.ok(m, `APPT_KIND_${lng} missing`);
    const kinds = Function(`return ${m![1]}`)() as Record<string, string>;
    assert.deepEqual(kinds, locales[lng].appointments.kinds, `notify ${lng} kind labels match the app's`);
  }
});

test('an aftercare appointment with no title is named by its type, not its raw key', () => {
  const aftercare = loadModule('src/lib/aftercare.ts', { '@/lib/id': { uid: () => 'id' }, '@/lib/dayKeys': { dayKey: (d: Date) => d.toISOString().slice(0, 10) } });
  const s: any = { appointments: [], medications: [], goals: [], careTeam: [], meetingGoals: {}, relapsePlan: { warningSigns: [] } };
  const plan: any = {
    appointments: [{ kind: 'drug-test', title: '', provider: 'LabCorp', date: null, time: null, repeats: null }],
    medications: [], goals: [], warningSigns: [], contacts: [], meetingsPerWeek: null,
  };
  const next = aftercare.applyAftercare(s, plan, { a0: true }, 'loved-one', { setup: 'Set up', setupWhy: '', kind: (k: string) => tIn('es')(`appointments:kinds.${k}`) }, false);
  assert.equal(next.goals[0].steps[0].text, 'Prueba de drogas · LabCorp');
  assert.match(readFileSync('app/tools/aftercare.tsx', 'utf8'), /kind: \(k\) => t\(`appointments:kinds\.\$\{k\}`\)/);
});

test('a relation saved with an earlier role reads as nothing typed after an admin changes the role', () => {
  assert.equal(labels.memberRelation({ relation: 'Parent', role: 'spouse' }, tIn('es')), tIn('es')('common:roles.spouse'));
  assert.equal(labels.typedRelation({ relation: 'Padre / madre', role: 'sibling' }), '');
  assert.equal(labels.typedRelation({ relation: "I'm in recovery", role: 'parent' }), '');
  assert.equal(labels.typedRelation({ relation: 'Stepdad', role: 'parent' }), 'Stepdad');
});

test('aftercare: a medication added from a plan starts today, and the review list names an untitled appointment', () => {
  const aftercare = loadModule('src/lib/aftercare.ts', { '@/lib/id': { uid: () => 'id' }, '@/lib/dayKeys': { dayKey: () => '2026-10-31' } });
  const s: any = { appointments: [], medications: [], goals: [], careTeam: [], meetingGoals: {}, relapsePlan: { warningSigns: [] } };
  const plan: any = { appointments: [], medications: [{ name: 'Naltrexone', dose: '50 mg', purpose: '', times: ['08:00'] }], goals: [], warningSigns: [], contacts: [], meetingsPerWeek: null };
  const next = aftercare.applyAftercare(s, plan, { m0: true }, 'loved-one', { setup: '', setupWhy: '' });
  assert.equal(next.medications[0].startDay, '2026-10-31');
  assert.match(readFileSync('app/tools/aftercare.tsx', 'utf8'), /title=\{apptName\(a, t\)\} sub=\{when\(a\)\}/);
});
