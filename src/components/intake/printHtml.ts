import * as Print from 'expo-print';
import { Platform } from 'react-native';

/**
 * Prints an HTML page (the print sheet saves it as a PDF). On the web expo-print prints the page on screen, not the
 * HTML, so the HTML opens in a window of its own and prints there. Must be called from the tap itself (a window opened
 * later is blocked). Resolves false when it couldn't open (a blocked window); a print sheet closed unprinted is fine.
 */
export async function printHtml(html: string): Promise<boolean> {
  if (Platform.OS === 'web') {
    const win = typeof window !== 'undefined' ? window.open('', '_blank') : null;
    if (!win) return false;
    win.document.open();
    win.document.write(html);
    win.document.close();
    win.focus();
    // After the page has laid out, or the print can come out blank.
    setTimeout(() => win.print(), 250);
    return true;
  }
  try {
    await Print.printAsync({ html });
  } catch {
    // iOS rejects when the print sheet is closed without printing: nothing went wrong.
  }
  return true;
}
