import * as Print from 'expo-print';
import { Platform } from 'react-native';

/**
 * Opens the print sheet for a report's HTML: on a phone, iOS's sheet (save or share it as a PDF). On the web,
 * expo-print only prints the page that's open, so the report goes into a hidden frame of its own and that frame is
 * printed (the browser's dialog has "Save as PDF"); a frame needs no pop-up, so it works after the report was logged.
 */
export async function printReport(html: string): Promise<void> {
  if (Platform.OS !== 'web') {
    // iOS answers "not completed" when the sheet is closed or the PDF is saved or shared instead of printed: that's
    // done, not a failure (the report was logged before the sheet opened).
    await Print.printAsync({ html }).catch(() => undefined);
    return;
  }
  const doc = typeof document !== 'undefined' ? document : null;
  if (!doc) throw new Error('no document');
  const frame = doc.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.style.position = 'fixed';
  frame.style.width = '0';
  frame.style.height = '0';
  frame.style.border = '0';
  frame.style.right = '0';
  frame.style.bottom = '0';
  doc.body.appendChild(frame);
  try {
    const w = frame.contentWindow;
    const d = frame.contentDocument ?? w?.document;
    if (!w || !d) throw new Error('no frame');
    d.open();
    d.write(html);
    d.close();
    w.focus();
    w.print();
  } finally {
    // After the dialog closes (print() waits for it in most browsers); a little later for those where it doesn't.
    setTimeout(() => frame.remove(), 60_000);
  }
}
