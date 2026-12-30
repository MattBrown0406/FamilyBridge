import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';
import { ALERTS, ensureChannel } from '@/lib/androidChannel';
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
export const PRIVACY_KEY = 'familybridge:private-previews';
const TOKEN_KEY = 'familybridge:push:token';

/** Asking Expo for the token can hang. A lookup that never answers must not hold the token queue (and so a later claim). */
export const TOKEN_LOOKUP_MS = 8_000;
async function expoToken(): Promise<string> {
  if (Platform.OS === 'android' && Constants.expoConfig?.extra?.androidPushConfigured !== true) {
    throw new Error('Android remote notifications are not configured');
  }
  const projectId = Constants.expoConfig?.extra?.eas?.projectId as string | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const { data } = await Promise.race([
      Notifications.getExpoPushTokenAsync(projectId ? { projectId } : undefined),
      new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('push token lookup timed out')), TOKEN_LOOKUP_MS); }),
    ]);
    return data;
  } finally {
    clearTimeout(timer);
  }
}

let generation = 0;
// The token this device claimed for the person signed in now, and the locale it was claimed with (none after sign-out).
let claimed: { token: string; locale: 'en' | 'es' } | null = null;
const localeOf = (lng: string | undefined): 'en' | 'es' => (lng === 'es' ? 'es' : 'en');
// A local-only install has no remote preference to update. An old token
// after an upgrade must still surface a registration problem.
export async function onlyLocalReminders(): Promise<boolean> {
  if (Platform.OS !== 'android' || Constants.expoConfig?.extra?.androidPushConfigured === true) return false;
  return !claimed && !(await AsyncStorage.getItem(TOKEN_KEY));
}
let pending: Promise<unknown> = Promise.resolve();
function enqueue<T>(task: () => Promise<T>): Promise<T> {
  const result = pending.then(task);
  pending = result.catch(() => {});
  return result;
}

/** false: not released (offline, a server error); retried by the next clean-up. */
async function release(token: string): Promise<boolean> {
  try {
    const r = await supabase?.rpc('release_push_token', { p_token: token });
    return !r?.error;
  } catch {
    /* offline: retried on the next signed-out launch */
    return false;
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
    // Android 13+ requires a channel before requesting notification permission.
    // Local reminders still need permission in builds without Firebase.
    if (Platform.OS === 'android') {
      if (!userId || !(await ensureChannel(ALERTS)) || started !== generation) return false;
    }
    const current = await Notifications.getPermissionsAsync();
    if (started !== generation || (!current.granted && opts.ask === false)) return false;
    const status = current.granted ? 'granted' : (await Notifications.requestPermissionsAsync()).status;
    if (status !== 'granted' || started !== generation) return false;
    const token = await expoToken();
    return await enqueue(async () => {
      if (started !== generation || !supabase || !userId) return false;
      const locale = localeOf(i18n.language);
      const preference = await AsyncStorage.getItem(PRIVACY_KEY);
      if (started !== generation) return false;
      const params = { p_token: token, p_platform: Platform.OS, p_locale: locale };
      const { error } = preference === '1' || preference === '0'
        ? await supabase.rpc('claim_push_with_privacy', { ...params, p_private: preference === '1' })
        : await supabase.rpc('claim_push_token', params);
      if (error || started !== generation) return false;
      claimed = { token, locale };
      await AsyncStorage.setItem(TOKEN_KEY, token).catch(() => {});
      return true;
    });
  } catch {
    return false;
  }
}

/**
 * The app language changed: pushes (and staff emails) go out in the locale saved with this device's token, which was
 * only set when the device registered. Claim the same token again with the new locale, in turn with the other token
 * writes. Best effort: a failure shows nothing, and the next registration sends the locale again.
 */
export async function refreshPushLocale(): Promise<void> {
  // Always queued, even before anything is claimed: a registration claim may be in flight, and this then runs after it
  // (a change before the registration's own claim is read by that claim).
  const started = generation;
  await enqueue(async () => {
    const c = claimed;
    // Read when it runs, so quick switches end on the language picked last.
    const locale = localeOf(i18n.language);
    if (!c || !supabase || started !== generation || c.locale === locale) return;
    try {
      const { error } = await supabase.rpc('claim_push_token', { p_token: c.token, p_platform: Platform.OS, p_locale: locale });
      if (!error && started === generation && claimed?.token === c.token) claimed = { token: c.token, locale };
    } catch {
      /* offline: the token keeps its old locale until the next registration */
    }
  });
}

// Every language change (the settings switch, or the saved language restored at launch after registering).
i18n.on?.('languageChanged', () => void refreshPushLocale());

/** Resolves false when this device's token couldn't be released (the caller keeps the clean-up owed). */
export async function unregisterPush(): Promise<boolean> {
  // Invalidate permission/token lookups immediately, but drain an accepted write
  // before deleting it. Permission dialogs never block logout.
  generation++;
  claimed = null;
  if (Platform.OS === 'web' || !Device.isDevice || !supabase) return true;
  return enqueue(async () => {
    // The saved token works offline; asking Expo for it needs the network.
    let token = await AsyncStorage.getItem(TOKEN_KEY).catch(() => null);
    if (!token) {
      try {
        token = await expoToken();
      } catch {
        // No token saved and none to look up (never registered here): nothing to release.
        return true;
      }
    }
    return release(token);
  });
}
