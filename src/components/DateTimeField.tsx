import DateTimePicker, { DateTimePickerAndroid, type DateTimePickerEvent } from '@react-native-community/datetimepicker';
import { Ionicons } from '@expo/vector-icons';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { fmtDay, fmtTime, dayKey } from '@/lib/dates';
import { colors, radius } from '@/theme';

/** Native date + time picker (iOS compact, Android dialogs). The web version lives in DateTimeField.web.tsx. */
export function DateTimeField({ value, onChange, minimumDate, label }: { value: Date; onChange: (d: Date) => void; minimumDate?: Date; label?: string }) {
  if (Platform.OS === 'ios') {
    return (
      <View style={styles.iosRow}>
        <DateTimePicker accessibilityLabel={label} value={value} mode="datetime" display="compact" minimumDate={minimumDate} minuteInterval={5} onChange={(_e: DateTimePickerEvent, d?: Date) => d && onChange(d)} />
      </View>
    );
  }
  // Android: pick the date, then the time, in the system dialogs.
  const open = (mode: 'date' | 'time') =>
    DateTimePickerAndroid.open({
      value,
      mode,
      is24Hour: false,
      minimumDate: mode === 'date' ? minimumDate : undefined,
      onChange: (e: DateTimePickerEvent, d?: Date) => {
        if (e.type !== 'set' || !d) return;
        const next = new Date(value);
        if (mode === 'date') next.setFullYear(d.getFullYear(), d.getMonth(), d.getDate());
        else next.setHours(d.getHours(), d.getMinutes(), 0, 0);
        onChange(next);
      },
    });
  return (
    <View style={styles.row}>
      <Pressable accessibilityRole="button" accessibilityLabel={label ? `${label}: ${fmtDay(dayKey(value))}` : undefined} onPress={() => open('date')} style={styles.field}>
        <Ionicons name="calendar-outline" size={18} color={colors.bridge} />
        <Text style={styles.text}>{fmtDay(dayKey(value))}</Text>
      </Pressable>
      <Pressable accessibilityRole="button" accessibilityLabel={label ? `${label}: ${fmtTime(value.toISOString())}` : undefined} onPress={() => open('time')} style={styles.field}>
        <Ionicons name="time-outline" size={18} color={colors.bridge} />
        <Text style={styles.text}>{fmtTime(value.toISOString())}</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  iosRow: { alignItems: 'flex-start' },
  row: { flexDirection: 'row', gap: 10, flexWrap: 'wrap' },
  field: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.line, borderRadius: radius.sm, paddingHorizontal: 14, paddingVertical: 12, flexGrow: 1 },
  text: { fontSize: 15, fontWeight: '600', color: colors.ink },
});
