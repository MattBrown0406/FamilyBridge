import { Ionicons } from '@expo/vector-icons';
import { AccountSection } from '@/components/AccountSection';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ConfirmButton } from '@/components/ConfirmButton';
import { Body, Button, Card, H1, Small } from '@/components/ui';
import { forgetPendingRequest, rememberPendingRequest } from '@/lib/pendingRequest';
import { supabase } from '@/lib/supabase';
import { useFamily } from '@/store/FamilyStore';
import { colors, space } from '@/theme';
import { EmergencyFooter } from '@/components/safety/EmergencyFooter';

export default function Pending() {
  const { t } = useTranslation('approval');
  const { pendingFamilyName, refresh, poll, signOut, session, mode } = useFamily();
  const [checking, setChecking] = useState(false);
  const [cancelErr, setCancelErr] = useState<string | null>(null);
  const userId = session?.user.id;

  // Only while actually waiting: a change of mode remounts this screen for a moment on its way out, and remembering
  // then would undo a Cancel, which onboarding would announce as a declined request.
  useEffect(() => {
    if (userId && mode === 'pending') void rememberPendingRequest(userId, pendingFamilyName ?? null);
  }, [userId, pendingFamilyName, mode]);

  // Takes back this account's request; the reload then finds no family and the app goes on to onboarding.
  const cancel = async () => {
    setCancelErr(null);
    try {
      const out = await supabase?.rpc('cancel_pending_request');
      if (out?.error) return setCancelErr(t('cancelFailed'));
    } catch {
      return setCancelErr(t('cancelFailed'));
    }
    await forgetPendingRequest();
    await refresh().catch(() => {
      /* the store shows the offline screen */
    });
  };

  // Check quietly every 15 seconds so the app opens as soon as someone approves. poll(), not refresh(): on a slow
  // connection a check can take longer than that, and each new explicit read would drop the one still running.
  useEffect(() => {
    const id = setInterval(() => void poll(), 15000);
    return () => clearInterval(id);
  }, [poll]);

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg }}>
      {/* Scrolls on a short screen (an iPhone SE, or a short browser window) so Sign out and Delete stay reachable. */}
      <ScrollView contentContainerStyle={{ flexGrow: 1, padding: space(6), justifyContent: 'center', gap: space(4), maxWidth: 520, width: '100%', alignSelf: 'center' }} keyboardShouldPersistTaps="handled">
        <View style={{ alignItems: 'center' }}>
          <View style={{ width: 72, height: 72, borderRadius: 36, backgroundColor: colors.sunriseSoft, alignItems: 'center', justifyContent: 'center' }}>
            <Ionicons name="hourglass" size={32} color={colors.sunrise} />
          </View>
        </View>
        <H1>{t('waitingTitle')}</H1>
        <Body style={{ color: colors.muted }}>{t('waitingBody', { family: pendingFamilyName ?? t('yourFamily') })}</Body>
        <Card tint={colors.bridgeSoft}>
          <Small style={{ color: colors.ink }}>{t('whyApproval')}</Small>
        </Card>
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
        <ConfirmButton icon="close-circle-outline" title={t('cancelRequest')} message={t('cancelConfirm', { family: pendingFamilyName ?? t('yourFamily') })} confirmTitle={t('cancelRequest')} dismissTitle={t('keepWaiting')} onConfirm={cancel} />
        {cancelErr ? <Small style={{ color: colors.coralDeep }}>{cancelErr}</Small> : null}
        <EmergencyFooter />
        <AccountSection />
        <Button title={t('signOut')} kind="ghost" onPress={signOut} />
      </ScrollView>
    </SafeAreaView>
  );
}
