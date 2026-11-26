import { Platform, Share } from 'react-native';

/**
 * Hands a message to the share sheet. On the web without a share sheet it is copied instead (Alert does nothing there,
 * so the screen says so itself): 'copied', or 'failed' when nothing could share or copy it. Otherwise 'shared' (the
 * sheet opened; whether they sent it isn't known).
 */
export async function shareText(message: string): Promise<'shared' | 'copied' | 'failed'> {
  if (Platform.OS === 'web') {
    const nav = globalThis.navigator as Navigator | undefined;
    if (nav?.share) {
      nav.share({ text: message }).catch(() => {});
      return 'shared';
    }
    if (nav?.clipboard) return nav.clipboard.writeText(message).then(() => 'copied' as const, () => 'failed' as const);
    return 'failed';
  }
  Share.share({ message }).catch(() => {});
  return 'shared';
}
