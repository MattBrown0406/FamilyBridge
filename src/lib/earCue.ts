import * as Haptics from 'expo-haptics';
import * as Speech from 'expo-speech';
import { Platform } from 'react-native';
import { isPrivateListening } from '../../modules/audio-route';
import type { LiveCue } from '@/lib/liveCoach';

/**
 * Live Coaching cues in the ear (Matt, November 20): the iPhone's own voice reads a 3–6-word cue, but only into
 * headphones or earbuds. Without them the phone taps instead and the cue stays on screen, so a cue never plays out loud
 * in the room. Nothing is sent anywhere to be spoken: the voice is the phone's.
 */

/** Whether this device can speak cues at all (an iPhone or iPad app; not the web, where earbuds can't be detected). */
export const canSpeakCues = Platform.OS === 'ios';

const MAX_WORDS = 8;

/** What to whisper: the coach's earbud version, else the cue's first sentence, cut to a few words. */
export function earWords(cue: Pick<LiveCue, 'cue' | 'ear'>): string {
  const pick = cue.ear?.trim() || (cue.cue.split(/\n/)[0].match(/^.*?[.!?](?=\s|$)/)?.[0] ?? cue.cue.split(/\n/)[0]);
  const words = pick.replace(/[“”"*_`]/g, '').trim().split(/\s+/).filter(Boolean);
  return words.slice(0, MAX_WORDS).join(' ').replace(/[,;:\-–—]+$/, '');
}

let voiceFor: Record<string, string | undefined> = {};

/** The best installed voice for the language: an Enhanced or Premium one when the person has downloaded it. */
async function bestVoice(lang: 'en' | 'es'): Promise<string | undefined> {
  if (lang in voiceFor) return voiceFor[lang];
  const voices = await Speech.getAvailableVoicesAsync().catch(() => []);
  const region = lang === 'es' ? /^es[-_](us|mx)/i : /^en[-_]us/i;
  const pool = voices.filter((v) => v.language?.toLowerCase().startsWith(lang));
  const rank = (v: Speech.Voice) => (v.quality === Speech.VoiceQuality.Enhanced ? 2 : 0) + (region.test(v.language ?? '') ? 1 : 0);
  const best = [...pool].sort((a, b) => rank(b) - rank(a))[0];
  voiceFor = { ...voiceFor, [lang]: best?.identifier };
  return best?.identifier;
}

export type Delivered = { how: 'spoke' | 'tapped' | 'shown'; spoken?: string };

/**
 * Delivers a new cue. `speak` is the person's "Speak cues in my earbuds" setting. Returns how it went out, so the screen
 * can say "Connect earbuds to hear cues" when it had to tap instead.
 */
export async function deliverCue(cue: LiveCue, opts: { speak: boolean; language: 'en' | 'es'; whole?: boolean }): Promise<Delivered> {
  const urgent = cue.state === 'crisis' || cue.state === 'escalating';
  const tap = () =>
    (cue.state === 'crisis'
      ? Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error)
      : urgent
        ? Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning)
        : Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)
    ).catch(() => {});
  if (!canSpeakCues || !opts.speak) {
    // The setting is off: as before, the cue only shows. A crisis still taps, so it isn't missed on a phone lying flat.
    if (canSpeakCues && cue.state === 'crisis') void tap();
    return { how: 'shown' };
  }
  if (!isPrivateListening()) {
    void tap();
    return { how: 'tapped' };
  }
  const text = opts.whole ? cue.cue.replace(/[“”"*_`]/g, '').trim() : earWords(cue);
  if (!text) return { how: 'shown' };
  const voice = await bestVoice(opts.language);
  // Checked again after the voice lookup: earbuds taken out meanwhile mean a tap, never the speaker.
  if (!isPrivateListening()) {
    void tap();
    return { how: 'tapped' };
  }
  Speech.stop();
  Speech.speak(text, { language: opts.language === 'es' ? 'es-US' : 'en-US', voice, rate: 0.95 });
  if (urgent) void tap();
  return { how: 'spoke', spoken: text };
}

export function stopCue() {
  if (canSpeakCues) Speech.stop();
}

/**
 * The microphone may pick up a cue spoken into an earbud. Drops the spoken words from what was just transcribed, so the
 * coach isn't sent its own cue as if someone in the conversation said it.
 */
export function withoutSpoken(text: string, spoken: string | null): string {
  if (!spoken) return text;
  const words = spoken.toLowerCase().replace(/[^\p{L}\p{N}\s']/gu, '').split(/\s+/).filter(Boolean);
  if (words.length < 2) return text;
  const pattern = new RegExp(words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[^\\p{L}\\p{N}]+'), 'giu');
  return text.replace(pattern, ' ').replace(/\s{2,}/g, ' ').trim();
}
