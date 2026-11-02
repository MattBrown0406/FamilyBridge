import { createElement } from 'react';
import { View } from 'react-native';
import { colors, radius } from '@/theme';

const pad = (n: number) => String(n).padStart(2, '0');
// The year is padded to 4 digits: while a year is being typed the browser can report one like 2, and "2-11-01T…" is
// not a valid value, so the field would blank.
const toLocalInput = (d: Date) => `${String(d.getFullYear()).padStart(4, '0')}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;

const STEP_MS = 5 * 60_000;
/**
 * The browser counts the 5-minute steps from `min`: a min of "now" (say 6:03) makes 6:08, 6:13… the only valid
 * times, and a value on the hour a step mismatch. Rounded up to a 5-minute boundary, the steps fall on :00, :05…
 */
export const stepMin = (d: Date) => new Date(Math.ceil(d.getTime() / STEP_MS) * STEP_MS);

/** Web: the browser's own date/time picker. `label` names the input for screen readers (the visible label sits apart). */
export function DateTimeField({ value, onChange, minimumDate, label }: { value: Date; onChange: (d: Date) => void; minimumDate?: Date; label?: string }) {
  return (
    <View>
      {createElement('input', {
        type: 'datetime-local',
        'aria-label': label,
        value: toLocalInput(value),
        min: minimumDate ? toLocalInput(stepMin(minimumDate)) : undefined,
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
