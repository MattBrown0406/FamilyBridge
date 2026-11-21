import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { Pressable, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { Avatar } from '@/components/ui';
import { useFamily } from '@/store/FamilyStore';
import { colors } from '@/theme';
import { WebSignOut } from '@/components/WebSignOut';

/** Header actions: crisis shortcut + who you're viewing as (tap to switch). */
export function HeaderMe() {
  const { t } = useTranslation();
  const { me } = useFamily();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14, marginRight: 14 }}>
      <Pressable accessibilityRole="button" accessibilityLabel={t('common:header.getHelp')} onPress={() => router.push('/tools/crisis')} hitSlop={8}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: colors.coralSoft, paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999 }}>
          <Ionicons name="medkit" size={14} color={colors.coral} />
          <Text style={{ color: colors.coralDeep, fontWeight: '800', fontSize: 12 }}>{t('common:header.sos')}</Text>
        </View>
      </Pressable>
      <Pressable accessibilityRole="button" accessibilityLabel={t('common:header.viewingAs', { name: me.name })} onPress={() => router.push('/tools/family')} hitSlop={8}>
        <Avatar member={me} size={30} />
      </Pressable>
      <WebSignOut />
    </View>
  );
}
