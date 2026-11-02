/**
 * Reads a typed money amount, accepting a decimal comma as well as a decimal point:
 * "12,50" and "12.50" are 12.5; "1,250", "1.250" and "1.250,50" keep their thousands separators (no one writes
 * dollars to three decimals, and a dot is the thousands separator in much of the Spanish-speaking world).
 * Returns NaN when nothing numeric was typed.
 */
export function parseAmount(input: string): number {
  let s = input.replace(/[^0-9.,]/g, '');
  const comma = s.lastIndexOf(',');
  const dot = s.lastIndexOf('.');
  if (comma >= 0 && dot >= 0) {
    // Both used: whichever comes last is the decimal separator.
    s = comma > dot ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  } else if (comma >= 0) {
    // Only commas: a single comma followed by one or two digits is a decimal comma; otherwise thousands.
    s = /^[0-9]*,[0-9]{1,2}$/.test(s) ? s.replace(',', '.') : s.replace(/,/g, '');
  } else if ((s.match(/\./g) ?? []).length > 1 || /^[1-9][0-9]{0,2}\.[0-9]{3}$/.test(s)) {
    // Several dots, or three digits after one, can only be thousands separators ("1.250.000", "1.250").
    s = s.replace(/\./g, '');
  }
  return s ? Number(s) : NaN;
}
