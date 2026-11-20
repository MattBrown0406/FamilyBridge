import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';
import { Platform } from 'react-native';
import { documentPath, docTypeOf, isDocumentPath } from '@/lib/documentRules';
import { supabase } from '@/lib/supabase';
import { DOC_MAX_BYTES, DOC_TYPES, type DocType } from '@/types';

/** A file chosen for the vault, still on this phone. */
export interface PickedDocument {
  uri: string;
  name: string;
  mime: DocType;
  sizeBytes: number;
}

/**
 * Thrown by the picker so the screen can say what happened: 'unsupported' (not a PDF or a photo), 'too-big' (over
 * 10 MB), 'camera-denied' (camera access refused, so it doesn't look like a cancel).
 */
export type DocumentPickError = 'unsupported' | 'too-big' | 'camera-denied';

/** Its size, read from the file itself when the picker didn't say. */
async function sizeOf(uri: string, given?: number | null): Promise<number> {
  if (given && given > 0) return given;
  const blob = await (await fetch(uri)).blob();
  return blob.size;
}

/** Take a photo of a paper document, choose a photo, or choose a file (PDF or photo). Null when cancelled. */
export async function pickDocument(source: 'camera' | 'library' | 'files'): Promise<PickedDocument | null> {
  // On the web every choice goes through the file picker (the image picker never settles on a non-image there).
  if (source === 'files' || Platform.OS === 'web') {
    const r = await DocumentPicker.getDocumentAsync({ type: source === 'files' ? [...DOC_TYPES] : DOC_TYPES.filter((t) => t !== 'application/pdf'), multiple: false, copyToCacheDirectory: true });
    if (r.canceled) return null;
    const a = r.assets[0];
    const mime = a ? docTypeOf(a.mimeType, a.name) : null;
    if (!a || !mime) throw new Error('unsupported');
    const sizeBytes = await sizeOf(a.uri, a.size);
    // An empty file is nothing to keep (the vault refuses one).
    if (sizeBytes < 1) throw new Error('unsupported');
    if (sizeBytes > DOC_MAX_BYTES) throw new Error('too-big');
    return { uri: a.uri, name: a.name, mime, sizeBytes };
  }
  // Compatible: a photo kept in Apple's HEIC format is handed over as a JPEG, which is what it is then stored and sent as.
  const opts: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], quality: 0.7, allowsEditing: false, preferredAssetRepresentationMode: ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Compatible };
  if (source === 'camera') {
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) throw new Error('camera-denied');
  }
  const r = source === 'camera' ? await ImagePicker.launchCameraAsync(opts) : await ImagePicker.launchImageLibraryAsync(opts);
  if (r.canceled) return null;
  const a = r.assets[0];
  if (!a) return null;
  // On a phone the picker re-encodes the photo as JPEG (or keeps a PNG).
  const mime: DocType = a.mimeType === 'image/png' ? 'image/png' : 'image/jpeg';
  const sizeBytes = await sizeOf(a.uri, a.fileSize);
  if (sizeBytes < 1) throw new Error('unsupported');
  if (sizeBytes > DOC_MAX_BYTES) throw new Error('too-big');
  return { uri: a.uri, name: a.fileName ?? 'photo.jpg', mime, sizeBytes };
}

/**
 * Upload to the family's private documents folder. Returns the storage path, or null when the family changed while
 * the file was being read (nothing is uploaded then, so nothing is left behind that no row points to).
 */
export async function uploadDocument(familyId: string, docId: string, file: PickedDocument, stillOpen: () => boolean = () => true): Promise<string | null> {
  if (!supabase) throw new Error('offline');
  const body = await (await fetch(file.uri)).arrayBuffer();
  if (!stillOpen()) return null;
  const path = documentPath(familyId, docId, file.mime, Date.now());
  const { error } = await supabase.storage.from('documents').upload(path, body, { contentType: file.mime, upsert: false });
  if (error) throw error;
  return path;
}

/** A photo or file picked on this device (the demo keeps these, uploading nothing). */
const LOCAL_URI = /^(file|content|blob|data):/;

/**
 * The address to open a document at: a short-lived signed link from the documents bucket. A raw device URI opens only
 * in the demo, where nothing is uploaded: a synced row's path is set by a family member, and an outside address
 * there must never be opened as their document. Anything else opens nothing.
 */
/** Whether a document can be opened at all here (in the demo only a file on this device can): known before the tap. */
export function canOpenDocument(path: string, demo: boolean): boolean {
  return !demo || LOCAL_URI.test(path);
}

export async function documentUrl(path: string, opts: { demo: boolean; familyId?: string }): Promise<string | null> {
  if (opts.demo) return LOCAL_URI.test(path) ? path : null;
  if (!supabase || !isDocumentPath(path, opts.familyId)) return null;
  const { data } = await supabase.storage.from('documents').createSignedUrl(path, 300);
  return data?.signedUrl ?? null;
}

/**
 * Remove a document's file. Done before its row is deleted: the storage rule lets someone remove a file only while
 * they could remove its row. A file that is already gone counts as removed. Throws on a refusal or a failed request.
 */
export async function removeDocumentFile(path: string, familyId: string): Promise<void> {
  if (!supabase) throw new Error('offline');
  if (!isDocumentPath(path, familyId)) return;
  const { error } = await supabase.storage.from('documents').remove([path]);
  if (error) throw error;
}

/**
 * Removes an uploaded file whose document was never saved, after checking with the server that no document points at
 * it: a save can land and lose its answer, and then the file is in use. If that can't be told (offline), it stays.
 */
export async function removeUnsavedUpload(id: string, path: string, familyId: string): Promise<void> {
  if (!supabase || !isDocumentPath(path, familyId)) return;
  const { data, error } = await supabase.from('family_documents').select('id').eq('id', id).maybeSingle();
  if (error || data) return;
  await supabase.storage.from('documents').remove([path]);
}
