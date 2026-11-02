import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';
import { Pressable, Text, View } from 'react-native';
import { usePro } from '@/store/ProStore';
import { colors, radius, space } from '@/theme';

/** A save to the server failed (and was rolled back), or a read did (the caseload may be old): say which. */
export function ProErrorBanner() {
  const { t } = useTranslation();
  const { pro, error, errorKind, clearError } = usePro();
  if (!pro || !error) return null;
  return (
    <View accessibilityRole="alert" style={{ flexDirection: 'row', alignItems: 'center', gap: space(2), backgroundColor: colors.coralSoft, borderRadius: radius.md, padding: space(3) }}>
      <Ionicons name="alert-circle" size={18} color={colors.coral} />
      <Text style={{ flex: 1, color: colors.ink, fontSize: 14 }}>{t(errorKind === 'read' ? 'syncReadError' : 'syncError', { message: error })}</Text>
      <Pressable accessibilityRole="button" accessibilityLabel={t('actions.dismiss')} onPress={clearError} hitSlop={10}>
        <Ionicons name="close" size={18} color={colors.muted} />
      </Pressable>
    </View>
  );
}
