import type { InsightData, InsightMoment } from '@/types';

// What a Family Insights read shows since 7.0: what was said, and when, and one next step. No readiness rating, stage
// or ranking of relatives (the coaching playbook). A read stored before the server changed keeps those in its old
// fields: its quotes and move are shown the same way, and its rating never is.

/** What was said, and when: the read's own list, or (an older read) the quotes behind its rating. */
export function insightMoments(d: Pick<InsightData, 'said' | 'window'> | undefined): InsightMoment[] {
  if (!d) return [];
  const list = Array.isArray(d.said) ? d.said : Array.isArray(d.window?.signals) ? d.window.signals : [];
  return list.filter((m) => m && typeof m.quote === 'string' && m.quote.trim());
}

/** The one next step: the read's own, or (an older read) its suggested move. */
export function insightNextStep(d: Pick<InsightData, 'nextStep' | 'window'> | undefined): string {
  if (!d) return '';
  const step = typeof d.nextStep === 'string' ? d.nextStep : typeof d.window?.move === 'string' ? d.window.move : '';
  return step.trim();
}
