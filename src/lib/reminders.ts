import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import { dayKey, parseDay } from '@/lib/dates';
import { kitsToRemind, myDays } from '@/lib/safety';
import type { ApptKind, FamilyState } from '@/types';

export interface ReminderText {
  doseTitle: (med: string) => string;
  doseBody: (dose: string) => string;
  /** kind: an appointment saved without a name is called by its type, in the reader's language. */
  apptTitle: (title: string, kind: ApptKind) => string;
  apptBody: (provider: string) => string;
  /** Naloxone expiring (two weeks before, and on the day). */
  kitTitle: () => string;
  kitBody: (where: string, day: string, expiresToday: boolean) => string;
  /** The outreach rotation: this person's day to reach out to the loved one. */
  outreachTitle: () => string;
  outreachBody: () => string;
}

/** A dose reminder's body: with no dose saved it starts with the tap hint, not a dash. */
export const doseBodyText = (t: (key: string, opts?: Record<string, unknown>) => string, dose: string | undefined): string => {
  const d = (dose ?? '').trim();
  return d ? t('reminders:doseBody', { dose: d }) : t('reminders:doseBodyNoDose');
};

let lastSignature = '';
let pending: Promise<void> = Promise.resolve();
let generation = 0;
let cleanupPending = false;

// Native cancel/schedule calls must not interleave across refreshes or sign-out.
function enqueue(task: () => Promise<void>): Promise<void> {
  const result = pending.then(task);
  // Recover the queue, not the caller's result: privacy cleanup must report failure.
  pending = result.catch(() => {});
  return result;
}

/**
 * On-device reminders for the viewer's own medication times (daily) and appointments (1 hour before).
 * Rebuilt whenever those change; no server involved.
 */
export async function syncReminders(state: FamilyState, memberId: string, text: ReminderText): Promise<void> {
  if (Platform.OS === 'web') return;
  const started = generation;
  return enqueue(async () => {
    if (started !== generation) return;
    // Cleanup is independent of permission and must precede any new identity's schedule.
    await cancelPendingCleanup();
    if (started !== generation) return;
    const meds = state.medications.filter((m) => m.memberId === memberId);
    const now = Date.now();
    const appts = state.appointments.filter((a) => a.memberId === memberId && a.status === 'upcoming' && new Date(a.at).getTime() - 3600e3 > now);
    // Naloxone: two weeks before it expires and on the day, at 10:00 (only dates still ahead).
    const kitAlerts = (state.naloxoneKits ? kitsToRemind(state, memberId) : []).flatMap((k) => {
      const exp = parseDay(k.expiresOn!);
      return [{ at: new Date(exp.getFullYear(), exp.getMonth(), exp.getDate() - 14, 10), today: false }, { at: new Date(exp.getFullYear(), exp.getMonth(), exp.getDate(), 10), today: true }]
        .filter((x) => x.at.getTime() > now)
        .map((x) => ({ id: k.id, at: x.at, body: text.kitBody(k.location, dayKey(exp), x.today) }));
    });
    const outreachDays = state.outreachRotation && state.members.some((m) => m.role === 'recovery' && !m.left) ? myDays(state, memberId) : [];
    const signature = JSON.stringify([state.familyId, memberId,
      meds.map((m) => [m.id, text.doseTitle(m.name), text.doseBody(m.dose), m.times]),
      appts.map((a) => [a.id, a.at, text.apptTitle(a.title, a.kind), text.apptBody(a.provider)]),
      kitAlerts.map((k) => [k.id, k.at.toISOString(), k.body, text.kitTitle()]),
      outreachDays, outreachDays.length ? [text.outreachTitle(), text.outreachBody()] : [],
    ]);
    if (signature === lastSignature) return;
    const perm = await Notifications.getPermissionsAsync();
    // Not allowed yet (e.g. the permission prompt is still showing): try again on the next sync.
    if (!perm.granted || started !== generation) return;
    // A partial replacement must not keep the old signature and suppress a retry.
    lastSignature = '';
    cleanupPending = true;
    await cancelPendingCleanup();
    for (const med of meds) {
      for (const t of med.times) {
        if (started !== generation) return;
        const [hour, minute] = t.split(':').map(Number);
        await Notifications.scheduleNotificationAsync({
          content: { title: text.doseTitle(med.name), body: text.doseBody(med.dose), data: { route: '/tools/medications' } },
          trigger: { type: Notifications.SchedulableTriggerInputTypes.DAILY, hour, minute },
        });
      }
    }
    for (const a of appts.slice(0, 40)) {
      if (started !== generation) return;
      await Notifications.scheduleNotificationAsync({
        content: { title: text.apptTitle(a.title, a.kind), body: text.apptBody(a.provider), data: { route: '/tools/appointments' } },
        trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: new Date(new Date(a.at).getTime() - 3600e3) },
      });
    }
    for (const k of kitAlerts.slice(0, 10)) {
      if (started !== generation) return;
      await Notifications.scheduleNotificationAsync({
        content: { title: text.kitTitle(), body: k.body, data: { route: '/tools/naloxone' } },
        trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: k.at },
      });
    }
    for (const d of outreachDays) {
      if (started !== generation) return;
      // Expo weekdays run 1 (Sunday) to 7 (Saturday); the rotation stores 0 (Sunday) to 6.
      await Notifications.scheduleNotificationAsync({
        content: { title: text.outreachTitle(), body: text.outreachBody(), data: { route: '/tools/outreach' } },
        trigger: { type: Notifications.SchedulableTriggerInputTypes.WEEKLY, weekday: d + 1, hour: 18, minute: 0 },
      });
    }
    if (started === generation) lastSignature = signature;
  });
}

async function cancelPendingCleanup(): Promise<void> {
  if (!cleanupPending) return;
  const started = generation;
  if (Platform.OS !== 'web') await Notifications.cancelAllScheduledNotificationsAsync();
  // A newer clear may have invalidated an in-flight native call. Keep its obligation.
  if (started === generation) cleanupPending = false;
}

/** One attempt per foreground/account transition; failure stays pending, without a retry loop. */
export function retryReminderCleanup(): Promise<void> {
  return enqueue(cancelPendingCleanup);
}

/** Remove every scheduled reminder (sign-out, account deletion). */
export async function clearReminders(): Promise<void> {
  generation++;
  lastSignature = '';
  cleanupPending = true;
  return retryReminderCleanup();
}
