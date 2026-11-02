import * as DocumentPicker from 'expo-document-picker';
import * as FileSystem from 'expo-file-system/legacy';
import * as ImagePicker from 'expo-image-picker';
import { Platform } from 'react-native';
import i18n from '@/i18n';
import { aiFailureText, functionFailure, type FunctionFailure } from '@/lib/errors';
import { supabase } from '@/lib/supabase';
import type { LetterFeedback, TestKind } from '@/types';

/** A photo or PDF, base64-encoded for the doc-ai function. */
export interface DocFile {
  name: string;
  media_type: string;
  data: string;
}

const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
/** The most files doc-ai reads at once. */
export const MAX_DOC_FILES = 5;
/** PDFs (and other files) up to 5 MB. */
export const MAX_FILE_BYTES = 5_000_000;
/**
 * A photo up to 3.7 MB: doc-ai refuses a photo whose base64 is over 5,000,000 characters (the AI's per-image limit),
 * and base64 is 4 characters per 3 bytes, so 3.7 MB stays under it.
 */
export const MAX_IMAGE_BYTES = 3_700_000;
const MAX_IMAGE_BASE64 = Math.ceil(MAX_IMAGE_BYTES / 3) * 4;
/** Whether a photo's base64 is over what doc-ai takes. */
export const imageTooBig = (base64: string) => base64.length > MAX_IMAGE_BASE64;
/**
 * Thrown by the pickers instead of keeping only some of the chosen files: 'too-many' (more than MAX_DOC_FILES; the
 * web picker ignores selectionLimit), 'unsupported' (a file that isn't a photo or a PDF), 'too-big' (a PDF over 5 MB),
 * 'photo-too-big' (a photo over MAX_IMAGE_BYTES), 'camera-denied' (camera access refused, so it doesn't look like a cancel).
 */
export type DocPickError = 'too-many' | 'unsupported' | 'too-big' | 'photo-too-big' | 'camera-denied';
const pickError = (code: DocPickError) => new Error(code);

async function readBase64(uri: string): Promise<string> {
  if (Platform.OS !== 'web') return FileSystem.readAsStringAsync(uri, { encoding: FileSystem.EncodingType.Base64 });
  const blob = await (await fetch(uri)).blob();
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1] ?? '');
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

/** Take a photo of a paper document, or choose photos from the library. */
export async function pickPhotos(camera: boolean): Promise<DocFile[]> {
  // On the web, expo-image-picker's file reader throws inside a change listener when the chosen file isn't an image
  // ("All files" in the dialog), and the pick never settles: photos go through the file picker instead, limited to
  // the image types, so an unsupported file fails as 'unsupported'.
  if (Platform.OS === 'web') return pickDocuments(IMAGE_TYPES, (t) => IMAGE_TYPES.includes(t));
  const opts: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], quality: 0.7, base64: true, allowsMultipleSelection: !camera, selectionLimit: 5 };
  if (camera) {
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) throw pickError('camera-denied');
  }
  const r = camera ? await ImagePicker.launchCameraAsync(opts) : await ImagePicker.launchImageLibraryAsync(opts);
  if (r.canceled) return [];
  if (r.assets.length > MAX_DOC_FILES) throw pickError('too-many');
  // On a phone the picker re-encodes the photo as JPEG (or keeps a PNG).
  if (r.assets.some((a) => !a.base64)) throw pickError('unsupported');
  // What is sent is the re-encoded photo, so its base64 is what is checked.
  if (r.assets.some((a) => imageTooBig(a.base64 as string))) throw pickError('photo-too-big');
  return r.assets.map((a, i) => ({
    name: a.fileName ?? `photo-${i + 1}.jpg`,
    media_type: a.mimeType === 'image/png' ? 'image/png' : 'image/jpeg',
    data: a.base64 as string,
  }));
}

/** Choose a PDF (or image) file, e.g. a discharge summary or a lab report from a patient portal. */
export function pickFiles(): Promise<DocFile[]> {
  return pickDocuments(['application/pdf', 'image/*'], (t) => t === 'application/pdf' || IMAGE_TYPES.includes(t));
}

/** The file picker, reading every chosen file or none: a file left out would be missing from what the AI reads, without a word. */
async function pickDocuments(type: string[], supported: (mediaType: string) => boolean): Promise<DocFile[]> {
  const r = await DocumentPicker.getDocumentAsync({ type, multiple: true, copyToCacheDirectory: true });
  if (r.canceled) return [];
  if (r.assets.length > MAX_DOC_FILES) throw pickError('too-many');
  const typeOf = (a: { mimeType?: string; name: string }) => a.mimeType ?? (a.name.toLowerCase().endsWith('.pdf') ? 'application/pdf' : '');
  if (r.assets.some((a) => !supported(typeOf(a)))) throw pickError('unsupported');
  const isImage = (a: { mimeType?: string; name: string }) => IMAGE_TYPES.includes(typeOf(a));
  if (r.assets.some((a) => isImage(a) && (a.size ?? 0) > MAX_IMAGE_BYTES)) throw pickError('photo-too-big');
  if (r.assets.some((a) => (a.size ?? 0) > MAX_FILE_BYTES)) throw pickError('too-big');
  const out: DocFile[] = [];
  for (const a of r.assets) {
    const data = await readBase64(a.uri);
    // The size isn't always known before reading (some web files): a photo is checked again by what will be sent.
    if (isImage(a) && imageTooBig(data)) throw pickError('photo-too-big');
    out.push({ name: a.name, media_type: typeOf(a), data });
  }
  return out;
}

export interface LabReading {
  readable: boolean;
  day: string | null;
  kind: TestKind | 'unknown';
  result: 'negative' | 'positive' | 'dilute' | 'pending' | 'unknown';
  substances: string[];
  prescribedNote: string | null;
  lab: string | null;
  summary: string;
}

