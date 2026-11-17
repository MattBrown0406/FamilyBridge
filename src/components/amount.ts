/** Read a dollar amount without discarding signs, text, or malformed separators. */
export function parseAmount(input: string): number {
  const s = input.trim().replace(/^\$\s*/, '');
  // Grouping must be complete; the decimal separator, if present, must be different.
  if (/^[1-9]\d{0,2}(?:,\d{3})+(?:\.\d+)?$/.test(s)) return Number(s.replace(/,/g, ''));
  if (/^[1-9]\d{0,2}(?:\.\d{3})+(?:,\d+)?$/.test(s)) return Number(s.replace(/\./g, '').replace(',', '.'));
  if (/^\d+(?:[.,]\d*)?$|^[.,]\d+$/.test(s)) return Number(s.replace(',', '.'));
  return NaN;
}
