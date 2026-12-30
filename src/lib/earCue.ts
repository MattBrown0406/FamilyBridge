import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Haptics from 'expo-haptics';
import * as Speech from 'expo-speech';
import { Platform } from 'react-native';
import { canPlayClips, endPlayback, currentOutputs, playClip, preparePlayback, stopClip, type Output } from '../../modules/audio-route';
import type { LiveCue } from '@/lib/liveCoach';

/**
 * Live Coaching cues in the ear (Matt, November 20): a 3–6-word cue, but only into wired headphones or Bluetooth earbuds
 * the person confirmed are earbuds. iOS reports a car's hands-free or a Bluetooth speaker exactly like AirPods, so
 * Bluetooth is never trusted until the person says "these are my earbuds" for that device. Otherwise the phone taps and
 * the cue stays on screen: a cue never plays out loud in the room or the car.
 * The voice (Matt, December 5): the coach's own voice when the server sent it with the cue (ElevenLabs, from the coach's
 * words only), played without touching the microphone's audio session; verified-only live mode never synthesizes a replacement voice.
 */

/** Whether this device can speak cues at all (an iPhone or iPad app; not the web, where outputs can't be checked). */
export const canSpeakCues = Platform.OS === 'ios';

const MAX_WORDS = 8;
const EARBUDS_KEY = 'familybridge:earbuds';

/** What to whisper: the coach's earbud version, else the cue's first sentence, cut to a few words. */
export function earWords(cue: Pick<LiveCue, 'cue' | 'ear'>): string {
  const pick = cue.ear?.trim() || (cue.cue.split(/\n/)[0].match(/^.*?[.!?](?=\s|$)/)?.[0] ?? cue.cue.split(/\n/)[0]);
  const words = pick.replace(/[“”"*_`]/g, '').trim().split(/\s+/).filter(Boolean);
  return words.slice(0, MAX_WORDS).join(' ').replace(/[,;:\-–—]+$/, '');
}

/** The person's answers about Bluetooth outputs on this device: uid → true (my earbuds) or false (not private). */
export type EarbudAnswers = Record<string, boolean>;

export async function readEarbudAnswers(): Promise<EarbudAnswers> {
  try {
    const raw = await AsyncStorage.getItem(EARBUDS_KEY);
    const v = raw ? (JSON.parse(raw) as unknown) : null;
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as EarbudAnswers) : {};
  } catch {
    return {};
  }
}

export async function saveEarbudAnswer(answers: EarbudAnswers, uid: string, mine: boolean): Promise<EarbudAnswers> {
  const next = { ...answers, [uid]: mine };
  await AsyncStorage.setItem(EARBUDS_KEY, JSON.stringify(next)).catch(() => {});
  return next;
}

export type Route = { state: 'private' } | { state: 'ask'; output: Output } | { state: 'not_private' };

/** Whether sound would reach only the listener now: every output is wired headphones or confirmed earbuds. */
export function routeNow(answers: EarbudAnswers, outputs: Output[] = currentOutputs()): Route {
  if (Platform.OS === 'android' || !outputs.length) return { state: 'not_private' };
  for (const o of outputs) {
    if (o.kind === 'wired') continue;
    if (o.kind === 'bluetooth' && answers[o.uid] === true) continue;
    if (o.kind === 'bluetooth' && answers[o.uid] === undefined && o.uid) return { state: 'ask', output: o };
    return { state: 'not_private' };
  }
  return { state: 'private' };
}

let voiceFor: Record<string, string | undefined> = {};

/**
 * A natural Apple voice for the language: an Enhanced or Premium one when downloaded. Novelty voices (Zarvox, Bells,
 * Bad News…) and the Eloquence ones are never picked; with no good match the system's default voice is used.
 */
export async function bestVoice(lang: 'en' | 'es'): Promise<string | undefined> {
  if (lang in voiceFor) return voiceFor[lang];
  const voices = await Speech.getAvailableVoicesAsync().catch(() => [] as Speech.Voice[]);
  const region = lang === 'es' ? /^es[-_](us|mx)/i : /^en[-_]us/i;
  const natural = voices.filter((v) => v.language?.toLowerCase().startsWith(lang) && /^com\.apple\.voice\./i.test(v.identifier ?? '') && !/speech\.synthesis|eloquence/i.test(v.identifier ?? ''));
  const good = natural.filter((v) => v.quality === Speech.VoiceQuality.Enhanced || /\.(premium|enhanced)\./i.test(v.identifier ?? ''));
  const best = [...good].sort((a, b) => Number(region.test(b.language ?? '')) - Number(region.test(a.language ?? '')))[0];
  voiceFor = { ...voiceFor, [lang]: best?.identifier };
  return best?.identifier;
}

export type Delivered = { how: 'unavailable' | 'spoke' | 'tapped' | 'shown' | 'ask'; spoken?: string; output?: Output };

const tapFor = (state: LiveCue['state']) =>
  (state === 'crisis'
    ? Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error)
    : state === 'escalating'
      ? Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning)
      : Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)
  ).catch(() => {});

