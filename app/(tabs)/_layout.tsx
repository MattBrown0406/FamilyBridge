import { Ionicons } from '@expo/vector-icons';
import { Tabs } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { BrandTitle } from '@/components/BrandTitle';
import { useEasyView } from '@/components/EasyView';
import { HeaderMe } from '@/components/HeaderMe';
import { markChatSeen } from '@/lib/chatSeen';
import { tabShown } from '@/lib/easyView';
import { useFamily } from '@/store/FamilyStore';
import { colors } from '@/theme';
import type { IconName } from '@/components/ui';
import type { ColorValue } from 'react-native';

const tab = (icon: IconName, iconOn: IconName, size = 23) => ({
  tabBarIcon: ({ focused, color }: { focused: boolean; color: ColorValue }) => <Ionicons name={focused ? iconOn : icon} size={size} color={color as string} />,
});

export default function TabsLayout() {
  const { t } = useTranslation();
  const { on: easy } = useEasyView();
  const { state, me } = useFamily();
  // Easy view shows three tabs (Home, Family, Help). The others stay as routes, so a link or a notification still opens
  // them; switching Easy view off brings every tab back.
  const shown = (name: string) => (tabShown(name, easy) ? {} : { href: null });
  const iconSize = easy ? 30 : 23;
  // Opening the family chat marks its messages seen on this phone (Easy view's "Message the family" count).
  const seen = () => void markChatSeen(state.familyId, me.id, state.chat);
  return (
    <Tabs
      screenOptions={{
        headerStyle: { backgroundColor: colors.bg },
        headerShadowVisible: false,
        headerTitleStyle: { fontWeight: '800', color: colors.ink, fontSize: easy ? 22 : 18 },
        headerRight: () => <HeaderMe />,
        tabBarActiveTintColor: colors.bridge,
        tabBarInactiveTintColor: colors.muted,
        tabBarStyle: { backgroundColor: colors.card, borderTopColor: colors.line, ...(easy ? { minHeight: 72 } : {}) },
        tabBarLabelStyle: { fontWeight: easy ? '800' : '600', fontSize: easy ? 15 : 11, lineHeight: easy ? 19 : 14, flexShrink: 0 },
        sceneStyle: { backgroundColor: colors.bg },
      }}
    >
      <Tabs.Screen name="index" options={{ title: easy ? t('easy:tabs.home') : t('common:tabs.today'), headerTitle: () => <BrandTitle />, ...tab(easy ? 'home-outline' : 'sunny-outline', easy ? 'home' : 'sunny', iconSize) }} />
      <Tabs.Screen name="plan" options={{ title: t('common:tabs.plan'), ...tab('people-outline', 'people'), ...shown('plan') }} />
      <Tabs.Screen
        name="chat"
        options={{ title: easy ? t('easy:tabs.family') : t('common:tabs.chat'), ...tab('chatbubbles-outline', 'chatbubbles', iconSize) }}
        listeners={{ focus: seen, blur: seen }}
      />
      <Tabs.Screen name="coach" options={{ title: t('common:tabs.coach'), ...tab('sparkles-outline', 'sparkles'), ...shown('coach') }} />
      <Tabs.Screen name="tools" options={{ title: t('common:tabs.tools'), ...tab('grid-outline', 'grid'), ...shown('tools') }} />
      <Tabs.Screen name="help" options={{ title: t('easy:tabs.help'), ...tab('medkit-outline', 'medkit', iconSize), ...shown('help') }} />
    </Tabs>
  );
}
