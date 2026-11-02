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
// The token this device claimed for the person signed in now, and the locale it was claimed with (none after sign-out).
let claimed: { token: string; locale: 'en' | 'es' } | null = null;
const localeOf = (lng: string | undefined): 'en' | 'es' => (lng === 'es' ? 'es' : 'en');
// A language change that couldn't be saved with the token (offline, a server error): retryPushLocale tries again.
let localeOwed = false;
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
    const current = await Notifications.getPermissionsAsync();
    if (!current.granted && opts.ask === false) return false;
    const status = current.granted ? 'granted' : (await Notifications.requestPermissionsAsync()).status;
    if (status !== 'granted' || started !== generation) return false;
    const projectId = Constants.expoConfig?.extra?.eas?.projectId as string | undefined;
    const { data: token } = await Notifications.getExpoPushTokenAsync(projectId ? { projectId } : undefined);
    return await enqueue(async () => {
      if (started !== generation || !supabase || !userId) return false;
      const locale = localeOf(i18n.language);
      const { error } = await supabase.rpc('claim_push_token', { p_token: token, p_platform: Platform.OS, p_locale: locale });
      if (error || started !== generation) return false;
      claimed = { token, locale };
      if (locale === localeOf(i18n.language)) localeOwed = false;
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
 * writes. A failure shows nothing: it is remembered, and retryPushLocale (on the next foreground or reconnect) tries
 * again until it is saved.
 */
export async function refreshPushLocale(): Promise<void> {
  // Always queued, even before anything is claimed: a registration claim may be in flight, and this then runs after it
  // (a change before the registration's own claim is read by that claim).
  const started = generation;
  await enqueue(async () => {
    const c = claimed;
    // Read when it runs, so quick switches end on the language picked last.
    const locale = localeOf(i18n.language);
    if (!c || !supabase || started !== generation || c.locale === locale) {
      if (c && c.locale === locale) localeOwed = false;
      return;
    }
    try {
      const { error } = await supabase.rpc('claim_push_token', { p_token: c.token, p_platform: Platform.OS, p_locale: locale });
      if (started !== generation || claimed?.token !== c.token) return;
      if (!error) claimed = { token: c.token, locale };
      localeOwed = !!error;
    } catch {
      // Offline: the token keeps its old locale until a retry saves it.
      if (started === generation && claimed?.token === c.token) localeOwed = true;
    }
  });
}

/** The app is back (foreground, a reconnect): save a language change that couldn't be saved before. */
export function retryPushLocale(): Promise<void> {
  return localeOwed ? refreshPushLocale() : Promise.resolve();
}

// Every language change (the settings switch, or the saved language restored at launch after registering).
i18n.on?.('languageChanged', () => void refreshPushLocale());

/** Resolves false when this device's token couldn't be released (the caller keeps the clean-up owed). */
export async function unregisterPush(): Promise<boolean> {
  // Invalidate permission/token lookups immediately, but drain an accepted write
  // before deleting it. Permission dialogs never block logout.
  generation++;
  claimed = null;
  localeOwed = false;
  if (Platform.OS === 'web' || !Device.isDevice || !supabase) return true;
  return enqueue(async () => {
    // The saved token works offline; asking Expo for it needs the network.
    let token = await AsyncStorage.getItem(TOKEN_KEY).catch(() => null);
    if (!token) {
      try {
        const projectId = Constants.expoConfig?.extra?.eas?.projectId as string | undefined;
        token = (await Notifications.getExpoPushTokenAsync(projectId ? { projectId } : undefined)).data;
      } catch {
        // No token saved and none to look up (never registered here): nothing to release.
        return true;
      }
    }
    return release(token);
  });
}
