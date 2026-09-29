import Constants from 'expo-constants';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import i18n from '@/i18n';
import { supabase } from '@/lib/supabase';

if (Platform.OS !== 'web') {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }),
  });
}

let generation = 0;
let pending: Promise<unknown> = Promise.resolve();
function enqueue<T>(task: () => Promise<T>): Promise<T> {
  const result = pending.then(task);
  pending = result.catch(() => {});
  return result;
}

/** Ask for permission (once) and save this device's Expo push token for the signed-in user. */
export async function registerForPush(userId: string): Promise<boolean> {
  if (Platform.OS === 'web' || !Device.isDevice || !supabase) return false;
  const started = generation;
  try {
    const current = await Notifications.getPermissionsAsync();
    const status = current.granted ? 'granted' : (await Notifications.requestPermissionsAsync()).status;
    if (status !== 'granted' || started !== generation) return false;
    const projectId = Constants.expoConfig?.extra?.eas?.projectId as string | undefined;
    const { data: token } = await Notifications.getExpoPushTokenAsync(projectId ? { projectId } : undefined);
    return await enqueue(async () => {
      if (started !== generation || !supabase) return false;
      const { error } = await supabase.from('push_tokens').upsert({ token, user_id: userId, platform: Platform.OS, locale: i18n.language === 'es' ? 'es' : 'en', updated_at: new Date().toISOString() });
      return !error && started === generation;
    });
  } catch {
    return false;
  }
}

export async function unregisterPush(): Promise<void> {
  // Invalidate permission/token lookups immediately, but drain an accepted write
  // before deleting it. Permission dialogs never block logout.
  generation++;
  if (Platform.OS === 'web' || !Device.isDevice || !supabase) return;
  await enqueue(async () => {
    try {
      const projectId = Constants.expoConfig?.extra?.eas?.projectId as string | undefined;
      const { data: token } = await Notifications.getExpoPushTokenAsync(projectId ? { projectId } : undefined);
      await supabase!.from('push_tokens').delete().eq('token', token);
    } catch {
      /* best effort; offline server-token revocation is not guaranteed */
    }
  });
}
