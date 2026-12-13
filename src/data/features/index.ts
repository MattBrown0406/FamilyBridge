import { CHAT_FEATURE } from '@/data/features/chat';
import { DAILY_FEATURES } from '@/data/features/daily';
import { MONEY_FEATURE } from '@/data/features/money';
import type { Feature } from '@/data/features/spec';

export { readableSteps } from '@/data/features/daily';

/**
 * The features moved onto the 7.0 data layer (docs/7.0/DATA_LAYER.md): each owns its lists, can be read on its own
 * (a live change to one of its tables reads only that feature), and says whether its edits may wait offline. Lists not
 * here are still read and saved only with the whole family (src/store/sync.ts).
 */
export const FEATURES: readonly Feature[] = [...DAILY_FEATURES, MONEY_FEATURE, CHAT_FEATURE];

const byTable = new Map<string, Feature>();
const byKey = new Map<string, Feature>();
for (const f of FEATURES) {
  for (const [key, spec] of Object.entries(f.specs)) {
    byTable.set(spec.table, f);
    byKey.set(key, f);
  }
}

/** The feature that owns a table (undefined: one still read only with the whole family). */
export const featureForTable = (table: string): Feature | undefined => byTable.get(table);
/** The feature that owns a FamilyState list (undefined: not a feature's). */
export const featureForKey = (key: string): Feature | undefined => byKey.get(key);
/** A feature by name. */
export const featureNamed = (name: string): Feature | undefined => FEATURES.find((f) => f.name === name);
