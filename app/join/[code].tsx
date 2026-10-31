import { router, useLocalSearchParams } from 'expo-router';
import { useEffect } from 'react';
import { ActivityIndicator, View } from 'react-native';
import { codeFromPath } from '@/lib/links';
import { savePendingInvite } from '@/lib/pendingConnect';
import { useFamily } from '@/store/FamilyStore';
import { colors } from '@/theme';

/**
 * A family invite link (…/join/<code>, or familybridge://join/<code>). Keeps the code, then goes on to sign-up
 * (or onboarding), where "Join my family" is already picked with the code filled in.
 */
export default function JoinLink() {
  const { code } = useLocalSearchParams<{ code: string }>();
  const { mode } = useFamily();
  useEffect(() => {
    if (mode === 'loading') return;
    const c = codeFromPath(code);
    void (async () => {
      // Kept in the demo too, so it's waiting once they sign up.
      // And offline: a first load that failed may still turn out to be a person with no family yet.
      if (c && (mode === 'signedOut' || mode === 'noFamily' || mode === 'demo' || mode === 'proDemo' || mode === 'adminDemo' || mode === 'offline')) await savePendingInvite(c);
      router.replace(mode === 'signedOut' ? '/welcome' : mode === 'noFamily' ? '/onboarding' : '/');
    })();
  }, [mode, code]);
  return (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.bg }}>
      <ActivityIndicator color={colors.bridge} />
    </View>
  );
}
