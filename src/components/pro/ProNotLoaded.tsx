import { Stack } from 'expo-router';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator } from 'react-native';
import { Button, Screen, Small } from '@/components/ui';
import { usePro } from '@/store/ProStore';
import { colors } from '@/theme';

/**
 * What a practice screen shows before the practice is read (pro is null): a spinner while the first read runs, its
 * error once it failed, as the Caseload does. So nothing is judged (empty, unpaid, blank) from a practice not yet read.
 * Once no read is running, Retry reads the practice again; it stays off while its own read runs (refresh() doesn't
 * set loading), so a tap or two can't stack reads.
 */
/** children: what stays under it, e.g. Sign out on the Practice tab. */
export function ProNotLoaded({ title, children }: { title?: string; children?: ReactNode }) {
  const { t } = useTranslation('pro');
  const { loading, error, refresh } = usePro();
  const [retrying, setRetrying] = useState(false);
  const retry = () => {
    if (retrying) return;
    setRetrying(true);
    // A failed read keeps the error it shows; on success the screen moves on to the practice.
    void refresh().catch(() => {}).finally(() => setRetrying(false));
  };
  return (
    <Screen>
      {title ? <Stack.Screen options={{ title }} /> : null}
      {loading ? <ActivityIndicator color={colors.bridge} /> : <Small>{error ?? t('loading')}</Small>}
      {loading ? null : <Button title={retrying ? t('retrying') : t('retry')} kind="secondary" small onPress={retry} disabled={retrying} />}
      {children}
    </Screen>
  );
}
