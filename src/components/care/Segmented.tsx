import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { colors, radius } from '@/theme';
import { ChoicePressable } from '@/components/ChoicePressable';

/** Horizontal section switcher; badges show counts that need attention. */
export function Segmented<T extends string>({ options, value, onChange, labels, badges }: {
  options: readonly T[];
  value: T;
  onChange: (v: T) => void;
  labels: Record<T, string>;
  badges?: Partial<Record<T, number>>;
}) {
  return (
    <ScrollView role="tablist" horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.row}>
      {options.map((o) => {
        const on = o === value;
        const b = badges?.[o] ?? 0;
        return (
          <ChoicePressable key={o} accessibilityRole="tab" aria-selected={on} onPress={() => onChange(o)} style={[styles.seg, on && styles.segOn, on && { backgroundColor: colors.bridgeDeep, borderColor: colors.bridgeDeep }]}>
            <Text style={[styles.text, on && styles.textOn]}>{labels[o]}</Text>
            {b > 0 ? (
              <View style={[styles.badge, on && { backgroundColor: '#fff' }]}>
                <Text style={[styles.badgeText, on && { color: colors.bridgeDeep }]}>{b}</Text>
              </View>
            ) : null}
          </ChoicePressable>
        );
      })}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  row: { gap: 6, paddingVertical: 2 },
  seg: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 14, paddingVertical: 8, borderRadius: radius.pill, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.line },
  segOn: { backgroundColor: colors.bridgeDeep, borderColor: colors.bridgeDeep },
  text: { fontWeight: '700', color: colors.ink, fontSize: 13 },
  textOn: { color: '#fff' },
  badge: { minWidth: 18, minHeight: 18, borderRadius: 9, backgroundColor: colors.coralDeep, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 5 },
  badgeText: { color: '#fff', fontSize: 11, fontWeight: '800' },
});
