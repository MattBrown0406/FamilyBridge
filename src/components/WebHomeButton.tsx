import { Ionicons } from '@expo/vector-icons';
import { router, type Href } from 'expo-router';
import { Pressable } from 'react-native';
import { colors } from '@/theme';

/** A page reloaded on the web has nothing behind it to go back to: the same arrow, to home. */
export function WebHomeButton({ label, href }: { label: string; href: Href }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={() => router.replace(href)} hitSlop={10} style={{ paddingHorizontal: 8 }}>
      <Ionicons name="chevron-back" size={24} color={colors.bridgeDeep} />
    </Pressable>
  );
}
