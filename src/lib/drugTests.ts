import { colors } from '@/theme';
import type { DrugTest, TestResult } from '@/types';

export const SUBSTANCES = ['alcohol', 'amphetamines', 'methamphetamine', 'benzodiazepines', 'buprenorphine', 'cocaine', 'fentanyl', 'marijuana', 'methadone', 'opiates', 'oxycodone', 'kratom', 'other'] as const;
export const RESULT_COLOR: Record<TestResult, string> = { negative: colors.sage, positive: colors.coral, dilute: colors.sunrise, missed: colors.coral, refused: colors.coral, pending: colors.muted };

/** Consecutive negative results, newest first. */
export function negativeStreak(tests: DrugTest[]): number {
  let n = 0;
  for (const x of [...tests].sort((a, b) => b.day.localeCompare(a.day))) {
    if (x.result === 'pending') continue;
    if (x.result !== 'negative') break;
    n++;
  }
  return n;
}