/**
 * Delivers a new cue. `speak` is the person's "Speak cues in my earbuds" setting; `stillWanted` is checked again right
 * before speaking (the voice lookup can take a moment, and the person may have pressed Stop or left meanwhile).
 */
export async function deliverCue(
  cue: LiveCue,
  opts: { speak: boolean; coachOnly?: boolean; language: 'en' | 'es'; whole?: boolean; answers: EarbudAnswers; stillWanted: () => boolean },
): Promise<Delivered> {
  const urgent = cue.state === 'crisis' || cue.state === 'escalating';
  if (Platform.OS === 'android') {
    if (urgent && opts.stillWanted()) void tapFor(cue.state);
    return { how: 'shown' };
  }
  if (!canSpeakCues || !opts.speak) {
    // The setting is off: as before, the cue only shows. A crisis still taps, so it isn't missed on a phone lying flat.
    if (canSpeakCues && cue.state === 'crisis') void tapFor(cue.state);
    return { how: 'shown' };
  }
  const route = routeNow(opts.answers);
  if (route.state !== 'private') {
    void tapFor(cue.state);
    return route.state === 'ask' ? { how: 'ask', output: route.output } : { how: 'tapped' };
  }
  // The coach's clip says exactly what the server says it does (used to keep the mic from hearing it as conversation).
  const clip = (!opts.coachOnly || cue.voiceSource === 'coach-v1') && cue.audio && cue.spoken && canPlayClips() ? cue.audio : null;
  const text = clip ? cue.spoken! : opts.whole ? cue.cue.replace(/[“”"*_`]/g, '').trim() : earWords(cue);
  if (!text) return { how: 'shown' };
  if (clip) {
    if (!opts.stillWanted()) return { how: 'shown' };
    stopCue();
    if (playClip(clip)) {
      if (urgent) void tapFor(cue.state);
      return { how: 'spoke', spoken: text };
    }
  }
  if (opts.coachOnly) {
    if (!opts.stillWanted()) return { how: 'shown' };
    void tapFor(cue.state);
    return { how: opts.whole ? 'shown' : 'unavailable' };
  }
  const voice = await bestVoice(opts.language);
  // Checked again after the voice lookup: Stop pressed, or earbuds taken out meanwhile, mean no speech.
  if (!opts.stillWanted()) return { how: 'shown' };
  if (routeNow(opts.answers).state !== 'private') {
    void tapFor(cue.state);
    return { how: 'tapped' };
  }
  Speech.stop();
  Speech.speak(text, { language: opts.language === 'es' ? 'es-US' : 'en-US', voice, rate: 0.95 });
  if (urgent) void tapFor(cue.state);
  return { how: 'spoke', spoken: text };
}

export function stopCue() {
  if (!canSpeakCues) return;
  Speech.stop();
  stopClip();
}

/**
 * "Test my earbuds" (before listening; the caller has checked the sound reaches only the person's own earbuds): the coach's
 * clip when there is one, else the iPhone's voice saying the same line. `stillWanted` is asked again after the voice
 * lookup (the screen left, listening started, the earbuds came out, or another test began): then nothing plays.
 */
export async function playTest(line: string, language: 'en' | 'es', clip?: string | null, stillWanted: () => boolean = () => true, coachOnly = false): Promise<'unavailable' | 'coach' | 'iphone' | 'skipped'> {
  if (Platform.OS === 'android') return 'unavailable';
  stopCue();
  if (!stillWanted()) return 'skipped';
  if (clip && canPlayClips() && playClip(clip, true)) return 'coach';
  if (coachOnly) return 'unavailable';
  preparePlayback();
  const voice = await bestVoice(language);
  if (!stillWanted()) {
    endPlayback();
    return 'skipped';
  }
  Speech.speak(line, { language: language === 'es' ? 'es-US' : 'en-US', voice, rate: 0.95, onDone: () => endPlayback() });
  return 'iphone';
}

const words = (s: string) =>
  s
    .toLowerCase()
    .replace(/[’‘`]/g, "'")
    .replace(/[^\p{L}\p{N}\s']/gu, ' ')
    .split(/\s+/)
    .filter(Boolean);

/**
 * The microphone may pick up cues spoken into earbuds. Drops each spoken cue's words from what was transcribed, so the
 * coach isn't sent its own cues as if someone in the conversation said them. Curly and straight apostrophes match.
 */
export function withoutSpoken(text: string, spoken: readonly string[]): string {
  let out = text.replace(/[’‘]/g, "'");
  for (const cue of spoken) {
    const w = words(cue);
    if (w.length < 2) continue;
    // Whole words only: "stay calm" doesn't eat the start of "stay calmer".
    const pattern = new RegExp(`(?<![\\p{L}\\p{N}'])${w.map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join("[^\\p{L}\\p{N}']+")}(?![\\p{L}\\p{N}'])`, 'giu');
    out = out.replace(pattern, ' ');
  }
  return out === text.replace(/[’‘]/g, "'") ? text : out.replace(/\s{2,}/g, ' ').trim();
}
