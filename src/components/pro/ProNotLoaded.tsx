import { Stack } from 'expo-router';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator } from 'react-native';
import { Screen, Small } from '@/components/ui';
import { usePro } from '@/store/ProStore';
import { colors } from '@/theme';

/**
 * What a practice screen shows before the practice is read (pro is null): a spinner while the first read runs, its
 * error once it failed, as the Caseload does. So nothing is judged (empty, unpaid, blank) from a practice not yet read.
 */
/** children: what stays under it, e.g. Sign out on the Practice tab. */
export function ProNotLoaded({ title, children }: { title?: string; children?: ReactNode }) {
  const { t } = useTranslation('pro');
  const { loading, error } = usePro();
  return (
    <Screen>
      {title ? <Stack.Screen options={{ title }} /> : null}
      {loading ? <ActivityIndicator color={colors.bridge} /> : <Small>{error ?? t('loading')}</Small>}
      {children}
    </Screen>
  );
}
