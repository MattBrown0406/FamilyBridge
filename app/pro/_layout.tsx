import { Stack } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Platform } from 'react-native';
import { WebHomeButton } from '@/components/WebHomeButton';
import { colors } from '@/theme';

export default function ProLayout() {
  const { t } = useTranslation('common');
  return (
    <Stack
      screenOptions={({ navigation }) => ({
        headerStyle: { backgroundColor: colors.bg },
        headerShadowVisible: false,
        headerTintColor: colors.bridgeDeep,
        headerTitleStyle: { fontWeight: '800', color: colors.ink },
        headerBackTitle: '',
        contentStyle: { backgroundColor: colors.bg },
        // Reloaded on a family's file on the web: nothing is behind it to go back to, so the caseload instead.
        ...(Platform.OS === 'web' && !navigation.canGoBack() ? { headerLeft: () => <WebHomeButton label={t('actions.back')} href="/pro" /> } : {}),
      })}
    >
      <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
      <Stack.Screen name="pending" options={{ headerShown: false }} />
      <Stack.Screen name="billing" />
      <Stack.Screen name="report" />
      <Stack.Screen name="programs" />
      <Stack.Screen name="listing" />
      <Stack.Screen name="intake" />
    </Stack>
  );
}
