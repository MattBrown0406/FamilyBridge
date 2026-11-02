import { router, useLocalSearchParams } from 'expo-router';
import { useEffect } from 'react';
import { ActivityIndicator, View } from 'react-native';
import { codeFromPath } from '@/lib/links';
import { savePendingConnect } from '@/lib/pendingConnect';
import { useFamily } from '@/store/FamilyStore';
import { colors } from '@/theme';

/**
 * A practice's connect link (…/connect/<code>, or familybridge://connect/<code>), e.g. from a QR code on discharge
 * papers. The code is kept and Today offers it ("Connect with your provider"), for a family signed in now as for anyone who
 * signs in or sets one up later. (Going straight to Our Professionals from here lost the screen on a fresh load.)
 */
export default function ConnectLink() {
  const { code } = useLocalSearchParams<{ code: string }>();
  const { mode } = useFamily();
  useEffect(() => {
    if (mode === 'loading') return;
    const c = codeFromPath(code);
    void (async () => {
      // In the demo the practice can't be found, so the code is kept for when they sign up.
      if (c) await savePendingConnect(c);
      router.replace(mode === 'signedOut' ? '/welcome' : mode === 'noFamily' ? '/onboarding' : '/');
    })();
  }, [mode, code]);
  return (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.bg }}>
      <ActivityIndicator color={colors.bridge} />
    </View>
  );
}
