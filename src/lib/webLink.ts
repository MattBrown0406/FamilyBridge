/** A website someone typed, as a link that opens: most people leave off https://. Anything else isn't a link. */
export function webLink(typed?: string | null): string | null {
  const v = typed?.trim();
  if (!v) return null;
  if (/^https?:\/\/\S+$/i.test(v)) return v;
  return /^[^\s/@:]+\.[^\s@:]{2,}$/.test(v) ? `https://${v}` : null;
}
