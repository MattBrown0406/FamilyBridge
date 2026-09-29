import { createAudioPlayer, setAudioModeAsync, type AudioPlayer } from 'expo-audio';
import * as FileSystem from 'expo-file-system/legacy';
import * as Speech from 'expo-speech';
import { Platform } from 'react-native';
import type { Age, Gender } from '@/lib/rehearse';

let player: AudioPlayer | null = null;
let file: string | null = null;
// Bumped by every stop, so playback that was still loading when it was stopped never starts.
let current = 0;
let swept = false;

const PREFIX = 'practice-';

/** Clips left behind by earlier versions (or a crash) — cleared once per launch. */
async function sweep() {
  if (swept || !FileSystem.cacheDirectory) return;
  swept = true;
  const names = await FileSystem.readDirectoryAsync(FileSystem.cacheDirectory).catch(() => [] as string[]);
  await Promise.all(names.filter((x) => x.startsWith(PREFIX)).map((x) => FileSystem.deleteAsync(`${FileSystem.cacheDirectory}${x}`, { idempotent: true }).catch(() => {})));
}

/** Plays a base64 mp3 (ElevenLabs), replacing anything already playing. Plays even with the ringer on silent. */
export async function playMp3(base64: string): Promise<void> {
  stopVoice();
  const mine = current;
  await setAudioModeAsync({ playsInSilentMode: true }).catch(() => {});
  let uri = `data:audio/mpeg;base64,${base64}`;
  if (Platform.OS !== 'web' && FileSystem.cacheDirectory) {
    await sweep();
    uri = `${FileSystem.cacheDirectory}${PREFIX}${Date.now()}.mp3`;
    await FileSystem.writeAsStringAsync(uri, base64, { encoding: FileSystem.EncodingType.Base64 });
    if (mine !== current) {
      FileSystem.deleteAsync(uri, { idempotent: true }).catch(() => {});
      return;
    }
    file = uri;
  }
  if (mine !== current) return;
  player = createAudioPlayer({ uri });
  player.play();
}

// Backup: the phone's own voice, matched to gender where the device has one, nudged for age.
const MALE = /aaron|alex|fred|evan|nathan|tom|daniel|arthur|reed|rocko|eddy|jorge|juan|diego|carlos|google.*male/i;
const FEMALE = /samantha|nicky|ava|allison|susan|zoe|noelle|karen|moira|tessa|paulina|m[oó]nica|marisol|ang[eé]lica|flo|shelley|sandy|google.*female/i;
export async function speakWithDevice(text: string, language: 'en' | 'es', gender: Gender, age: Age): Promise<void> {
  stopVoice();
  const mine = current;
  // After dictation the audio session is set up for recording; switch back so the voice plays at full volume.
  await setAudioModeAsync({ playsInSilentMode: true }).catch(() => {});
  const lang = language === 'es' ? 'es' : 'en';
  const voices = await Speech.getAvailableVoicesAsync().catch(() => []);
  if (mine !== current) return;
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
  current++;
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
  if (file) {
    FileSystem.deleteAsync(file, { idempotent: true }).catch(() => {});
    file = null;
  }
}
