import { Stack } from 'expo-router';
import { colors } from '@/theme';

export default function ProLayout() {
  return (
    <Stack
      screenOptions={{
        headerStyle: { backgroundColor: colors.bg },
        headerShadowVisible: false,
        headerTintColor: colors.bridgeDeep,
        headerTitleStyle: { fontWeight: '800', color: colors.ink },
        headerBackTitle: '',
        contentStyle: { backgroundColor: colors.bg },
      }}
    >
      <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
      <Stack.Screen name="pending" options={{ headerShown: false }} />
      <Stack.Screen name="billing" />
      <Stack.Screen name="report" />
    </Stack>
  );
}
