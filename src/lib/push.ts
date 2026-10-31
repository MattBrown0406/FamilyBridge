import AsyncStorage from '@react-native-async-storage/async-storage';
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

// This device's token, so signing out can release it without asking Expo (which needs the network).
// A release that fails is retried by the sign-out cleanup that runs on every signed-out launch.
const TOKEN_KEY = 'familybridge:push:token';

let generation = 0;
let pending: Promise<unknown> = Promise.resolve();
function enqueue<T>(task: () => Promise<T>): Promise<T> {
  const result = pending.then(task);
  pending = result.catch(() => {});
  return result;
}

async function release(token: string): Promise<void> {
  try {
    await supabase?.rpc('release_push_token', { p_token: token });
  } catch {
    /* offline: retried on the next signed-out launch */
  }
}

/**
 * Ask for permission (once) and register this device for the signed-in user (taking it over from anyone before).
 * ask: false only checks the permission (a retry after the person already saw the prompt), never asks again.
 */
export async function registerForPush(userId: string, opts: { ask?: boolean } = {}): Promise<boolean> {
  if (Platform.OS === 'web' || !Device.isDevice || !supabase) return false;
  const started = generation;
  try {
    const current = await Notifications.getPermissionsAsync();
    if (!current.granted && opts.ask === false) return false;
    const status = current.granted ? 'granted' : (await Notifications.requestPermissionsAsync()).status;
    if (status !== 'granted' || started !== generation) return false;
    const projectId = Constants.expoConfig?.extra?.eas?.projectId as string | undefined;
    const { data: token } = await Notifications.getExpoPushTokenAsync(projectId ? { projectId } : undefined);
    return await enqueue(async () => {
      if (started !== generation || !supabase || !userId) return false;
      const { error } = await supabase.rpc('claim_push_token', { p_token: token, p_platform: Platform.OS, p_locale: i18n.language === 'es' ? 'es' : 'en' });
      if (error || started !== generation) return false;
      await AsyncStorage.setItem(TOKEN_KEY, token).catch(() => {});
      return true;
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
    // The saved token works offline; asking Expo for it needs the network.
    let token = await AsyncStorage.getItem(TOKEN_KEY).catch(() => null);
    if (!token) {
      try {
        const projectId = Constants.expoConfig?.extra?.eas?.projectId as string | undefined;
        token = (await Notifications.getExpoPushTokenAsync(projectId ? { projectId } : undefined)).data;
      } catch {
        return;
      }
    }
    await release(token);
  });
}
