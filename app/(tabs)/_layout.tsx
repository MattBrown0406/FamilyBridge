import { Ionicons } from '@expo/vector-icons';
import { Tabs } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { BrandTitle } from '@/components/BrandTitle';
import { HeaderMe } from '@/components/HeaderMe';
import { colors } from '@/theme';
import type { IconName } from '@/components/ui';
import type { ColorValue } from 'react-native';

const tab = (icon: IconName, iconOn: IconName) => ({
  tabBarIcon: ({ focused, color }: { focused: boolean; color: ColorValue }) => <Ionicons name={focused ? iconOn : icon} size={23} color={color as string} />,
});

export default function TabsLayout() {
  const { t } = useTranslation();
  return (
    <Tabs
      screenOptions={{
        headerStyle: { backgroundColor: colors.bg },
        headerShadowVisible: false,
        headerTitleStyle: { fontWeight: '800', color: colors.ink, fontSize: 18 },
        headerRight: () => <HeaderMe />,
        tabBarActiveTintColor: colors.bridge,
        tabBarInactiveTintColor: colors.muted,
        tabBarStyle: { backgroundColor: colors.card, borderTopColor: colors.line },
        tabBarLabelStyle: { fontWeight: '600', fontSize: 11, lineHeight: 14, flexShrink: 0 },
        sceneStyle: { backgroundColor: colors.bg },
      }}
    >
      <Tabs.Screen name="index" options={{ title: t('common:tabs.today'), headerTitle: () => <BrandTitle />, ...tab('sunny-outline', 'sunny') }} />
      <Tabs.Screen name="plan" options={{ title: t('common:tabs.plan'), ...tab('people-outline', 'people') }} />
      <Tabs.Screen name="chat" options={{ title: t('common:tabs.chat'), ...tab('chatbubbles-outline', 'chatbubbles') }} />
      <Tabs.Screen name="coach" options={{ title: t('common:tabs.coach'), ...tab('sparkles-outline', 'sparkles') }} />
      <Tabs.Screen name="tools" options={{ title: t('common:tabs.tools'), ...tab('grid-outline', 'grid') }} />
    </Tabs>
  );
}
