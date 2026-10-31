/** One family to invite, parsed from a pasted line: "Name", "Name, email" or "Name <email>". */
export interface InviteRow {
  name: string;
  email: string | null;
}

const EMAIL = /[^\s<>,;]+@[^\s<>,;]+\.[^\s<>,;]+/;

/** Parses a pasted list (one family per line), dropping blanks and repeats. At most 200 rows. */
export function parseInviteList(text: string): InviteRow[] {
  const seen = new Set<string>();
  const out: InviteRow[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const found = line.match(EMAIL)?.[0] ?? null;
    const email = found?.toLowerCase() ?? null;
    const name = (found ? line.replace(found, '').replace(/[<>]/g, '') : line).replace(/[,;\t]+/g, ' ').replace(/\s+/g, ' ').trim() || (email ? email.split('@')[0] : '');
    const key = `${name.toLowerCase()}|${email ?? ''}`;
    if (!name || seen.has(key)) continue;
    seen.add(key);
    out.push({ name, email });
    if (out.length >= 200) break;
  }
  return out;
}

/** A mailto: link the practice opens in its own mail app (FamilyBridge sends nothing itself). */
export function mailtoFor(row: InviteRow, subject: string, body: string): string | null {
  if (!row.email) return null;
  return `mailto:${encodeURIComponent(row.email)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}
