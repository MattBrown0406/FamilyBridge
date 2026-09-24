import { Ionicons } from '@expo/vector-icons';
import { Tabs } from 'expo-router';
import { HeaderMe } from '@/components/HeaderMe';
import { colors } from '@/theme';
import type { IconName } from '@/components/ui';

const tab = (icon: IconName, iconOn: IconName) => ({
  tabBarIcon: ({ focused, color }: { focused: boolean; color: string }) => <Ionicons name={focused ? iconOn : icon} size={23} color={color} />,
});

export default function TabsLayout() {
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
        tabBarLabelStyle: { fontWeight: '600', fontSize: 11 },
        sceneStyle: { backgroundColor: colors.bg },
      }}
    >
      <Tabs.Screen name="index" options={{ title: 'Today', headerTitle: 'FamilyBridge', ...tab('sunny-outline', 'sunny') }} />
      <Tabs.Screen name="plan" options={{ title: 'Our Plan', ...tab('git-network-outline', 'git-network') }} />
      <Tabs.Screen name="chat" options={{ title: 'Family Chat', ...tab('chatbubbles-outline', 'chatbubbles') }} />
      <Tabs.Screen name="coach" options={{ title: 'AI Coach', ...tab('sparkles-outline', 'sparkles') }} />
      <Tabs.Screen name="tools" options={{ title: 'Tools', ...tab('grid-outline', 'grid') }} />
    </Tabs>
  );
}
