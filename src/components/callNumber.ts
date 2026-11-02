import { Alert, Linking, Platform } from 'react-native';
import i18n from '@/i18n';

/** "18006624357" -> "1-800-662-4357"; short numbers (911, 988) and others stay as they are. */
const shown = (digits: string) => (/^1\d{10}$/.test(digits) ? `1-${digits.slice(1, 4)}-${digits.slice(4, 7)}-${digits.slice(7)}` : digits);

const KEYPAD: Record<string, string> = Object.fromEntries(
  ['abc', 'def', 'ghi', 'jkl', 'mno', 'pqrs', 'tuv', 'wxyz'].flatMap((letters, i) => [...letters].map((l) => [l, String(i + 2)])),
);

/**
 * The digits to dial from a number as people write it: "1-800-NEW-LIFE" is 18006395433, "503-555-1212 ext 33" is
 * 5035551212. Letters count only in a number that has started with digits, and stop counting once it's complete or a
 * plain word follows ("503-555-1212 or 503-555-1313" is the first number).
 */
export function dialDigits(raw: string): string {
  const head = raw.replace(/^tel:/i, '').split(/[,;#]|\bext\b|\bextensi[oó]n\b|\bx\.?\s*\d/i)[0];
  const plus = head.trimStart().startsWith('+');
  let out = '';
  let word = false;
  let before = '';
  for (const part of head.match(/\d+|[a-z]+|\s+|[^\da-z\s]+/gi) ?? []) {
    if (/^\d/.test(part)) out += part;
    else if (/^[a-z]/i.test(part) && out) {
      const full = !plus && out.length >= (out[0] === '1' ? 11 : 10);
      if (full || (/^\s/.test(before) && (part.length < 3 || (!word && out.length >= 7)))) break;
      word = true;
      out += [...part.toLowerCase()].map((l) => KEYPAD[l] ?? '').join('');
    }
    before = part;
  }
  if (word) out = out.slice(0, out[0] === '1' ? 11 : 10);
  return plus && out ? `+${out}` : out;
}

/** On web, a tel: link "succeeds" even on a desktop with no phone app, so only touch devices are trusted to dial. */
const webCanDial = () => {
  try {
    return typeof globalThis.matchMedia === 'function' && globalThis.matchMedia('(pointer: coarse)').matches;
  } catch {
    return false;
  }
};

/**
 * Start a phone call. Devices that can't place calls (a tablet, a desktop browser, a simulator) reject tel: links,
 * so the person is shown the number to dial on another phone instead of nothing happening.
 */
export function callNumber(number: string): void {
  const digits = dialDigits(number);
  if (!digits) return;
  const showNumber = () => {
    const msg = i18n.t('common:errors.callFailed', { number: shown(digits) });
    if (Platform.OS === 'web') globalThis.alert?.(msg);
    else Alert.alert(msg);
  };
  // react-native-web's openURL always resolves, so a desktop browser would never reach the fallback. A desktop can
  // still place calls through a linked phone or calling app (a Mac with iPhone calling, FaceTime, Teams), so the
  // number is shown with the choice to open the call: nothing is lost on a computer that can't dial.
  if (Platform.OS === 'web' && !webCanDial()) {
    if (typeof globalThis.confirm !== 'function') {
      showNumber();
      return;
    }
    if (globalThis.confirm(i18n.t('common:callConfirm', { number: shown(digits) }))) Linking.openURL(`tel:${digits}`).catch(showNumber);
    return;
  }
  Linking.openURL(`tel:${digits}`).catch(showNumber);
}
