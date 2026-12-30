import * as Notifications from 'expo-notifications';
import { ensureChannel, REMINDERS } from '@/lib/androidChannel';
import { Platform } from 'react-native';
import { dayKey, parseDay } from '@/lib/dates';
import { medTimes } from '@/lib/medTimes';
import { myDays } from '@/lib/safety';
import { remindsApptCheckIn, remindsDoses, remindsKit } from '@/lib/todayReminders';
import type { ApptKind, FamilyState } from '@/types';

export interface ReminderText {
  privateBody?: string;
  /** whose: the member's name for a medication you look after for someone else (none for your own). */
  doseTitle: (med: string, whose?: string) => string;
  doseBody: (dose: string) => string;
  /** kind: an appointment saved without a name is called by its type, in the reader's language. */
  apptTitle: (title: string, kind: ApptKind, whose?: string) => string;
  apptBody: (provider: string) => string;
  /** The body for someone else's medication or appointment: what it is stays in the app. */
  forSomeoneBody: () => string;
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
 * On-device reminders for the medication times (daily) and appointments (1 hour before) the viewer is reminded about
 * on Today: their own, and those of a member with no account they look after (doses: whoever manages them;
 * appointments: a parent or partner). Naloxone kits follow Today's rule too (remindsKit). `who`: whether the family
 * is synced and whether this is the demo (in the offline demo nobody has an account, so only your own things).
 * `easy`: the person uses Easy view, which keeps the phone quiet: only their own and the ones they look after. Every
 * reminder Today's rules give this person stays (doses they manage, their own appointments and those of a member with
 * no account they look after, and each naloxone kit that falls to them, which may be the only phone it reaches); only
 * the outreach days stop. Switching it off brings them back.
 * Rebuilt whenever those change; no server involved.
 */
