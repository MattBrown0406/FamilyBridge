import { useMemo } from 'react';
import { View } from 'react-native';
import { qrRuns } from '@/lib/qr';

/** A scannable QR code for `value`, drawn with Views on a white quiet zone (dark modules stay black for scanners). */
export function QrCode({ value, size = 180, label }: { value: string; size?: number; label?: string }) {
  const qr = useMemo(() => qrRuns(value), [value]);
  const quiet = 4;
  const cell = size / (qr.size + quiet * 2);
  return (
    <View accessibilityRole="image" accessibilityLabel={label} style={{ width: size, height: size, backgroundColor: '#fff', padding: cell * quiet, borderRadius: 8 }}>
      {qr.rows.map((row, y) => (
        <View key={y} style={{ height: cell, flexDirection: 'row' }}>
          {row.map(([x, n]) => (
            <View key={x} style={{ position: 'absolute', left: x * cell, width: n * cell + 0.3, height: cell + 0.3, backgroundColor: '#000' }} />
          ))}
        </View>
      ))}
    </View>
  );
}
