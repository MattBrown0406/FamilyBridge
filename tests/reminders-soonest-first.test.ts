// Phone reminders are capped (40 appointments, 10 naloxone alerts): the ones scheduled are the soonest, not the first
// ones added. Appointments added latest-first used to fill the 40 with the furthest dates and drop next week's.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadModule } from './helpers/module';

const pad = (n: number) => String(n).padStart(2, '0');
const dayKey = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parseDay = (k: string) => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d); };

function load() {
  const scheduled: any[] = [];
  const Notifications = {
    SchedulableTriggerInputTypes: { DAILY: 'daily', DATE: 'date', WEEKLY: 'weekly' },
    getPermissionsAsync: async () => ({ granted: true }),
    cancelAllScheduledNotificationsAsync: async () => {},
    scheduleNotificationAsync: async (n: any) => { scheduled.push(n); },
  };
  const mod = loadModule('src/lib/reminders.ts', {
    'expo-notifications': Notifications, 'react-native': { Platform: { OS: 'ios' } },
    '@/lib/dates': { dayKey, parseDay }, '@/lib/safety': { myDays: () => [] },
    '@/lib/todayReminders': { remindsDoses: () => false, remindsApptCheckIn: () => false, remindsKit: () => true },
  });
  return { ...mod, scheduled };
}

const text = { doseTitle: () => '', doseBody: () => '', apptTitle: (t: string) => t, apptBody: () => '', kitTitle: () => 'kit', kitBody: (w: string) => w, outreachTitle: () => '', outreachBody: () => '' };
const DAY = 864e5;

test('the 40 appointment reminders are the 40 soonest, whatever order they were added in', async () => {
  const { syncReminders, scheduled } = load();
  const now = Date.now();
  // Added furthest first: day 50 down to day 1.
  const appointments = Array.from({ length: 50 }, (_x, i) => ({ id: `a${i}`, memberId: 'm1', title: `day ${50 - i}`, kind: 'other', provider: '', status: 'upcoming', at: new Date(now + (50 - i) * DAY).toISOString() }));
  const state: any = { familyId: 'f', members: [{ id: 'm1', role: 'parent' }], medications: [], appointments, naloxoneKits: [] };
  await syncReminders(state, 'm1', text);
  const titles = scheduled.filter((n: any) => n.content.data.route === '/tools/appointments').map((n: any) => n.content.title);
  assert.equal(titles.length, 40);
  assert.ok(titles.includes('day 1') && titles.includes('day 40'), 'next week is reminded');
  assert.ok(!titles.includes('day 41') && !titles.includes('day 50'));
});

test('the 10 naloxone alerts are the soonest', async () => {
  const { syncReminders, scheduled } = load();
  // Twelve kits expiring 12..1 months out, added furthest first: each has a two-week and a same-day alert.
  const naloxoneKits = Array.from({ length: 12 }, (_x, i) => ({ id: `k${i}`, location: `kit ${12 - i}`, holderId: 'm1', createdBy: 'm1', expiresOn: dayKey(new Date(Date.now() + (12 - i) * 30 * DAY)) }));
  const state: any = { familyId: 'f2', members: [{ id: 'm1', role: 'parent' }], medications: [], appointments: [], naloxoneKits };
  await syncReminders(state, 'm1', text);
  const kits = scheduled.filter((n: any) => n.content.data.route === '/tools/naloxone');
  assert.equal(kits.length, 10);
  const dates = kits.map((n: any) => n.trigger.date.getTime());
  assert.deepEqual(dates, [...dates].sort((a, b) => a - b));
  assert.ok(kits.some((n: any) => n.content.body === 'kit 1') && !kits.some((n: any) => n.content.body === 'kit 12'));
});
