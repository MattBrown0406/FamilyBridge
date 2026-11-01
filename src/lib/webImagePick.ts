import * as DocumentPicker from 'expo-document-picker';

/**
 * Web only. expo-image-picker's web picker never settles when a non-image is chosen through "All files" (its reader
 * throws inside a change listener), so on the web images are chosen with the file picker, limited to `types`, and a
 * file of another type fails with Error('unsupported') instead of doing nothing. Native pickers are unchanged.
 */
export type WebImage = { uri: string; name: string; mimeType: string; size?: number };

export const WEB_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];

/** The chosen images ([] when cancelled), each with its real type. */
export async function pickWebImages(types: string[], multiple: boolean): Promise<WebImage[]> {
  const r = await DocumentPicker.getDocumentAsync({ type: types, multiple, copyToCacheDirectory: true });
  if (r.canceled) return [];
  const assets = multiple ? r.assets : r.assets.slice(0, 1);
  if (assets.some((a) => !a.mimeType || !types.includes(a.mimeType))) throw new Error('unsupported');
  return assets.map((a) => ({ uri: a.uri, name: a.name, mimeType: a.mimeType as string, size: a.size }));
}

/** A web file URI (blob:) as base64, without the data: prefix. */
export async function webBase64(uri: string): Promise<string> {
  const blob = await (await fetch(uri)).blob();
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1] ?? '');
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}
