import { Stack } from 'expo-router';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator } from 'react-native';
import { Button, Screen, Small } from '@/components/ui';
import { friendlyError } from '@/lib/errors';
import { usePro } from '@/store/ProStore';
import { colors } from '@/theme';

/**
 * What a practice screen shows before the practice is read (pro is null): a spinner while the first read runs, its
 * error once it failed, as the Caseload does. So nothing is judged (empty, unpaid, blank) from a practice not yet read.
 * Once no read is running, Retry reads the practice again through refresh() (never a timer's: those use poll()). It
 * stays off while its own read runs (refresh() doesn't set loading), so a tap or two can't stack reads, and a read
 * that fails (refresh() rejects) shows its own error in place of the earlier one.
 */
/** children: what stays under it, e.g. Sign out on the Practice tab. */
export function ProNotLoaded({ title, children }: { title?: string; children?: ReactNode }) {
  const { t } = useTranslation('pro');
  const { loading, error, refresh } = usePro();
  const [retrying, setRetrying] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const retry = () => {
    if (retrying) return;
    setRetrying(true);
    setFailed(null);
    // On success the screen moves on to the practice.
    void refresh()
      .catch((e: unknown) => setFailed(friendlyError(e instanceof Error ? e.message : null, 'pro:loadFailed')))
      .finally(() => setRetrying(false));
  };
  return (
    <Screen>
      {title ? <Stack.Screen options={{ title }} /> : null}
      {loading ? <ActivityIndicator color={colors.bridge} /> : <Small>{failed ?? error ?? t('loading')}</Small>}
      {loading ? null : <Button title={retrying ? t('retrying') : t('retry')} kind="secondary" small onPress={retry} disabled={retrying} />}
      {children}
    </Screen>
  );
}
