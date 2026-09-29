import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import type { FamilyState } from '@/types';

export interface ReminderText {
  doseTitle: (med: string) => string;
  doseBody: (dose: string) => string;
  apptTitle: (title: string) => string;
  apptBody: (provider: string) => string;
}

let lastSignature = '';
let pending: Promise<void> = Promise.resolve();
let generation = 0;

// Native cancel/schedule calls must not interleave across refreshes or sign-out.
function enqueue(task: () => Promise<void>): Promise<void> {
  pending = pending.catch(() => {}).then(task).catch(() => {
    /* reminders are a convenience; never block the app */
  });
  return pending;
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
    const meds = state.medications.filter((m) => m.memberId === memberId);
    const now = Date.now();
    const appts = state.appointments.filter((a) => a.memberId === memberId && a.status === 'upcoming' && new Date(a.at).getTime() - 3600e3 > now);
    const signature = JSON.stringify([state.familyId, memberId,
      meds.map((m) => [m.id, text.doseTitle(m.name), text.doseBody(m.dose), m.times]),
      appts.map((a) => [a.id, a.at, text.apptTitle(a.title), text.apptBody(a.provider)]),
    ]);
    if (signature === lastSignature) return;
    const perm = await Notifications.getPermissionsAsync();
    // Not allowed yet (e.g. the permission prompt is still showing): try again on the next sync.
    if (!perm.granted || started !== generation) return;
    // A partial replacement must not keep the old signature and suppress a retry.
    lastSignature = '';
    await Notifications.cancelAllScheduledNotificationsAsync();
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
        content: { title: text.apptTitle(a.title), body: text.apptBody(a.provider), data: { route: '/tools/appointments' } },
        trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: new Date(new Date(a.at).getTime() - 3600e3) },
      });
    }
    if (started === generation) lastSignature = signature;
  });
}

/** Remove every scheduled reminder (sign-out, account deletion). */
export async function clearReminders(): Promise<void> {
  generation++;
  if (Platform.OS === 'web') { lastSignature = ''; return; }
  return enqueue(async () => {
    lastSignature = '';
    await Notifications.cancelAllScheduledNotificationsAsync();
  });
}
