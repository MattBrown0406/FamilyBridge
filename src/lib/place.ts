import * as Location from 'expo-location';
import { Platform } from 'react-native';
import { isApproximate } from '@/lib/locationRules';
import type { Place } from '@/types';

/** How long to wait for the phone to say where it is. */
const FIX_TIMEOUT_MS = 20_000;
/** And for a name for that point: the point is what matters, and is saved without one. */
const NAME_TIMEOUT_MS = 4_000;

/**
 * Where the phone is right now, read once because its owner tapped a button. Only "while using the app" access is ever
 * asked for; nothing is tracked in the background. Throws Error('location-denied') when access is refused (now or
 * earlier, in Settings) and Error('location-unavailable') when the phone can't say where it is.
 */
export async function capturePlace(opts: { sample?: boolean } = {}): Promise<Place> {
  // The demos (the website's, and the app's own sample family) never ask for the person's real location: a check-in
  // there records a sample place, kept only in the sample family on the device.
  if (opts.sample || (Platform.OS === 'web' && process.env.EXPO_PUBLIC_DEMO_SITE === '1')) return { lat: 34.1466, lng: -118.1445, accuracyM: 20, place: 'Colorado Blvd, Pasadena, CA' };
  const perm = await Location.requestForegroundPermissionsAsync().catch(() => null);
  if (!perm?.granted) throw new Error('location-denied');
  let pos: Location.LocationObject | null = null;
  try {
    // A phone that never answers (deep indoors) must not leave a screen waiting for good.
    pos = await Promise.race([
      Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error('location-timeout')), FIX_TIMEOUT_MS)),
    ]);
  } catch {
    // Indoors a fresh fix can fail: the last one the phone has, if it is recent, still says where they are.
    pos = await Location.getLastKnownPositionAsync({ maxAge: 5 * 60e3 }).catch(() => null);
  }
  if (!pos) throw new Error('location-unavailable');
  const { latitude: lat, longitude: lng, accuracy } = pos.coords;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) throw new Error('location-unavailable');
  const accuracyM = accuracy != null && Number.isFinite(accuracy) ? Math.round(accuracy) : undefined;
  const place = await Promise.race([nameOf(lat, lng, isApproximate(accuracyM)), new Promise<undefined>((done) => setTimeout(() => done(undefined), NAME_TIMEOUT_MS))]);
  return { lat, lng, accuracyM, place };
}

/**
 * A readable name for a point, from the phone's own geocoder (none on the web: the point is still saved). A rough
 * point is named by its town only: a street there would be a guess.
 */
async function nameOf(lat: number, lng: number, rough: boolean): Promise<string | undefined> {
  if (Platform.OS === 'web') return undefined;
  try {
    const [a] = await Location.reverseGeocodeAsync({ latitude: lat, longitude: lng });
    if (!a) return undefined;
    const street = rough ? '' : a.name && a.name !== a.city ? a.name : a.street ?? '';
    const text = [street, a.city ?? a.subregion ?? '', a.region ?? ''].map((x) => (x ?? '').trim()).filter(Boolean).join(', ');
    return text ? text.slice(0, 200) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The point for a city, ZIP code or address someone typed, from the phone's own geocoder. Null when it finds nothing
 * (or on the web, which has no geocoder): the screen then asks for a different wording.
 */
export async function findPlace(text: string): Promise<{ lat: number; lng: number } | null> {
  const q = text.trim();
  if (q.length < 2 || Platform.OS === 'web') return null;
  try {
    const [hit] = await Location.geocodeAsync(q);
    return hit && Number.isFinite(hit.latitude) && Number.isFinite(hit.longitude) ? { lat: hit.latitude, lng: hit.longitude } : null;
  } catch {
    return null;
  }
}
