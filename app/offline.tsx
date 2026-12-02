import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { EmergencyButtons } from '@/components/safety/SafetyBits';
import { Body, Button, H1, Screen, Small } from '@/components/ui';
import { confirmSignOut } from '@/components/signOutGuard';
import { useFamily } from '@/store/FamilyStore';
import { colors, space } from '@/theme';

/** Shown when a signed-in account couldn't be loaded (usually no connection). Emergency help stays one tap away. */
export default function Offline() {
  const { t } = useTranslation('auth');
  const { refresh, signOut, stillLoading, waitingToSend } = useFamily();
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
        <H1>{t(stillLoading ? 'offline.slowTitle' : 'offline.title')}</H1>
        <Body style={{ textAlign: 'center', maxWidth: 420 }}>{t(stillLoading ? 'offline.slowBody' : 'offline.body')}</Body>
        {/* The read still running gives up by itself (READ_DEADLINE_MS); a second one now would only queue behind it. */}
        <Button icon="refresh" title={busy || stillLoading ? t('common:actions.oneMoment') : t('offline.retry')} disabled={busy || stillLoading} onPress={retry} />
        <Button kind="ghost" title={t('offline.signOut')} onPress={() => void confirmSignOut(waitingToSend).then((go) => { if (go) void signOut(); })} />
      </View>
      {/* Help in an emergency doesn't wait for the connection: the phone lines and Crisis & Safety work offline. */}
      <View style={{ gap: space(2) }}>
        <Small style={{ textAlign: 'center' }}>{t('offline.emergency')}</Small>
        <EmergencyButtons lines={['call911', 'call988']} />
        <Button kind="secondary" icon="medkit" title={t('offline.crisisTools')} onPress={() => router.push('/tools/crisis')} />
      </View>
    </Screen>
  );
}
