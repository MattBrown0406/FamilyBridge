import { router, useLocalSearchParams } from 'expo-router';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, View } from 'react-native';
import { Body, Button, Card } from '@/components/ui';
import { codeFromPath } from '@/lib/links';
import { savePendingInvite } from '@/lib/pendingConnect';
import { useFamily, type Mode } from '@/store/FamilyStore';
import { colors, space } from '@/theme';

/** Why a good invite link can't be used right now; the person is told before going on. */
const NOTICE: Partial<Record<Mode, string>> = {
  synced: 'join.alreadyInFamily',
  pending: 'join.alreadyInFamily',
  pro: 'join.alreadyPro',
  proPending: 'join.alreadyPro',
  demo: 'join.demo',
  proDemo: 'join.demo',
  adminDemo: 'join.demo',
};

/**
 * A family invite link (…/join/<code>, or familybridge://join/<code>). Keeps the code, then goes on to sign-up
 * (or onboarding), where "Join my family" is already picked with the code filled in.
 */
export default function JoinLink() {
  const { t } = useTranslation('auth');
  const { code } = useLocalSearchParams<{ code: string }>();
  const { mode } = useFamily();
  const c = codeFromPath(code);
  const notice = c ? NOTICE[mode] : undefined;
  useEffect(() => {
    if (mode === 'loading') return;
    void (async () => {
      // Kept in the demo too, so it's waiting once they sign up.
      // And offline: a first load that failed may still turn out to be a person with no family yet.
      if (c && (mode === 'signedOut' || mode === 'noFamily' || mode === 'demo' || mode === 'proDemo' || mode === 'adminDemo' || mode === 'offline')) await savePendingInvite(c);
      if (!notice) router.replace(mode === 'signedOut' ? '/welcome' : mode === 'noFamily' ? '/onboarding' : '/');
    })();
  }, [mode, code]);
  return (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.bg, padding: space(5) }}>
      {notice ? (
        <Card style={{ gap: space(3), width: '100%', maxWidth: 480 }}>
          <Body>{t(notice)}</Body>
          <Button title={t('common:actions.continue')} onPress={() => router.replace('/')} />
        </Card>
      ) : (
        <ActivityIndicator color={colors.bridge} />
      )}
    </View>
  );
}
