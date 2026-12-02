import * as ImagePicker from 'expo-image-picker';
import { Platform } from 'react-native';
import { supabase } from '@/lib/supabase';
import { pickWebImages } from '@/lib/webImagePick';
import type { ReceiptSource } from '@/types';
import * as DocumentPicker from 'expo-document-picker';

/** The receipt photo types the receipts bucket takes (and a browser can show). */
const RECEIPT_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
/** A bill or receipt file: a photo, a screenshot or a PDF (the receipts bucket takes these, up to 10 MB). */
const FILE_TYPES = [...RECEIPT_TYPES, 'application/pdf'];
export const MAX_FILE_BYTES = 10 * 1024 * 1024;
const EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'application/pdf': 'pdf' };

/** A picked bill or receipt, ready to upload (or, in the demo, to show as it is). */
export interface PickedFile {
  uri: string;
  ext: 'jpg' | 'png' | 'webp' | 'pdf';
  contentType: string;
  source: ReceiptSource;
}

// Compatible: a photo kept in Apple's HEIC format is handed over as a JPEG, which is what it is then stored and sent as.
const PHOTO_OPTS: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], quality: 0.6, allowsEditing: false, preferredAssetRepresentationMode: ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Compatible };

/**
 * A bill or receipt: 'camera' (a photo taken now, in the app), 'library' (a photo or screenshot), 'file' (a PDF or an
 * image from Files: bills often arrive by email). null when cancelled. Camera access refused throws
 * Error('camera-denied'); a file of another type Error('unsupported'); one over 10 MB Error('too-large').
 */
export async function pickMoneyFile(source: ReceiptSource): Promise<PickedFile | null> {
  if (source === 'camera') {
    // The web can't promise a live camera photo; callers don't offer it there.
    if (Platform.OS === 'web') throw new Error('camera-web');
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) throw new Error('camera-denied');
    const r = await ImagePicker.launchCameraAsync(PHOTO_OPTS);
    const uri = r.canceled ? null : r.assets[0]?.uri ?? null;
    return uri ? { uri, ext: 'jpg', contentType: 'image/jpeg', source } : null;
  }
  if (source === 'library' && Platform.OS !== 'web') {
    const r = await ImagePicker.launchImageLibraryAsync(PHOTO_OPTS);
    const uri = r.canceled ? null : r.assets[0]?.uri ?? null;
    return uri ? { uri, ext: 'jpg', contentType: 'image/jpeg', source } : null;
  }
  // Files (and, on the web, photos too: see webImagePick), with their real type.
  const types = source === 'file' ? FILE_TYPES : RECEIPT_TYPES;
  const r = await DocumentPicker.getDocumentAsync({ type: types, multiple: false, copyToCacheDirectory: true });
  if (r.canceled) return null;
  const a = r.assets[0];
  if (!a) return null;
  if (!a.mimeType || !types.includes(a.mimeType)) throw new Error('unsupported');
  if (typeof a.size === 'number' && a.size > MAX_FILE_BYTES) throw new Error('too-large');
  return { uri: a.uri, ext: EXT[a.mimeType] as PickedFile['ext'], contentType: a.mimeType, source };
}

/**
 * Let the user take or choose a photo. Returns a local URI, or null if cancelled. Camera access refused (now or
 * earlier, in Settings) throws Error('camera-denied'), so the screen can say so instead of looking like a cancel.
 */
export async function pickReceipt(source: 'camera' | 'library'): Promise<string | null> {
  if (source === 'camera') {
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) throw new Error('camera-denied');
    const r = await ImagePicker.launchCameraAsync(PHOTO_OPTS);
    return r.canceled ? null : r.assets[0]?.uri ?? null;
  }
  // On the web, through the file picker: the image picker never settles on a non-image, which now fails as
  // Error('unsupported') instead.
  if (Platform.OS === 'web') return (await pickWebImages(RECEIPT_TYPES, false))[0]?.uri ?? null;
  const r = await ImagePicker.launchImageLibraryAsync(PHOTO_OPTS);
  return r.canceled ? null : r.assets[0]?.uri ?? null;
}

