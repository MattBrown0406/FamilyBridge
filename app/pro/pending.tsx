import { Ionicons } from '@expo/vector-icons';
import { AccountSection } from '@/components/AccountSection';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Body, Button, H1 } from '@/components/ui';
import { useFamily } from '@/store/FamilyStore';
import { colors, space } from '@/theme';

export default function ProPending() {
  const { t } = useTranslation('pro');
  const { pendingFamilyName, refresh, poll, signOut } = useFamily();
  const [checking, setChecking] = useState(false);
  // Check quietly every 15 seconds; poll() joins a check still running instead of replacing it (see app/pending.tsx).
  useEffect(() => {
    const id = setInterval(() => void poll(), 15000);
    return () => clearInterval(id);
  }, [poll]);
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg }}>
      {/* Scrolls on a short screen (an iPhone SE, or a short browser window) so Sign out and Delete stay reachable. */}
      <ScrollView contentContainerStyle={{ flexGrow: 1, padding: space(6), justifyContent: 'center', gap: space(4), maxWidth: 520, width: '100%', alignSelf: 'center' }} keyboardShouldPersistTaps="handled">
        <Ionicons name="hourglass" size={40} color={colors.sunrise} style={{ alignSelf: 'center' }} />
        <H1>{t('staffWaitingTitle')}</H1>
        <Body style={{ color: colors.muted }}>{t('staffWaitingBody', { practice: pendingFamilyName ?? '' })}</Body>
        <Button
          title={checking ? t('common:actions.oneMoment') : t('checkAgain')}
          icon="refresh"
          disabled={checking}
          onPress={async () => {
            if (checking) return;
            setChecking(true);
            try {
              await refresh();
            } catch {
              /* the store shows the offline screen */
            } finally {
              setChecking(false);
            }
          }}
        />
        <AccountSection />
        <Button title={t('signOut')} kind="ghost" onPress={signOut} />
      </ScrollView>
    </SafeAreaView>
  );
}
