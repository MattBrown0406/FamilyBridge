// Phone reminders follow Today: a no-account member's doses (whoever looks after them, titled with whose they are),
// their appointments (a parent or partner) and a kit whose holder has no account or left (its creator, or a parent or
// partner) notify a phone. A change in who is reminded reschedules.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { loadModule } from './helpers/module';
import { todayReminders } from './helpers/todayReminders';

const dayKeys = loadModule('src/lib/dayKeys.ts', {});
const dates = { ...dayKeys, daysBetween: () => 0 };
const scheduled: any[] = [];
let cancels = 0;
const R = loadModule('src/lib/reminders.ts', {
  'expo-notifications': {
    getPermissionsAsync: async () => ({ granted: true }),
    cancelAllScheduledNotificationsAsync: async () => { cancels++; scheduled.length = 0; },
    scheduleNotificationAsync: async (n: any) => { scheduled.push(n); },
    SchedulableTriggerInputTypes: { DAILY: 'daily', DATE: 'date', WEEKLY: 'weekly' },
  },
  'react-native': { Platform: { OS: 'ios' } }, '@/lib/dates': dates, '@/lib/safety': { myDays: () => [], kitsToRemind: () => [] },
  '@/lib/todayReminders': (() => { try { return todayReminders(); } catch { return {}; } })(),
});

const exp = dayKeys.dayKey(new Date(Date.now() + 30 * 864e5));
const soon = new Date(Date.now() + 5 * 3600e3).toISOString();
const base = () => ({
  familyId: 'f',
  members: [
    { id: 'mom', name: 'Mom', role: 'parent', userId: 'u1' },
    { id: 'gran', name: 'Gran', role: 'grandparent' }, // no account
    { id: 'gone', name: 'Gone', role: 'sibling', left: true },
    { id: 'sib', name: 'Sib', role: 'sibling', userId: 'u3' },
    { id: 'son', name: 'Son', role: 'recovery', userId: 'u2' },
  ] as any[],
  medications: [{ id: 'm', memberId: 'gran', name: 'Med', dose: '1', purpose: '', times: ['08:00'], shareWithFamily: false }],
  appointments: [{ id: 'a', memberId: 'gran', kind: 'medical', title: 'Checkup', provider: 'Clinic', status: 'upcoming', at: soon }],
  naloxoneKits: [] as any[],
});
const text = {
  doseTitle: (m: string, whose?: string) => (whose === undefined ? m : `${m} (${whose})`), doseBody: (d: string) => d,
  apptTitle: (t: string, _k: string, whose?: string) => (whose === undefined ? t : `${t} (${whose})`), apptBody: (p: string) => p, forSomeoneBody: () => 'open the app',
  kitTitle: () => 'kit', kitBody: (w: string) => w, outreachTitle: () => '', outreachBody: () => '',
};
const titles = () => scheduled.map((n) => `${n.content.data.route}:${n.content.title}${n.content.data.route === '/tools/naloxone' ? `:${n.content.body}` : ''}`);
let fam = 0;
const run = async (s: any, who: string, opts: any = { synced: true, demo: false }) => { scheduled.length = 0; await R.syncReminders({ ...s, familyId: `f${fam++}` }, who, text, opts); return titles(); };
const kit = (id: string, holderId: string | undefined, createdBy: string | undefined) => ({ id, location: id, kind: 'nasal', createdAt: '', expiresOn: exp, holderId, createdBy });

test("a no-account member's doses and appointment remind the parent, with whose they are; nobody else", async () => {
  assert.deepEqual(await run(base(), 'mom'), ['/tools/medications:Med (Gran)', '/tools/appointments:Checkup (Gran)']);
  // A sibling looks after Gran's medications too (managesMedsFor) but isn't reminded of her appointment.
  assert.deepEqual(await run(base(), 'sib'), ['/tools/medications:Med (Gran)']);
  // Anyone in the family with an account looks after Gran's medications (as on Today and the medications screen),
  // the person in recovery included; the appointment is a parent or partner's.
  assert.deepEqual(await run(base(), 'son'), ['/tools/medications:Med (Gran)']);
  // The offline demo (and any caller that doesn't say it's synced): only your own.
  assert.deepEqual(await run(base(), 'mom', {}), []);
});

