import * as ImagePicker from 'expo-image-picker';
import { supabase } from '@/lib/supabase';

/** Let the user take or choose a photo. Returns a local URI, or null if cancelled. */
export async function pickReceipt(source: 'camera' | 'library'): Promise<string | null> {
  const opts: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], quality: 0.6, allowsEditing: false };
  if (source === 'camera') {
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) return null;
    const r = await ImagePicker.launchCameraAsync(opts);
    return r.canceled ? null : r.assets[0]?.uri ?? null;
  }
  const r = await ImagePicker.launchImageLibraryAsync(opts);
  return r.canceled ? null : r.assets[0]?.uri ?? null;
}

/** Upload to the family's private receipts folder. Returns the storage path. */
export async function uploadReceipt(familyId: string, requestId: string, uri: string): Promise<string> {
  if (!supabase) throw new Error('offline');
  const body = await (await fetch(uri)).arrayBuffer();
  const path = `${familyId}/${requestId}-${Date.now()}.jpg`;
  const { error } = await supabase.storage.from('receipts').upload(path, body, { contentType: 'image/jpeg', upsert: false });
  if (error) throw error;
  return path;
}

/** Stored paths need a short-lived signed URL; demo-mode local URIs are shown as-is. */
export async function receiptUrl(path: string): Promise<string | null> {
  if (/^(file|blob|data|https?):/.test(path)) return path;
  if (!supabase) return null;
  const { data } = await supabase.storage.from('receipts').createSignedUrl(path, 3600);
  return data?.signedUrl ?? null;
}
