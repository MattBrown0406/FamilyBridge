import { Ionicons } from '@expo/vector-icons';
import { AccountSection } from '@/components/AccountSection';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Body, Button, H1, Small } from '@/components/ui';
import { ConfirmButton } from '@/components/ConfirmButton';
import { supabase } from '@/lib/supabase';
import { useFamily } from '@/store/FamilyStore';
import { colors, space } from '@/theme';
import { EmergencyFooter } from '@/components/safety/EmergencyFooter';

export default function ProPending() {
  const { t } = useTranslation('pro');
  const { pendingFamilyName, refresh, poll, signOut, mode } = useFamily();
  const modeNow = useRef(mode);
  modeNow.current = mode;
  const [checking, setChecking] = useState(false);
  const [cancelNote, setCancelNote] = useState<string | null>(null);
  // Withdraws the request (a wrong staff code, or an owner who never answers) instead of leaving deleting the account
  // as the only way out. An older server only withdraws family requests: then it says the request is still there.
  const cancel = async () => {
    setCancelNote(null);
    try {
      const out = await supabase?.rpc('cancel_pending_request');
      if (!out || out.error) return setCancelNote(t('approval:cancelFailed'));
      if (!out.data) {
        // Nothing withdrawn: approved meanwhile (the read below opens the practice), or an older server.
        await refresh().catch(() => {});
        if (modeNow.current === 'proPending') setCancelNote(t('staffCancelNotYet'));
        return;
      }
    } catch {
      return setCancelNote(t('approval:cancelFailed'));
    }
    await refresh().catch(() => {
      /* the store shows the offline screen */
    });
  };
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
        <ConfirmButton icon="close-circle-outline" title={t('approval:cancelRequest')} message={t('staffCancelConfirm', { practice: pendingFamilyName ?? '' })} confirmTitle={t('approval:cancelRequest')} dismissTitle={t('approval:keepWaiting')} onConfirm={cancel} />
        {cancelNote ? <Small style={{ color: colors.coralDeep }}>{cancelNote}</Small> : null}
        <EmergencyFooter />
        <AccountSection />
        <Button title={t('signOut')} kind="ghost" onPress={signOut} />
      </ScrollView>
    </SafeAreaView>
  );
}