export interface AftercareReading {
  readable: boolean;
  summary: string;
  appointments: { kind: 'therapy' | 'psychiatry' | 'medical' | 'family-therapy' | 'IOP' | 'drug-test' | 'sponsor'; title: string; provider: string; date: string | null; time: string | null; repeats: string | null }[];
  medications: { name: string; dose: string; purpose: string; times: string[] }[];
  meetingsPerWeek: number | null;
  meetingTypes: string[];
  goals: { title: string; why: string; steps: string[] }[];
  warningSigns: string[];
  contacts: { name: string; role: string; phone: string | null }[];
  cautions: string[];
}

type Results = { lab: LabReading; aftercare: AftercareReading; letter: LetterFeedback };

export async function readDocument<M extends keyof Results>(mode: M, input: { files?: DocFile[]; text?: string; recipient?: string }, demo: boolean): Promise<Results[M]> {
  if (demo || !supabase) {
    await new Promise((r) => setTimeout(r, 1400));
    return demoResult(mode, input.text ?? '') as Results[M];
  }
  const { data, error } = await supabase.functions.invoke('doc-ai', {
    body: { mode, files: input.files?.map(({ media_type, data: d }) => ({ media_type, data: d })), text: input.text, recipient: input.recipient, language: i18n.language === 'es' ? 'es' : 'en', timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone },
  });
  if (error) throw new Error(docFailureText(await functionFailure(error), input.files ?? []));
  return (data as { result: Results[M] }).result;
}

/** doc-ai's own failures (it answers in English sentences, without codes), then the ones every AI function shares. */
export function docFailureText(f: FunctionFailure, files: { media_type: string }[] = []): string {
  const e = f.error ?? '';
  // Too large: the words follow what was sent (photos only: a smaller photo; otherwise fewer pages), not the
  // server's sentence.
  if ((f.status === 422 && f.code === 'too_large') || f.status === 413) {
    return i18n.t(files.length && files.every((x) => IMAGE_TYPES.includes(x.media_type)) ? 'common:errors.photoTooLarge' : 'common:errors.docTooLong');
  }
  if (f.status === 400 && /write a little more/i.test(e)) return i18n.t('common:errors.letterTooShort');
  if (f.status === 400 && /add a photo/i.test(e)) return i18n.t('common:errors.docEmpty');
  if (f.status === 400 && /couldn.t be read/i.test(e)) return i18n.t('common:errors.docUnreadable');
  if (f.status === 422 && /too long/i.test(e)) return i18n.t('common:errors.docTooLong');
  if (f.status === 422) return i18n.t('common:errors.aiRefused');
  return aiFailureText(f);
}

/* ---------- Offline demo samples (clearly labelled as samples in the UI) ---------- */
const plus = (n: number) => {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return d.toISOString().slice(0, 10);
};

function demoResult(mode: keyof Results, text: string): Results[keyof Results] {
  if (mode === 'lab')
    return { readable: true, day: plus(-1), kind: 'urine', result: 'negative', substances: [], prescribedNote: 'Naltrexone does not show on this panel.', lab: 'Pathways IOP (sample)', summary: 'Sample reading: all substances on the 12-panel came back negative. The specimen was valid.' } satisfies LabReading;
  if (mode === 'aftercare')
    return {
      readable: true,
      summary: 'Sample plan: step down to outpatient therapy weekly, a psychiatry follow-up, 4 meetings a week, and continued naltrexone. The family is invited to a monthly family group.',
      appointments: [
        { kind: 'psychiatry', title: 'Psychiatry follow-up', provider: 'Dr. Alvarez', date: plus(9), time: '10:30', repeats: null },
        { kind: 'therapy', title: 'Outpatient therapy', provider: 'Kim Lee, LPC', date: plus(4), time: '16:00', repeats: 'weekly on Tuesdays' },
        { kind: 'family-therapy', title: 'Family group', provider: 'Pathways', date: null, time: null, repeats: 'first Saturday monthly' },
      ],
      medications: [{ name: 'Naltrexone', dose: '50 mg', purpose: 'Reduces cravings', times: ['08:00'] }],
      meetingsPerWeek: 4,
      meetingTypes: ['AA', 'SMART'],
      goals: [{ title: 'Find a sponsor within 30 days', why: 'Ongoing accountability after IOP.', steps: ['Ask at the Tuesday home group', 'Exchange numbers', 'Call once a week'] }],
      warningSigns: ['Skipping therapy', 'Staying out late with old friends', 'Poor sleep'],
      contacts: [{ name: 'Lisa Park', role: 'Case manager (sample)', phone: '555-0144' }],
      cautions: ['Tolerance is lower after treatment — keep naloxone at home.'],
    } satisfies AftercareReading;
  const blame = /\b(always|never|addict|junkie|drunk|ruined)\b/i.exec(text);
  return {
    overall: blame ? 'Your love comes through clearly. A few words may sound like blame and could make them defensive right when you want them listening.' : 'Your love comes through clearly and the letter stays kind. Add a clear ask and it will be ready to read aloud.',
    tone: blame ? 'mixed' : 'loving',
    strengths: ['Opens with love', 'Uses a specific memory'],
    concerns: blame ? [{ quote: blame[0], issue: 'Blame or a label', suggestion: 'Describe one moment and how it felt: "When …, I felt …"' }] : [],
    missing: /today|help|treatment|program/i.test(text) ? [] : ['ask'],
    readMinutes: Math.max(0.5, Math.round((text.split(/\s+/).length / 130) * 2) / 2),
  } satisfies LetterFeedback;
}
