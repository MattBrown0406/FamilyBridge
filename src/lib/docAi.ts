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
/**
 * Thrown by the pickers instead of keeping only some of the chosen files: 'too-many' (more than MAX_DOC_FILES; the
 * web picker ignores selectionLimit), 'unsupported' (a file that isn't a photo or a PDF), 'too-big' (over 5 MB),
 * 'camera-denied' (camera access refused, so it doesn't look like a cancel).
 */
export type DocPickError = 'too-many' | 'unsupported' | 'too-big' | 'camera-denied';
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
  // Compatible: a photo kept in Apple's HEIC format is handed over as a JPEG, which is what it is then stored and sent as.
  const opts: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], quality: 0.7, base64: true, allowsMultipleSelection: !camera, selectionLimit: 5, preferredAssetRepresentationMode: ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Compatible };
  if (camera) {
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) throw pickError('camera-denied');
  }
  const r = camera ? await ImagePicker.launchCameraAsync(opts) : await ImagePicker.launchImageLibraryAsync(opts);
  if (r.canceled) return [];
  if (r.assets.length > MAX_DOC_FILES) throw pickError('too-many');
  // On a phone the picker re-encodes the photo as JPEG (or keeps a PNG).
  if (r.assets.some((a) => !a.base64)) throw pickError('unsupported');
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
  if (r.assets.some((a) => (a.size ?? 0) > 5_000_000)) throw pickError('too-big');
  const out: DocFile[] = [];
  for (const a of r.assets) out.push({ name: a.name, media_type: typeOf(a), data: await readBase64(a.uri) });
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
    body: { mode, files: input.files?.map(({ media_type, data: d }) => ({ media_type, data: d })), text: input.text, recipient: input.recipient, language: i18n.language === 'es' ? 'es' : 'en', ...(mode === 'letter' ? { template: 3 } : {}) },
  });
  if (error) throw new Error(docFailureText(await functionFailure(error)));
  return (data as { result: Results[M] }).result;
}

/** doc-ai's own failures (it answers in English sentences, without codes), then the ones every AI function shares. */
function docFailureText(f: FunctionFailure): string {
  const e = f.error ?? '';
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

/** A sample's wording, in the app's language (tests / aftercare / letters : demoSample). Never the key itself. */
function sampleWords<T extends object>(key: string): Partial<T> {
  const v = i18n.t(key, { returnObjects: true }) as unknown;
  return v && typeof v === 'object' ? (v as Partial<T>) : {};
}
const list = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

interface LabWords { prescribedNote: string; lab: string; summary: string }
interface AftercareWords {
  summary: string; psychiatry: string; therapy: string; therapyRepeats: string; familyGroup: string; familyRepeats: string;
  medName: string; medPurpose: string; goalTitle: string; goalWhy: string; goalSteps: string[]; warningSigns: string[]; contactRole: string; caution: string;
}
interface LetterWords { overallBlame: string; overallKind: string; strengths: string[]; concernIssue: string; concernSuggestion: string }

// Words that read as blame or a label, and words that make an ask, in English and Spanish (the sample looks at the letter itself).
const BLAME = /(?<![\p{L}])(always|never|addict|junkie|drunk|ruined|siempre|nunca|adict[oa]|drogadict[oa]|borrach[oa]|arruinaste)(?![\p{L}])/iu;
const ASK = /today|help|treatment|program|hoy|ayuda|tratamiento|programa/i;

function demoResult(mode: keyof Results, text: string): Results[keyof Results] {
  if (mode === 'lab') {
    const w = sampleWords<LabWords>('tests:demoSample');
    return { readable: true, day: plus(-1), kind: 'urine', result: 'negative', substances: [], prescribedNote: w.prescribedNote ?? null, lab: w.lab ?? null, summary: w.summary ?? '' } satisfies LabReading;
  }
  if (mode === 'aftercare') {
    const w = sampleWords<AftercareWords>('aftercare:demoSample');
    return {
      readable: true,
      summary: w.summary ?? '',
      appointments: [
        { kind: 'psychiatry', title: w.psychiatry ?? '', provider: 'Dr. Alvarez', date: plus(9), time: '10:30', repeats: null },
        { kind: 'therapy', title: w.therapy ?? '', provider: 'Kim Lee, LPC', date: plus(4), time: '16:00', repeats: w.therapyRepeats ?? null },
        { kind: 'family-therapy', title: w.familyGroup ?? '', provider: 'Pathways', date: null, time: null, repeats: w.familyRepeats ?? null },
      ],
      medications: [{ name: w.medName ?? 'Naltrexone', dose: '50 mg', purpose: w.medPurpose ?? '', times: ['08:00'] }],
      meetingsPerWeek: 4,
      meetingTypes: ['AA', 'SMART'],
      goals: [{ title: w.goalTitle ?? '', why: w.goalWhy ?? '', steps: list(w.goalSteps) }],
      warningSigns: list(w.warningSigns),
      contacts: [{ name: 'Lisa Park', role: w.contactRole ?? '', phone: '555-0144' }],
      cautions: w.caution ? [w.caution] : [],
    } satisfies AftercareReading;
  }
  const w = sampleWords<LetterWords>('letters:demoSample');
  const blame = BLAME.exec(text);
  return {
    overall: (blame ? w.overallBlame : w.overallKind) ?? '',
    tone: blame ? 'mixed' : 'loving',
    strengths: list(w.strengths),
    concerns: blame ? [{ quote: blame[0], issue: w.concernIssue ?? '', suggestion: w.concernSuggestion ?? '' }] : [],
    missing: ASK.test(text) ? [] : ['requestBoundary'],
    // The same count the letter screen shows under the letter (whole minutes at 130 words a minute, never under one):
    // the sample said "~0.5 min aloud" beside "about 1 min to read aloud".
    readMinutes: Math.max(1, Math.round(text.trim().split(/\s+/).filter(Boolean).length / 130)),
  } satisfies LetterFeedback;
}
