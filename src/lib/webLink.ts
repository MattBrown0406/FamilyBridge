/** A website someone typed, as a link that opens: most people leave off https://. Anything else isn't a link. */
export function webLink(typed?: string | null): string | null {
  const v = typed?.trim();
  if (!v) return null;
  if (/^https?:\/\/\S+$/i.test(v)) return v;
  // A name that ends in letters, in one case: not a phone number (555.123.4567, 1.800.662.HELP), "e.g." or "Dr.Smith".
  return /^(?!\d+\.)[^\s/@:,]+\.(?:[a-z]{2,}|[A-Z]{2,})(?:[/?#]\S*)?$/.test(v) ? `https://${v}` : null;
}
