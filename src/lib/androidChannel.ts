import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';

// The default channel matches the expo-notifications plugin. No family identities
// or health details in channel names. Android preserves the user's channel settings.
export const ALERTS = 'familybridge';
export const REMINDERS = 'familybridge-reminders';

export async function ensureChannel(id: typeof ALERTS | typeof REMINDERS): Promise<boolean> {
  if (Platform.OS !== 'android' || Number(Platform.Version) < 26) return true;
  const channel = await Notifications.setNotificationChannelAsync(id, {
    name: id === ALERTS ? 'FamilyBridge' : 'FamilyBridge · Reminders / Recordatorios',
    importance: id === ALERTS ? Notifications.AndroidImportance.HIGH : Notifications.AndroidImportance.DEFAULT,
    lockscreenVisibility: Notifications.AndroidNotificationVisibility.PRIVATE,
    sound: 'default',
  });
  return !!channel && channel.importance !== Notifications.AndroidImportance.NONE;
}

/** Existing local reminders can be disabled independently of remote alerts. */
export async function remindersBlocked(): Promise<boolean> {
  if (Platform.OS !== 'android' || Number(Platform.Version) < 26) return false;
  const channel = await Notifications.getNotificationChannelAsync(REMINDERS);
  return channel?.importance === Notifications.AndroidImportance.NONE;
}

/** Device settings only. Permission does not prove push registration or delivery. */
export async function androidNotificationStatus() {
  if (!(await Notifications.getPermissionsAsync()).granted) return 'off' as const;
  if (Number(Platform.Version) >= 26) {
    const alerts = await Notifications.getNotificationChannelAsync(ALERTS);
    if (alerts?.importance === Notifications.AndroidImportance.NONE) return 'off' as const;
  }
  const { default: Constants } = await import('expo-constants');
  return Constants.expoConfig?.extra?.androidPushConfigured === true ? 'allowed' as const : 'local' as const;
}
