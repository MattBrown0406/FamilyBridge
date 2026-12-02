import AsyncStorage from '@react-native-async-storage/async-storage';
import * as StoreReview from 'expo-store-review';
import { Platform } from 'react-native';
import { crisisShown } from '@/lib/crisisOpen';

/**
 * Asking for an App Store rating (Nov 30: 0 ratings, and people skip apps with none in search). Only after good moments
 * — holding the line or bringing an ask to the family, finishing a family meeting, sharing a win — never in a crisis,
 * never in the first days, at most once every four months (Apple also caps it at three times a year and may show
 * nothing). On this phone only; nothing is sent anywhere.
 */
const KEY = 'familybridge:rating';
const MIN_DAYS = 5;
const MIN_MOMENTS = 2;
const GAP_DAYS = 120;
const DAY = 864e5;

type Seen = { first: number; moments: number; asked?: number };

export async function readRating(): Promise<Seen | null> {
  try {
    const raw = await AsyncStorage.getItem(KEY);
    const v = raw ? (JSON.parse(raw) as Seen) : null;
    return v && typeof v.first === 'number' && typeof v.moments === 'number' ? v : null;
  } catch {
    return null;
  }
}

/** Whether this good moment is the time to ask (pure, for tests). */
export function shouldAsk(seen: Seen, now = Date.now()): boolean {
  if (now - seen.first < MIN_DAYS * DAY) return false;
  if (seen.moments < MIN_MOMENTS) return false;
  if (seen.asked && now - seen.asked < GAP_DAYS * DAY) return false;
  return true;
}

/**
 * Called after a good moment has been saved. `live` is a signed-in family on the iPhone/iPad app (not the demo, not the
 * web). Asks a little later, so the saved screen shows first.
 */
export async function noteGoodMoment(live: boolean, now = Date.now()): Promise<boolean> {
  if (!live || Platform.OS !== 'ios') return false;
  const seen = (await readRating()) ?? { first: now, moments: 0 };
  const next: Seen = { ...seen, moments: seen.moments + 1 };
  const ask = shouldAsk(next, now);
  if (ask) next.asked = now;
  await AsyncStorage.setItem(KEY, JSON.stringify(next)).catch(() => {});
  if (!ask) return false;
  try {
    if (!(await StoreReview.isAvailableAsync())) return false;
    // Checked again when it's time: someone who opened crisis help (Help, SOS) meanwhile never gets Apple's rating sheet
    // over it.
    setTimeout(() => {
      if (!crisisShown()) void StoreReview.requestReview().catch(() => {});
    }, 1500);
    return true;
  } catch {
    return false;
  }
}

/**
 * Started counting on first use, so the five days run from the first time the app was used (called when a signed-in
 * family first loads: src/components/SwitchesAndUsage.tsx). Once: a later call keeps the first day.
 */
export async function markFirstUse(now = Date.now()): Promise<void> {
  if (await readRating()) return;
  await AsyncStorage.setItem(KEY, JSON.stringify({ first: now, moments: 0 })).catch(() => {});
}
