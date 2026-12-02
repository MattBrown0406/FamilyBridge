import { useTranslation } from 'react-i18next';
import { HubCard } from '@/components/hubs/HubParts';
import { isFamilyHelper } from '@/data/tools';
import { useFeature } from '@/lib/featureSwitches';
import { familyShifts, type Trajectory } from '@/lib/shifts';
import { useFamily } from '@/store/FamilyStore';
import { colors } from '@/theme';

/** The way into What's going on (app/whats-going-on.tsx): on Life, and on Today (dropped in by track D2). */
export const WHATS_GOING_ON_ROUTE = '/whats-going-on';

// Read while rendering: colors.bridge follows a practice's white label.
const trajectoryColor = (x: Trajectory) => ({ improving: colors.sage, steady: colors.bridge, softening: colors.sunrise, slipping: colors.coral, unknown: colors.muted })[x];

/**
 * One card: "What's going on", with how things are trending for family helpers (plain arithmetic on what the family
 * logs, as "What changed lately" shows it). The person in recovery and a professional never see the trend.
 */
export function WhatsGoingOnCard() {
  const { t } = useTranslation('hubs');
  const { t: ts } = useTranslation('shifts');
  const { state, me } = useFamily();
  // Switch whats_going_on off: no card on Today or Life (the screen stays reachable from links and notifications).
  const on = useFeature('whats_going_on');
  const helper = isFamilyHelper(me.role);
  const trend = helper ? familyShifts(state).trajectory : undefined;
  if (!on) return null;
  return (
    <HubCard
      href={WHATS_GOING_ON_ROUTE}
      icon="pulse"
      color={colors.plum}
      tint={colors.plumSoft}
      title={t('wgo.title')}
      sub={helper ? t('wgo.cardSub') : t('wgo.cardSubOwn')}
      badge={trend && trend !== 'unknown' ? ts(`trajectory.${trend}.pill`) : undefined}
      badgeColor={trend ? trajectoryColor(trend) : undefined}
    />
  );
}
