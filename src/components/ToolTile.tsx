import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { ToolDef } from '@/data/tools';
import { colors, radius, space } from '@/theme';

export function ToolTile({ tool, badge }: { tool: ToolDef; badge?: string }) {
  const { t } = useTranslation('tools');
  return (
    <Pressable accessibilityRole="button" onPress={() => router.push(tool.href)} style={({ pressed }) => [styles.tile, { opacity: pressed ? 0.75 : 1 }]}>
      <View style={[styles.icon, { backgroundColor: `${tool.color}1C` }]}>
        <Ionicons name={tool.icon} size={22} color={tool.color} />
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={styles.title}>{t(`items.${tool.key}.title`)}</Text>
        <Text style={styles.blurb}>{t(`items.${tool.key}.blurb`)}</Text>
      </View>
      {badge ? (
        <View style={[styles.badge, { backgroundColor: colors.bridge }]}>
          <Text style={styles.badgeText}>{badge}</Text>
        </View>
      ) : (
        <Ionicons name="chevron-forward" size={18} color={colors.muted} />
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  tile: { flexDirection: 'row', alignItems: 'center', gap: space(3), backgroundColor: colors.card, borderRadius: radius.md, borderWidth: 1, borderColor: colors.line, padding: space(3.5) },
  icon: { width: 44, height: 44, borderRadius: 13, alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 15, fontWeight: '700', color: colors.ink },
  blurb: { fontSize: 13, color: colors.muted },
  badge: { backgroundColor: colors.bridge, borderRadius: 999, paddingHorizontal: 9, paddingVertical: 3 },
  badgeText: { color: '#fff', fontWeight: '800', fontSize: 12 },
});
