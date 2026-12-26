/** Equal in value: key order doesn't count (the server returns JSON objects with their keys in its own order). */
export function sameRowValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  const x = a as Record<string, unknown>;
  const y = b as Record<string, unknown>;
  return [...new Set([...Object.keys(x), ...Object.keys(y)])].every((k) => sameRowValue(x[k], y[k]));
}

/**
 * The list with a new row in it, on any try at saving that row. A save can land and lose its answer, and the read back
 * then shows the row behind the form, so a screen keeps the row's id across tries. A row already there is replaced, not
 * added again; when nothing differs the same list comes back, the edit is a no-op, and `save` answers null.
 *
 * `keep`: what a row already there keeps (set when it was first made, or changed by others since). `first`: new rows go
 * at the top of the list.
 */
export function withNewRow<T extends { id: string }>(rows: T[], row: T, options: { keep?: readonly (keyof T)[]; first?: boolean } = {}): T[] {
  const was = rows.find((r) => r.id === row.id);
  if (!was) return options.first ? [row, ...rows] : [...rows, row];
  const next: T = { ...was, ...row };
  for (const k of options.keep ?? []) next[k] = was[k];
  return sameRowValue(was, next) ? rows : rows.map((r) => (r.id === row.id ? next : r));
}
