import { useTranslation } from 'react-i18next';
import { Pill } from '@/components/ui';
import type { CaseStatus } from '@/lib/signals';
import { colors } from '@/theme';

export const STATUS_COLOR: Record<CaseStatus, string> = { red: colors.coral, yellow: colors.sunrise, green: colors.sage, unknown: colors.muted };

export function StatusPill({ status }: { status: CaseStatus }) {
  const { t } = useTranslation('pro');
  const icon = status === 'red' ? 'alert-circle' : status === 'yellow' ? 'eye' : status === 'unknown' ? 'eye-off' : 'checkmark-circle';
  return <Pill text={t(`status.${status}`)} color={STATUS_COLOR[status]} icon={icon} />;
}
