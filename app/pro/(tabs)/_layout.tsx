import { Ionicons } from '@expo/vector-icons';
import { Tabs } from 'expo-router';
import { useTranslation } from 'react-i18next';
import type { IconName } from '@/components/ui';
import type { ColorValue } from 'react-native';
import { useBrand } from '@/components/BrandProvider';
import { useCaseload } from '@/store/useCaseload';
import { View } from 'react-native';
import { WebSignOut } from '@/components/WebSignOut';
import { colors } from '@/theme';

const icon = (off: IconName, on: IconName) => ({
  tabBarIcon: ({ focused, color }: { focused: boolean; color: ColorValue }) => <Ionicons name={focused ? on : off} size={23} color={color as string} />,
});

export default function ProTabs() {
  const { t } = useTranslation('pro');
  const { awaiting } = useCaseload();
  useBrand(); // redraw the tab bar in the practice's colors when its branding changes
  return (
    <Tabs
      screenOptions={{
        headerStyle: { backgroundColor: colors.bg },
        headerShadowVisible: false,
        headerTitleStyle: { fontWeight: '800', color: colors.ink, fontSize: 18 },
        // The web app's Sign out in the top bar (nothing on the phone app, where it stays on the Practice tab).
        headerRight: () => <View style={{ marginRight: 14 }}><WebSignOut /></View>,
        tabBarActiveTintColor: colors.bridgeDeep,
        tabBarInactiveTintColor: colors.muted,
        tabBarStyle: { backgroundColor: colors.card, borderTopColor: colors.line },
        tabBarLabelStyle: { fontWeight: '600', fontSize: 11, lineHeight: 14, flexShrink: 0 },
        sceneStyle: { backgroundColor: colors.bg },
      }}
    >
      <Tabs.Screen name="index" options={{ title: t('tabs.caseload'), ...icon('albums-outline', 'albums') }} />
      <Tabs.Screen name="inbox" options={{ title: t('tabs.inbox'), tabBarBadge: awaiting || undefined, ...icon('mail-outline', 'mail') }} />
      <Tabs.Screen name="assistant" options={{ title: t('tabs.assistant'), ...icon('sparkles-outline', 'sparkles') }} />
      <Tabs.Screen name="practice" options={{ title: t('tabs.practice'), ...icon('business-outline', 'business') }} />
    </Tabs>
  );
}