test('a kit held by a no-account or departed member reminds its creator, else a parent or partner', async () => {
  const s = { ...base(), medications: [], appointments: [], naloxoneKits: [kit('granKit', 'gran', 'sib'), kit('goneKit', 'gone', 'gone'), kit('sibKit', 'sib', 'mom')] };
  assert.deepEqual((await run(s, 'sib')).filter((x) => x.startsWith('/tools/naloxone')), ['/tools/naloxone:kit:granKit', '/tools/naloxone:kit:sibKit', '/tools/naloxone:kit:granKit', '/tools/naloxone:kit:sibKit']);
  assert.deepEqual((await run(s, 'mom')).filter((x) => x.startsWith('/tools/naloxone')), ['/tools/naloxone:kit:goneKit', '/tools/naloxone:kit:goneKit']);
});

test('a change in who is reminded reschedules (the signature follows it)', async () => {
  const s = base();
  scheduled.length = 0;
  await R.syncReminders(s, 'mom', text, { synced: true });
  const first = cancels;
  // Same family, same items, but Gran now has an account: her things are hers, so Mom's reminders are rebuilt.
  await R.syncReminders({ ...s, members: s.members.map((m) => (m.id === 'gran' ? { ...m, userId: 'u9' } : m)) }, 'mom', text, { synced: true });
  assert.ok(cancels > first, 'rescheduled');
  assert.deepEqual(titles(), []);
});

test('the app passes synced, and en and es have the titles for someone else\'s dose and appointment', () => {
  const src = (p: string) => (process.env.AUDIT_BASELINE ? execFileSync('git', ['show', `${process.env.AUDIT_BASELINE}:${p}`], { encoding: 'utf8' }) : readFileSync(p, 'utf8'));
  assert.match(src('app/_layout.tsx'), /\}, \{ synced: true, demo: false(?:, easy)? \}\)\.catch\(/);
  for (const l of ['en', 'es']) {
    const r = JSON.parse(src(`src/locales/${l}/reminders.json`));
    // What it is stays off someone else's lock screen.
    assert.doesNotMatch(r.doseTitleFor, /\{\{med\}\}/); assert.match(r.doseTitleFor, /\{\{name\}\}/);
    assert.doesNotMatch(r.apptTitleFor, /\{\{title\}\}/); assert.match(r.apptTitleFor, /\{\{name\}\}/); assert.ok(r.forSomeoneBody);
  }
});

test('the nearest appointment and kit reminders survive the scheduling limits', async () => {
  const s = base();
  const future = (days: number) => new Date(Date.now() + days * 864e5);
  s.appointments = Array.from({ length: 41 }, (_, i) => ({
    ...s.appointments[0], id: String(i), title: String(i), at: future(42 - i).toISOString(),
  }));
  s.naloxoneKits = Array.from({ length: 11 }, (_, i) => ({
    ...kit(String(i), 'mom', 'mom'), expiresOn: dayKeys.dayKey(future(40 - i)),
  }));
  const reminders = await run(s, 'mom');
  assert.ok(reminders.includes('/tools/appointments:40 (Gran)'));
  assert.ok(!reminders.includes('/tools/appointments:0 (Gran)'));
  assert.ok(reminders.includes('/tools/naloxone:kit:10'));
});

test('private previews replace existing alarm content, keep routing and can be turned back off', async () => {
  const state = { ...base(), naloxoneKits: [kit('Private place', 'mom', 'mom')] };
  await R.syncReminders(state, 'mom', text, { synced: true });
  assert.ok(scheduled.some((n) => n.content.title.includes('Gran')));
  const routes = scheduled.map((n) => n.content.data.route);
  await R.syncReminders(state, 'mom', { ...text, privateBody: 'Open app' }, { synced: true });
  assert.deepEqual(scheduled.map((n) => n.content.data.route), routes);
  assert.ok(scheduled.every((n) => n.content.title === 'FamilyBridge' && n.content.body === 'Open app'));
  await R.syncReminders(state, 'mom', text, { synced: true });
  assert.ok(scheduled.some((n) => n.content.title.includes('Gran')));
});

test('a malformed legacy dose time cannot cancel reminders for valid doses and appointments', async () => {
  const state = base();
  state.medications[0].times = ['8:00', '08:00', '25:00', 'bad', '18:30'];
  await run(state, 'mom');
  assert.deepEqual(scheduled.map((n) => n.trigger.type === 'daily'
    ? [n.trigger.hour, n.trigger.minute] : n.content.data.route), [[8, 0], [18, 30], '/tools/appointments']);
});
