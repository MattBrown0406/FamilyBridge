import { Alert, Linking, Platform } from 'react-native';
import i18n from '@/i18n';

/** "18006624357" -> "1-800-662-4357"; short numbers (911, 988) and others stay as they are. */
const shown = (digits: string) => (/^1\d{10}$/.test(digits) ? `1-${digits.slice(1, 4)}-${digits.slice(4, 7)}-${digits.slice(7)}` : digits);

const KEYPAD: Record<string, string> = Object.fromEntries(
  ['abc', 'def', 'ghi', 'jkl', 'mno', 'pqrs', 'tuv', 'wxyz'].flatMap((letters, i) => [...letters].map((l) => [l, String(i + 2)])),
);

/** 911, 988 and the like are never the start of a longer number, so a word after one is just a word ("988 Lifeline"). */
const SHORT_CODE = /^(?:[2-9]11|988)$/;
/** A whole number's length: 1 + area code + 7, or area code + 7. */
const fullLength = (digits: string) => (digits[0] === '1' ? 11 : 10);
/** Dialed from the US, 011 starts an international number: longer than a US one, and no letters. */
const INTERNATIONAL = /^\s*(?:\+|011)/;

/**
 * Whether the word at parts[from] spells out the rest of the number. Joined on ("800-FLOWERS", "1-800-CONTACTS", extra
 * letters are cut): yes, unless the digits already make a local number. After a space it could be any word, so only if
 * the digits and words from here land exactly on a whole number ("1 800 662 HELP", not "503 Main Street").
 */
function spellsNumber(parts: string[], from: number, digits: string, joined: boolean): boolean {
  if (SHORT_CODE.test(digits)) return false;
  if (joined) return digits.length < (digits[0] === '1' ? 8 : 7);
  let n = digits.length;
  for (const part of parts.slice(from)) {
    if (/^[\da-z]/i.test(part)) n += part.length;
    if (n === fullLength(digits)) return true;
    if (n > fullLength(digits)) return false;
  }
  return false;
}

/**
 * The digits to dial from a number as people write it: "1-800-NEW-LIFE" is 18006395433, "503-555-1212 ext 33" is
 * 5035551212, "988 Lifeline" is 988. Letters count only in a number that has started with digits (see spellsNumber),
 * and the number ends once it's whole ("503-555-1212 or 503-555-1313" is the first number).
 */
export function dialDigits(raw: string): string {
  const head = raw.replace(/^tel:/i, '').replace(/\b24\s*\/\s*7\b/, ' ').replace(/\(0\)/, ' ').split(/[,;#/]|\bext\b|\bextensi[oó]n\b|(?<![a-z])x\.?\s*\d/i)[0];
  const plus = head.trimStart().startsWith('+');
  const open = INTERNATIONAL.test(head);
  const parts = head.match(/\d+|[a-z]+|\s+|[^\da-z\s]+/gi) ?? [];
  let out = '';
  let word = false;
  let before = '';
  for (const [i, part] of parts.entries()) {
    const whole = !open && !!out && out.length >= fullLength(out);
    if (/^\d/.test(part)) {
      if (whole && /^\s/.test(before)) break;
      out += part;
    } else if (/^[a-z]/i.test(part) && out) {
      if (whole || (!word && !spellsNumber(parts, i, out, !/^\s/.test(before)))) break;
      word = true;
      out += [...part.toLowerCase()].map((l) => KEYPAD[l] ?? '').join('');
    }
    before = part;
  }
  if (word) out = out.slice(0, fullLength(out));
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
  // Too short for a phone number and not 911 or the like ("503 Main Street" in the phone field): shown, not dialed.
  if (digits.length < 7 && !SHORT_CODE.test(digits)) {
    showNumber();
    return;
  }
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