/**
 * Upload to the family's private receipts folder. Returns the storage path: `<family>/<request>-<ms>.<ext>` for a
 * receipt, `<family>/<request>-proof-<ms>.<ext>` for the bill sent with a request (the database checks both).
 */
export async function uploadReceipt(familyId: string, requestId: string, uri: string, stillOpen: () => boolean = () => true, file: { ext?: string; contentType?: string; proof?: boolean } = {}): Promise<string | null> {
  if (!supabase) throw new Error('offline');
  const body = await (await fetch(uri)).arrayBuffer();
  // Moved to another family while the photo was read: nothing is uploaded, so nothing is left in this family's
  // bucket that no request points to (the app can't delete it, and account deletion only removes stored paths).
  if (!stillOpen()) return null;
  if (body.byteLength > MAX_FILE_BYTES) throw new Error('too-large');
  const path = `${familyId}/${requestId}-${file.proof ? 'proof-' : ''}${Date.now()}.${file.ext ?? 'jpg'}`;
  const { error } = await supabase.storage.from('receipts').upload(path, body, { contentType: file.contentType ?? 'image/jpeg', upsert: false });
  if (error) throw error;
  return path;
}

/** Files whose check this app asked for already (this session): each file is asked about once. */
const asked = new Set<string>();
/** Requests whose bill or receipt is being saved now: not asked about until the save is in (the server has no row yet). */
const saving = new Set<string>();
export function markSaving(requestId: string, on: boolean) {
  if (on) saving.add(requestId);
  else saving.delete(requestId);
}

/**
 * Ask for the AI check of one file once per session (after sending it, or when the money screen finds a file with no
 * check: a check that never came back). Answers whether it asked now.
 */
export async function checkOnce(requestId: string, kind: 'proof' | 'receipt', path: string): Promise<boolean> {
  return (await tryCheck(requestId, kind, path)) === 'asked';
}
/** 'asked': the call went through now. 'skipped': asked already, or its save is on its way. 'failed': the call failed. */
async function tryCheck(requestId: string, kind: 'proof' | 'receipt', path: string): Promise<'asked' | 'skipped' | 'failed'> {
  const key = `${requestId}:${kind}:${path}`;
  if (asked.has(key) || saving.has(requestId)) return 'skipped';
  asked.add(key);
  const ok = await requestMoneyCheck(requestId, kind);
  // A call that failed (no row yet, no signal) can be made again later.
  if (!ok) asked.delete(key);
  return ok ? 'asked' : 'failed';
}

/** How long to wait before asking again for a check whose call failed. */
export const CHECK_RETRY_MS: readonly number[] = [4000, 20000];
/**
 * checkOnce, asked again (twice at most) when the call itself failed: a receipt sent on a poor connection otherwise
 * stayed "the check isn't back yet" with no word to the parents until the sender opened Money again. The server answers
 * every call that reaches it with a saved result ("not checked by AI" when the AI isn't used) and tells the parents.
 */
export async function checkWithRetry(requestId: string, kind: 'proof' | 'receipt', path: string, waits: readonly number[] = CHECK_RETRY_MS, sleep: (ms: number) => Promise<void> = (ms) => new Promise((done) => setTimeout(done, ms))): Promise<boolean> {
  for (let i = 0; ; i++) {
    const got = await tryCheck(requestId, kind, path);
    if (got !== 'failed' || i >= waits.length) return got === 'asked';
    await sleep(waits[i]);
  }
}

/**
 * Ask the server's AI to check a request's bill ('proof') or receipt. Never in the demo. The answer is saved on the
 * request (and comes back with the family's next read); a failure here leaves it "not checked by AI" for parents.
 */
export async function requestMoneyCheck(requestId: string, kind: 'proof' | 'receipt'): Promise<boolean> {
  if (!supabase) return false;
  const { error } = await supabase.functions.invoke('money-proof', { body: { requestId, kind } }).then((r) => r, (e: unknown) => ({ error: e }));
  return !error;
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