export async function syncReminders(state: FamilyState, memberId: string, text: ReminderText, who: { synced?: boolean; demo?: boolean; easy?: boolean } = {}): Promise<void> {
  if (Platform.OS === 'web') return;
  const started = generation;
  return enqueue(async () => {
    if (started !== generation) return;
    // Cleanup is independent of permission and must precede any new identity's schedule.
    await cancelPendingCleanup();
    if (started !== generation) return;
    const synced = !!who.synced;
    const demo = !!who.demo;
    const easy = !!who.easy;
    // The viewer's own member row (a parent or partner is reminded about more); without it, only their own things.
    const me = state.members.find((m) => m.id === memberId);
    const whose = (id: string) => (id === memberId ? undefined : (state.members.find((m) => m.id === id)?.name ?? ''));
    const meds = state.medications.filter((m) => remindsDoses(state, memberId, synced, m));
    const now = Date.now();
    const appts = state.appointments.filter((a) => (a.memberId === memberId || (!!me && remindsApptCheckIn(state, me, synced, demo, a))) && a.status === 'upcoming' && new Date(a.at).getTime() - 3600e3 > now)
      .sort((a, b) => Date.parse(a.at) - Date.parse(b.at)).slice(0, 40);
    const kits = (state.naloxoneKits ?? []).filter((k) => k.expiresOn && (me ? remindsKit(state, me, synced, demo, k) : k.holderId === memberId || (!k.holderId && k.createdBy === memberId)));
    // Naloxone: two weeks before it expires and on the day, at 10:00 (only dates still ahead).
    const kitAlerts = kits.flatMap((k) => {
      const exp = parseDay(k.expiresOn!);
      return [{ at: new Date(exp.getFullYear(), exp.getMonth(), exp.getDate() - 14, 10), today: false }, { at: new Date(exp.getFullYear(), exp.getMonth(), exp.getDate(), 10), today: true }]
        .filter((x) => x.at.getTime() > now)
        .map((x) => ({ id: k.id, at: x.at, body: text.kitBody(k.location, dayKey(exp), x.today) }));
    }).sort((a, b) => a.at.getTime() - b.at.getTime()).slice(0, 10);
    const outreachDays = !easy && state.outreachRotation && state.members.some((m) => m.role === 'recovery' && !m.left) ? myDays(state, memberId) : [];
    // Who is reminded is in it too (synced, demo, and each item with whose it is), so a change reschedules.
    const privacy = text.privateBody;
    const preview = (title: string, body: string) => privacy ? { title: 'FamilyBridge', body: privacy } : { title, body };
    const signature = JSON.stringify([privacy, state.familyId, memberId, synced, demo, easy,
      meds.map((m) => [m.id, m.memberId, text.doseTitle(m.name, whose(m.memberId)), text.doseBody(m.dose), m.times]),
      appts.map((a) => [a.id, a.memberId, a.at, text.apptTitle(a.title, a.kind, whose(a.memberId)), text.apptBody(a.provider)]),
      kitAlerts.map((k) => [k.id, k.at.toISOString(), k.body, text.kitTitle()]),
      outreachDays, outreachDays.length ? [text.outreachTitle(), text.outreachBody()] : [],
    ]);
    if (signature === lastSignature) return;
    // A changed Android schedule must remove obsolete alarms even if a muted
    // channel prevents the replacement. Otherwise old details may reappear on unmute.
    const android = Platform.OS === 'android';
    if (privacy || android) {
      lastSignature = '';
      cleanupPending = true;
      await cancelPendingCleanup();
    }
    if (started !== generation) return;
    if (android && (!(await ensureChannel(REMINDERS)) || started !== generation)) return;
    const channel = android && Number(Platform.Version) >= 26 ? { channelId: REMINDERS } : {};
    const perm = await Notifications.getPermissionsAsync();
    // Not allowed yet (e.g. the permission prompt is still showing): try again on the next sync.
    if (!perm.granted || started !== generation) return;
    // A partial replacement must not keep the old signature and suppress a retry.
    lastSignature = '';
    if (!privacy && !android) {
      cleanupPending = true;
      await cancelPendingCleanup();
    }
    for (const med of meds) {
      // Older records may contain invalid or duplicate times. A rejected
      // native trigger would also prevent the later appointments and kits.
      for (const t of medTimes(med.times)) {
        if (started !== generation) return;
        const [hour, minute] = t.split(':').map(Number);
        await Notifications.scheduleNotificationAsync({
          content: { ...preview(text.doseTitle(med.name, whose(med.memberId)), whose(med.memberId) !== undefined ? text.forSomeoneBody() : text.doseBody(med.dose)), data: { route: '/tools/medications' } },
          trigger: { ...channel, type: Notifications.SchedulableTriggerInputTypes.DAILY, hour, minute },
        });
      }
    }
    for (const a of appts) {
      if (started !== generation) return;
      await Notifications.scheduleNotificationAsync({
        content: { ...preview(text.apptTitle(a.title, a.kind, whose(a.memberId)), whose(a.memberId) !== undefined ? text.forSomeoneBody() : text.apptBody(a.provider)), data: { route: '/tools/appointments' } },
        trigger: { ...channel, type: Notifications.SchedulableTriggerInputTypes.DATE, date: new Date(new Date(a.at).getTime() - 3600e3) },
      });
    }
    for (const k of kitAlerts) {
      if (started !== generation) return;
      await Notifications.scheduleNotificationAsync({
        content: { ...preview(text.kitTitle(), k.body), data: { route: '/tools/naloxone' } },
        trigger: { ...channel, type: Notifications.SchedulableTriggerInputTypes.DATE, date: k.at },
      });
    }
    for (const d of outreachDays) {
      if (started !== generation) return;
      // Expo weekdays run 1 (Sunday) to 7 (Saturday); the rotation stores 0 (Sunday) to 6.
      await Notifications.scheduleNotificationAsync({
        content: { ...preview(text.outreachTitle(), text.outreachBody()), data: { route: '/tools/outreach' } },
        trigger: { ...channel, type: Notifications.SchedulableTriggerInputTypes.WEEKLY, weekday: d + 1, hour: 18, minute: 0 },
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
