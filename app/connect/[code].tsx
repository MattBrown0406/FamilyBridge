import { router, useLocalSearchParams } from 'expo-router';
import { useEffect } from 'react';
import { ActivityIndicator, View } from 'react-native';
import { codeFromPath } from '@/lib/links';
import { savePendingConnect } from '@/lib/pendingConnect';
import { useFamily } from '@/store/FamilyStore';
import { colors } from '@/theme';

/**
 * A practice's connect link (…/connect/<code>, or familybridge://connect/<code>), e.g. from a QR code on discharge
 * papers. A signed-in family goes straight to Our Professionals with the code looked up; anyone else
 * keeps the code until their family is set up (Today then shows "Connect with your provider").
 */
export default function ConnectLink() {
  const { code } = useLocalSearchParams<{ code: string }>();
  const { mode } = useFamily();
  useEffect(() => {
    if (mode === 'loading') return;
    const c = codeFromPath(code);
    void (async () => {
      // In the demo the practice can't be found, so the code is kept for when they sign up.
      if (c && mode === 'synced') {
        // Today first, so a link that opened the app still has somewhere to go back to.
        router.replace('/');
        router.push({ pathname: '/tools/professionals', params: { code: c } });
        return;
      }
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
