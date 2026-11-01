import { colors } from '@/theme';
import type { DrugTest, TestResult } from '@/types';

export const SUBSTANCES = ['alcohol', 'amphetamines', 'methamphetamine', 'benzodiazepines', 'buprenorphine', 'cocaine', 'fentanyl', 'marijuana', 'methadone', 'opiates', 'oxycodone', 'kratom', 'other'] as const;
export const RESULT_COLOR: Record<TestResult, string> = { negative: colors.sage, positive: colors.coral, dilute: colors.sunrise, missed: colors.coral, refused: colors.coral, pending: colors.muted };

/** Newest first: by day, then by when it was logged (tests are read in id order, so a same-day tie must not depend on it). */
export const newestFirst = (a: DrugTest, b: DrugTest) =>
  b.day.localeCompare(a.day) || (b.createdAt ?? '').localeCompare(a.createdAt ?? '') || b.id.localeCompare(a.id);

/** Consecutive negative results, newest first. */
export function negativeStreak(tests: DrugTest[]): number {
  let n = 0;
  for (const x of [...tests].sort(newestFirst)) {
    if (x.result === 'pending') continue;
    if (x.result !== 'negative') break;
    n++;
  }
  return n;
}

