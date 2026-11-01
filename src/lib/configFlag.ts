/** What the database's scope_on reads as on (true, yes, on, 1, t, y and their prefixes). */
const ON = new Set(['t', 'tr', 'tru', 'true', 'y', 'ye', 'yes', 'on', '1']);

/**
 * An on/off value from app_config or link scopes, read as the server's scope_on reads it: JSON true, the number 1, or a
 * string that is one of ON after trimming ASCII whitespace (space, tab, newline, CR, vertical tab, form feed) and
 * lowercasing. Anything else is off.
 */
export function flagOn(v: unknown): boolean {
  if (v === true) return true;
  if (typeof v === 'number') return v === 1;
  if (typeof v !== 'string') return false;
  return ON.has(v.replace(/^[ \t\n\r\v\f]+|[ \t\n\r\v\f]+$/g, '').toLowerCase());
}
