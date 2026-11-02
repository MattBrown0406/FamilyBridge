import type { TFunction } from 'i18next';
import { signalText } from '@/components/care/signalText';
import { apptAttendance, boundaryAlignment, medAdherence, meetingsThisWeek, pct } from '@/lib/scores';
import type { CaseRow } from '@/store/useCaseload';

/** An instant, rule-based brief (no AI) from the data the family shares. Works offline. Signals read as on the
 *  caseload cards (signalText: substances and appointment types in the reader's language). t is the pro namespace's. */
export function buildBrief(row: CaseRow, t: TFunction): string {
  const f = row.c.family;
  const s = row.c.link.scopes;
  const r = row.lovedOne;
  const lines: string[] = [];
  lines.push(t('pro:brief.header', { family: f.familyName, status: t(`pro:status.${row.status}`) }));
  if (r && row.daysSober !== null) lines.push(t('pro:brief.days', { name: r.name, count: row.daysSober }));
  const attention = row.signals.filter((x) => x.level !== 'info');
  lines.push('', t('pro:brief.attention'));
  if (attention.length) attention.forEach((x) => lines.push(`• ${signalText(t, x)}`));
  else lines.push(`• ${t(Object.values(s).some(Boolean) ? 'pro:onTrackLine' : 'pro:nothingSharedLine')}`);
  const good = row.signals.filter((x) => x.level === 'info');
  if (good.length) {
    lines.push('', t('pro:brief.good'));
    good.forEach((x) => lines.push(`• ${signalText(t, x)}`));
  }
  lines.push('', t('pro:brief.numbers'));
  // Meetings and medication are scored only for a person in recovery still in the family (one who left isn't).
  const active = r && !r.left ? r : undefined;
  if (s.meetings && active) lines.push(`• ${t('pro:metrics.meetings')}: ${meetingsThisWeek(f, active.id)}/${f.meetingGoals[active.id] ?? 0}`);
  if (s.appointments) lines.push(`• ${t('pro:metrics.appts')}: ${pct(apptAttendance(f))}`);
  if (s.meds && active) lines.push(`• ${t('pro:metrics.meds')}: ${pct(medAdherence(f, active.id))}`);
  if (s.plan) lines.push(`• ${t('pro:metrics.align')}: ${pct(boundaryAlignment(f))}`);
  const open = row.tasks.filter((x) => !x.doneAt);
  lines.push('', t('pro:brief.tasks', { open: open.length, overdue: row.overdue }));
  return lines.join('\n');
}
