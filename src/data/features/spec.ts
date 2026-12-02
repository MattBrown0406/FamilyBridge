/**
 * How one family table maps to the app's lists (7.0 data layer: each feature owns its tables' specs; src/store/sync.ts
 * reads and saves them all through these). Moved here unchanged from sync.ts.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
export type Row = Record<string, any>;
export const ts = (v: string | null | undefined) => (v ? new Date(v).toISOString() : undefined);
export const opt = <T,>(v: T | null | undefined): T | undefined => (v === null ? undefined : v);
export const num = (v: unknown): number | undefined => (v === null || v === undefined || !Number.isFinite(Number(v)) ? undefined : Number(v));

export interface Spec<T> {
  table: string;
  key: (x: T) => string;
  toRow: (x: T, familyId: string) => Row;
  fromRow: (r: Row) => T;
  /** Rows that are never edited after creation (chat) or have a composite identity (doses). */
  insertOnly?: boolean;
  /**
   * The row's identity is its unique key (not an id the app makes): another phone may have saved the same row first.
   * Its insert then meets the unique key (23505), which means the row is already saved, not a failed save.
   */
  sameRowSaved?: boolean;
  deleteMatch?: (x: T) => Row;
  /**
   * A whole-document row (its body replaced by each save): an update also matches these columns of the copy it was
   * edited from. A save from a stale copy (another helper saved meanwhile) then changes no row and, on a READ_BACK
   * table, fails, is undone and read again, instead of overwriting their save.
   */
  updateMatch?: (old: T) => Row;
  /**
   * A delete that deleteMatch makes conditional on the row's state, and that must therefore be read back: when it
   * deletes no row, the row changed on the server meanwhile (it was decided, say), so the delete counts as a failed
   * save, is undone and read again, and the row comes back instead of vanishing on this phone only.
   */
  deleteReadBack?: (x: T) => boolean;
  /**
   * false: a change to a row already saved may not wait on the phone while offline (only new rows and deletions may).
   * For a row whose update can't be guarded against a newer copy on the server (updateMatch) and read back: sent hours
   * later from an old copy, it would quietly write back columns someone else changed meanwhile.
   */
  queueUpdates?: boolean;
}

/**
 * A feature of the family's data: the lists it owns (FamilyState keys, each with its table's spec), and whether an edit
 * of only these lists may wait on the phone while it is offline and be sent when it is back (see writeQueue.ts). Money
 * and chat may not: an approval, a receipt or a message needs the server's answer at once.
 */
export interface Feature {
  name: string;
  specs: Record<string, Spec<any>>;
  queueOffline: boolean;
}
