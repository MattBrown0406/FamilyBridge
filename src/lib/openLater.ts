import { Linking, Platform } from 'react-native';

/**
 * Opens an address that is still being made (a private file's short-lived link). On the web a window opened after
 * that wait is outside the tap, and a browser (Safari above all) blocks it without a word, so a blank one is opened
 * in the tap itself and sent to the address once it arrives. Call it in the tap, before anything is awaited.
 * Resolves to whether something was opened.
 */
export async function openWhenReady(address: Promise<string | null>): Promise<boolean> {
  let win: Window | null = null;
  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    try {
      win = window.open('', '_blank');
      if (win) win.opener = null;
    } catch {
      win = null;
    }
  }
  const url = await address.catch(() => null);
  if (!url) {
    win?.close();
    return false;
  }
  if (win) {
    win.location.href = url;
    return true;
  }
  return Linking.openURL(url).then(() => true, () => false);
}

/**
 * Shares some text: the share sheet where there is one, otherwise (a desktop browser) a copy to the clipboard.
 * Resolves to 'shared', 'copied' or 'failed', so the screen can say "Copied" or that it couldn't.
 */
export async function shareText(message: string, nativeShare: (m: string) => Promise<unknown>): Promise<'shared' | 'copied' | 'failed'> {
  if (Platform.OS !== 'web') return nativeShare(message).then(() => 'shared' as const, () => 'failed' as const);
  const nav = globalThis.navigator as Navigator | undefined;
  if (nav?.share) {
    try {
      await nav.share({ text: message });
      return 'shared';
    } catch (e) {
      // Closing the share sheet is not a failure.
      if ((e as { name?: string })?.name === 'AbortError') return 'shared';
    }
  }
  if (nav?.clipboard) return nav.clipboard.writeText(message).then(() => 'copied' as const, () => 'failed' as const);
  return 'failed';
}
