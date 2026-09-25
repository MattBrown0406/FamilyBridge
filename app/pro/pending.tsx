import { Ionicons } from '@expo/vector-icons';
import { AccountSection } from '@/components/AccountSection';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Body, Button, H1 } from '@/components/ui';
import { useFamily } from '@/store/FamilyStore';
import { colors, space } from '@/theme';

export default function ProPending() {
  const { t } = useTranslation('pro');
  const { pendingFamilyName, refresh, signOut } = useFamily();
  useEffect(() => {
    const id = setInterval(() => refresh().catch(() => {}), 15000);
    return () => clearInterval(id);
  }, [refresh]);
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg }}>
      <View style={{ flex: 1, padding: space(6), justifyContent: 'center', gap: space(4), maxWidth: 520, width: '100%', alignSelf: 'center' }}>
        <Ionicons name="hourglass" size={40} color={colors.sunrise} style={{ alignSelf: 'center' }} />
        <H1>{t('staffWaitingTitle')}</H1>
        <Body style={{ color: colors.muted }}>{t('staffWaitingBody', { practice: pendingFamilyName ?? '' })}</Body>
        <Button title={t('checkAgain')} icon="refresh" onPress={() => refresh()} />
        <AccountSection />
        <Button title={t('signOut')} kind="ghost" onPress={signOut} />
      </View>
    </SafeAreaView>
  );
}
