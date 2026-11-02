/** One family to invite, parsed from a pasted line: "Name", "Name, email" or "Name <email>". */
export interface InviteRow {
  name: string;
  email: string | null;
}

const EMAIL = /[^\s<>,;]+@[^\s<>,;]+\.[^\s<>,;]+/;
/** Sentence punctuation that came along with a pasted address: "sam@example.org." or "(sam@example.org)". */
const cleanEmail = (found: string): string | null => {
  const email = found.replace(/^[.,:;!?'"()[\]{}]+|[.,:;!?'"()[\]{}]+$/g, '').toLowerCase();
  return EMAIL.test(email) ? email : null;
};

/** The most rows one list makes. */
export const MAX_INVITE_ROWS = 200;
/** The rows of a pasted list. Still an array of rows; `dropped` says how many families past the limit were left out. */
export type InviteList = InviteRow[] & { dropped: number };

/** Parses a pasted list (one family per line), dropping blanks and repeats. At most MAX_INVITE_ROWS rows. */
export function parseInviteList(text: string): InviteList {
  const seen = new Set<string>();
  const out: InviteRow[] = [];
  let dropped = 0;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const found = line.match(EMAIL)?.[0] ?? null;
    const email = found ? cleanEmail(found) : null;
    const name = (found && email ? line.replace(found, '').replace(/[<>]/g, '') : line).replace(/[,;\t]+/g, ' ').replace(/\s+/g, ' ').trim() || (email ? email.split('@')[0] : '');
    const key = `${name.toLowerCase()}|${email ?? ''}`;
    if (!name || seen.has(key)) continue;
    seen.add(key);
    if (out.length >= MAX_INVITE_ROWS) dropped++;
    else out.push({ name, email });
  }
  // Not enumerable: the rows compare and copy as the plain list they are.
  return Object.defineProperty(out, 'dropped', { value: dropped }) as InviteList;
}

/** A mailto: link the practice opens in its own mail app (FamilyBridge sends nothing itself). */
export function mailtoFor(row: InviteRow, subject: string, body: string): string | null {
  if (!row.email) return null;
  return `mailto:${encodeURIComponent(row.email)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}
