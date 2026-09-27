import { createAudioPlayer, setAudioModeAsync, type AudioPlayer } from 'expo-audio';
import * as FileSystem from 'expo-file-system/legacy';
import * as Speech from 'expo-speech';
import { Platform } from 'react-native';
import type { Age, Gender } from '@/lib/rehearse';

let player: AudioPlayer | null = null;
let n = 0;

/** Plays a base64 mp3 (ElevenLabs), replacing anything already playing. Plays even with the ringer on silent. */
export async function playMp3(base64: string): Promise<void> {
  stopVoice();
  await setAudioModeAsync({ playsInSilentMode: true }).catch(() => {});
  let uri = `data:audio/mpeg;base64,${base64}`;
  if (Platform.OS !== 'web' && FileSystem.cacheDirectory) {
    uri = `${FileSystem.cacheDirectory}practice-${Date.now()}-${n++ % 4}.mp3`;
    await FileSystem.writeAsStringAsync(uri, base64, { encoding: FileSystem.EncodingType.Base64 });
  }
  player = createAudioPlayer({ uri });
  player.play();
}

// Backup: the phone's own voice, matched to gender where the device has one, nudged for age.
const MALE = /aaron|alex|fred|evan|nathan|tom|daniel|arthur|reed|rocko|eddy|jorge|juan|diego|carlos|google.*male/i;
const FEMALE = /samantha|nicky|ava|allison|susan|zoe|noelle|karen|moira|tessa|paulina|m[oó]nica|marisol|ang[eé]lica|flo|shelley|sandy|google.*female/i;
export async function speakWithDevice(text: string, language: 'en' | 'es', gender: Gender, age: Age): Promise<void> {
  stopVoice();
  const lang = language === 'es' ? 'es' : 'en';
  const voices = await Speech.getAvailableVoicesAsync().catch(() => []);
  const pool = voices.filter((v) => v.language?.toLowerCase().startsWith(lang));
  const match = pool.find((v) => (gender === 'male' ? MALE : FEMALE).test(v.name ?? '') && !(gender === 'male' ? FEMALE : MALE).test(v.name ?? ''));
  Speech.speak(text, {
    language: language === 'es' ? 'es-US' : 'en-US',
    voice: match?.identifier,
    pitch: age === 'teen' ? 1.1 : age === 'older' ? 0.9 : 1.0,
    rate: age === 'older' ? 0.95 : 1.0,
  });
}

export function stopVoice() {
  Speech.stop();
  if (player) {
    try {
      player.pause();
      player.remove();
    } catch {
      /* already released */
    }
    player = null;
  }
}
