import { Ionicons } from '@expo/vector-icons';
import { Stack, router, useSegments } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { FamilyProvider, useFamily } from '@/store/FamilyStore';
import { colors } from '@/theme';

/** Sends people to the right place for their state: welcome → onboarding → the app. */
function Gate() {
  const { mode, syncError } = useFamily();
  const segments = useSegments();
  const at = segments[0] as string | undefined;

  useEffect(() => {
    if (mode === 'loading') return;
    if (mode === 'signedOut' && at !== 'welcome') router.replace('/welcome');
    else if (mode === 'noFamily' && at !== 'onboarding') router.replace('/onboarding');
    else if ((mode === 'demo' || mode === 'synced') && (at === 'welcome' || at === 'onboarding')) router.replace('/');
  }, [mode, at]);

  if (mode === 'loading') {
    return (
      <View style={[StyleSheet.absoluteFill, styles.splash]}>
        <Ionicons name="trail-sign" size={40} color={colors.bridge} />
        <ActivityIndicator color={colors.bridge} />
      </View>
    );
  }
  if (mode === 'synced' && syncError) {
    return (
      <View style={styles.banner} pointerEvents="none">
        <Text style={styles.bannerText}>Couldn't save a change: {syncError}</Text>
      </View>
    );
  }
  return null;
}

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <FamilyProvider>
        <StatusBar style="dark" />
        <Stack
          screenOptions={{
            headerStyle: { backgroundColor: colors.bg },
            headerShadowVisible: false,
            headerTintColor: colors.bridgeDeep,
            headerTitleStyle: { fontWeight: '800', color: colors.ink },
            headerBackTitle: 'Back',
            contentStyle: { backgroundColor: colors.bg },
          }}
        >
          <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
          <Stack.Screen name="welcome" options={{ headerShown: false, animation: 'fade' }} />
          <Stack.Screen name="onboarding" options={{ headerShown: false, animation: 'fade' }} />
          <Stack.Screen name="tools/crisis" options={{ title: 'Get help now', presentation: 'modal' }} />
        </Stack>
        <Gate />
      </FamilyProvider>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  splash: { backgroundColor: colors.bg, alignItems: 'center', justifyContent: 'center', gap: 16 },
  banner: { position: 'absolute', bottom: 90, left: 16, right: 16, backgroundColor: colors.coral, borderRadius: 12, padding: 12 },
  bannerText: { color: '#fff', fontWeight: '700', fontSize: 13, textAlign: 'center' },
});
