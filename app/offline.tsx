import { Ionicons } from '@expo/vector-icons';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { Body, Button, H1, Screen } from '@/components/ui';
import { useFamily } from '@/store/FamilyStore';
import { colors, space } from '@/theme';

/** Shown when a signed-in account couldn't be loaded (usually no connection). */
export default function Offline() {
  const { t } = useTranslation('auth');
  const { refresh, signOut } = useFamily();
  const [busy, setBusy] = useState(false);
  const retry = async () => {
    setBusy(true);
    await refresh().catch(() => {});
    setBusy(false);
  };
  return (
    <Screen>
      <View style={{ alignItems: 'center', gap: space(3), paddingVertical: space(10) }}>
        <Ionicons name="cloud-offline" size={48} color={colors.muted} />
        <H1>{t('offline.title')}</H1>
        <Body style={{ textAlign: 'center', maxWidth: 420 }}>{t('offline.body')}</Body>
        <Button icon="refresh" title={busy ? t('common:actions.oneMoment') : t('offline.retry')} disabled={busy} onPress={retry} />
        <Button kind="ghost" title={t('offline.signOut')} onPress={() => signOut()} />
      </View>
    </Screen>
  );
}
