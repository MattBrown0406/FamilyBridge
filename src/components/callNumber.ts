import { Alert, Linking, Platform } from 'react-native';
import i18n from '@/i18n';

/** "18006624357" -> "1-800-662-4357"; short numbers (911, 988) and others stay as they are. */
const shown = (digits: string) => (/^1\d{10}$/.test(digits) ? `1-${digits.slice(1, 4)}-${digits.slice(4, 7)}-${digits.slice(7)}` : digits);

/**
 * Start a phone call. Devices that can't place calls (a tablet, a desktop browser, a simulator) reject tel: links,
 * so the person is shown the number to dial on another phone instead of nothing happening.
 */
export function callNumber(number: string): void {
  const digits = number.replace(/^tel:/, '').replace(/[^0-9+]/g, '');
  if (!digits) return;
  Linking.openURL(`tel:${digits}`).catch(() => {
    const msg = i18n.t('common:errors.callFailed', { number: shown(digits) });
    if (Platform.OS === 'web') globalThis.alert?.(msg);
    else Alert.alert(msg);
  });
}
