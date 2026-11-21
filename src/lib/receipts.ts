import * as ImagePicker from 'expo-image-picker';
import { Platform } from 'react-native';
import { supabase } from '@/lib/supabase';
import { pickWebImages } from '@/lib/webImagePick';

/** The receipt photo types the receipts bucket takes (and a browser can show). */
const RECEIPT_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

/**
 * Let the user take or choose a photo. Returns a local URI, or null if cancelled. Camera access refused (now or
 * earlier, in Settings) throws Error('camera-denied'), so the screen can say so instead of looking like a cancel.
 */
export async function pickReceipt(source: 'camera' | 'library'): Promise<string | null> {
  // Compatible: a photo kept in Apple's HEIC format is handed over as a JPEG, which is what it is then stored and sent as.
  const opts: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], quality: 0.6, allowsEditing: false, preferredAssetRepresentationMode: ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Compatible };
  if (source === 'camera') {
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) throw new Error('camera-denied');
    const r = await ImagePicker.launchCameraAsync(opts);
    return r.canceled ? null : r.assets[0]?.uri ?? null;
  }
  // On the web, through the file picker: the image picker never settles on a non-image, which now fails as
  // Error('unsupported') instead.
  if (Platform.OS === 'web') return (await pickWebImages(RECEIPT_TYPES, false))[0]?.uri ?? null;
  const r = await ImagePicker.launchImageLibraryAsync(opts);
  return r.canceled ? null : r.assets[0]?.uri ?? null;
}

/** Upload to the family's private receipts folder. Returns the storage path. */
export async function uploadReceipt(familyId: string, requestId: string, uri: string, stillOpen: () => boolean = () => true): Promise<string | null> {
  if (!supabase) throw new Error('offline');
  const body = await (await fetch(uri)).arrayBuffer();
  // Moved to another family while the photo was read: nothing is uploaded, so nothing is left in this family's
  // bucket that no request points to (the app can't delete it, and account deletion only removes stored paths).
  if (!stillOpen()) return null;
  const path = `${familyId}/${requestId}-${Date.now()}.jpg`;
  const { error } = await supabase.storage.from('receipts').upload(path, body, { contentType: 'image/jpeg', upsert: false });
  if (error) throw error;
  return path;
}

/**
 * A path in the receipts bucket: `<familyId>/<file>`, nothing that reads as an address (no scheme, no leading slash, no
 * "..", no backslash). With `familyId`, it must be in that family's folder.
 */
export function isReceiptPath(path: string, familyId?: string): boolean {
  if (!path || /[:\\]/.test(path) || path.startsWith('/') || path.split('/').some((p) => p === '..' || p === '.' || p === '')) return false;
  const [folder, ...rest] = path.split('/');
  return rest.length > 0 && (!familyId || folder === familyId);
}

/** A photo picked on this device (the demo keeps these, uploading nothing). */
const LOCAL_URI = /^(file|content|blob|data):/;

/** Whether a request's receipt_path is one this app shows as a receipt (see receiptUrl). */
export const receiptShown = (path: string | undefined, opts: { demo: boolean; familyId?: string }): path is string =>
  !!path && (opts.demo ? LOCAL_URI.test(path) : isReceiptPath(path, opts.familyId));

/**
 * The address to show a receipt at. A stored path gets a short-lived signed URL from the receipts bucket. A raw URI (a
 * photo picked on this device) is shown as-is only in the demo, where nothing is uploaded: a synced row's receipt_path
 * is set by a family member, and an outside address there must not be opened (or shown) as their receipt. Anything
 * else shows no receipt.
 */
export async function receiptUrl(path: string, opts: { demo: boolean; familyId?: string }): Promise<string | null> {
  if (!receiptShown(path, opts)) return null;
  if (opts.demo) return path;
  if (!supabase) return null;
  const { data } = await supabase.storage.from('receipts').createSignedUrl(path, 3600);
  return data?.signedUrl ?? null;
}
