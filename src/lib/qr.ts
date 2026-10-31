import QRCode from 'qrcode';

/** A QR code as runs of dark modules per row, so it draws with a few Views (no SVG or canvas needed). */
export interface QrRuns {
  size: number;
  rows: [start: number, length: number][][];
}

export function qrRuns(text: string): QrRuns {
  const { modules } = QRCode.create(text, { errorCorrectionLevel: 'M' });
  const { size, data } = modules;
  const rows: [number, number][][] = [];
  for (let y = 0; y < size; y++) {
    const row: [number, number][] = [];
    let x = 0;
    while (x < size) {
      if (!data[y * size + x]) {
        x++;
        continue;
      }
      const start = x;
      while (x < size && data[y * size + x]) x++;
      row.push([start, x - start]);
    }
    rows.push(row);
  }
  return { size, rows };
}
