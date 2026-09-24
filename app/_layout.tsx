import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { FamilyProvider } from '@/store/FamilyStore';
import { colors } from '@/theme';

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
          <Stack.Screen name="tools/crisis" options={{ title: 'Get help now', presentation: 'modal' }} />
        </Stack>
      </FamilyProvider>
    </SafeAreaProvider>
  );
}
