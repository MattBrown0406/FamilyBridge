import { createElement } from 'react';
import { View } from 'react-native';
import { colors, radius } from '@/theme';

const pad = (n: number) => String(n).padStart(2, '0');
const toLocalInput = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;

/** Web: the browser's own date/time picker. */
export function DateTimeField({ value, onChange, minimumDate }: { value: Date; onChange: (d: Date) => void; minimumDate?: Date }) {
  return (
    <View>
      {createElement('input', {
        type: 'datetime-local',
        value: toLocalInput(value),
        min: minimumDate ? toLocalInput(minimumDate) : undefined,
        step: 300,
        onChange: (e: { target: { value: string } }) => {
          const d = new Date(e.target.value);
          if (!Number.isNaN(d.getTime())) onChange(d);
        },
        style: {
          fontSize: 16,
          fontFamily: 'system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif',
          fontWeight: 600,
          color: colors.ink,
          backgroundColor: colors.card,
          border: `1px solid ${colors.line}`,
          borderRadius: radius.sm,
          padding: '11px 12px',
          width: '100%',
          boxSizing: 'border-box',
          colorScheme: 'light',
        },
      })}
    </View>
  );
}
