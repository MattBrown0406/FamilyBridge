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

/**
 * On-device reminders for the viewer's own medication times (daily) and appointments (1 hour before).
 * Rebuilt whenever those change; no server involved.
 */
export async function syncReminders(state: FamilyState, memberId: string, text: ReminderText): Promise<void> {
  if (Platform.OS === 'web') return;
  const meds = state.medications.filter((m) => m.memberId === memberId);
  const now = Date.now();
  const appts = state.appointments.filter((a) => a.memberId === memberId && a.status === 'upcoming' && new Date(a.at).getTime() - 3600e3 > now);
  // Includes a sample of the reminder text, so a language change reschedules them.
  const signature = JSON.stringify([meds.map((m) => [m.id, m.name, m.dose, m.times]), appts.map((a) => [a.id, a.at, a.title]), text.doseTitle('·')]);
  if (signature === lastSignature) return;
  try {
    const perm = await Notifications.getPermissionsAsync();
    // Not allowed yet (e.g. the permission prompt is still showing): try again on the next sync.
    if (!perm.granted) return;
    await Notifications.cancelAllScheduledNotificationsAsync();
    for (const med of meds) {
      for (const t of med.times) {
        const [hour, minute] = t.split(':').map(Number);
        await Notifications.scheduleNotificationAsync({
          content: { title: text.doseTitle(med.name), body: text.doseBody(med.dose), data: { route: '/tools/medications' } },
          trigger: { type: Notifications.SchedulableTriggerInputTypes.DAILY, hour, minute },
        });
      }
    }
    for (const a of appts.slice(0, 40)) {
      await Notifications.scheduleNotificationAsync({
        content: { title: text.apptTitle(a.title), body: text.apptBody(a.provider), data: { route: '/tools/appointments' } },
        trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: new Date(new Date(a.at).getTime() - 3600e3) },
      });
    }
    lastSignature = signature;
  } catch {
    /* reminders are a convenience; never block the app */
  }
}

/** Remove every scheduled reminder (sign-out, account deletion). */
export async function clearReminders(): Promise<void> {
  lastSignature = '';
  if (Platform.OS === 'web') return;
  await Notifications.cancelAllScheduledNotificationsAsync().catch(() => {});
}
