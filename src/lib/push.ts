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

/** Ask for permission (once) and save this device's Expo push token for the signed-in user. */
export async function registerForPush(userId: string): Promise<boolean> {
  if (Platform.OS === 'web' || !Device.isDevice || !supabase) return false;
  try {
    const current = await Notifications.getPermissionsAsync();
    const status = current.granted ? 'granted' : (await Notifications.requestPermissionsAsync()).status;
    if (status !== 'granted') return false;
    const projectId = Constants.expoConfig?.extra?.eas?.projectId as string | undefined;
    const { data: token } = await Notifications.getExpoPushTokenAsync(projectId ? { projectId } : undefined);
    await supabase.from('push_tokens').upsert({ token, user_id: userId, platform: Platform.OS, locale: i18n.language === 'es' ? 'es' : 'en', updated_at: new Date().toISOString() });
    return true;
  } catch {
    return false;
  }
}

export async function unregisterPush(): Promise<void> {
  if (Platform.OS === 'web' || !Device.isDevice || !supabase) return;
  try {
    const projectId = Constants.expoConfig?.extra?.eas?.projectId as string | undefined;
    const { data: token } = await Notifications.getExpoPushTokenAsync(projectId ? { projectId } : undefined);
    await supabase.from('push_tokens').delete().eq('token', token);
  } catch {
    /* best effort */
  }
}
