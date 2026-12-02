import type { RelapsePlan } from '@/types';

/*
 * The relapse plan (7.0 data layer). One document on the family's row, edited a line at a time from three screens (the
 * plan itself, the radar's "add to plan", the aftercare import). It was saved whole with no guard, so two people adding
 * a line within a second or two kept only the last save. Each save now matches the plan it was edited from (its
 * updatedAt, see saveRelapsePlan in src/store/sync.ts); one made from an older copy is put on top of the plan the
 * server has now with mergeRelapsePlan, so both people's lines stay.
 */

const list = <T,>(v: T[] | undefined | null): T[] => (Array.isArray(v) ? v : []);
const text = (x: string) => x;
const step = (x: { who: string; action: string }) => `${x?.who ?? ''}\u0000${x?.action ?? ''}`;

/** One list: theirs, without what this edit removed, then what this edit added (once, and not if they added it too). */
function mergeLines<T>(base: T[] | undefined, mine: T[] | undefined, theirs: T[] | undefined, key: (x: T) => string): T[] {
  const had = new Set(list(base).map(key));
  const have = new Set(list(mine).map(key));
  const out = list(theirs).filter((x) => !(had.has(key(x)) && !have.has(key(x))));
  const seen = new Set(out.map(key));
  for (const x of list(mine)) {
    if (had.has(key(x)) || seen.has(key(x))) continue;
    seen.add(key(x));
    out.push(x);
  }
  return out;
}

/**
 * This edit (`base` → `mine`) made again on `theirs`, the plan someone else saved meanwhile: the lines it added are
 * added, the lines it removed are removed, and everything else is theirs. The result's updatedAt is new (later than
 * both), so a save from either older copy is told apart from it.
 */
export function mergeRelapsePlan(base: RelapsePlan, mine: RelapsePlan, theirs: RelapsePlan, now = Date.now()): RelapsePlan {
  const at = (p: RelapsePlan | undefined) => (p?.updatedAt ? Date.parse(p.updatedAt) || 0 : 0);
  return {
    ...theirs,
    warningSigns: mergeLines(base?.warningSigns, mine?.warningSigns, theirs?.warningSigns, text),
    steps: mergeLines(base?.steps, mine?.steps, theirs?.steps, step),
    whatWeWillNotDo: mergeLines(base?.whatWeWillNotDo, mine?.whatWeWillNotDo, theirs?.whatWeWillNotDo, text),
    updatedAt: new Date(Math.max(now, at(mine) + 1, at(theirs) + 1)).toISOString(),
  };
}
