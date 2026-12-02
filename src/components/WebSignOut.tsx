import { Ionicons } from '@expo/vector-icons';
import { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Platform, Pressable, Text, useWindowDimensions } from 'react-native';
import { confirmSignOut } from '@/components/signOutGuard';
import { useFamily } from '@/store/FamilyStore';
import { colors } from '@/theme';

/**
 * The web app's Sign out, in the top bar (Matt, November 20): on a shared or work computer people look for it there, not
 * at the bottom of Family Members or the Practice tab. Web only (the phone app keeps it in those screens), signed-in
 * accounts only (the demos have their own way out). Narrow windows show just the icon.
 */
export function WebSignOut() {
  const { t } = useTranslation('common');
  const { mode, signOut, waitingToSend } = useFamily();
  const { width } = useWindowDimensions();
  const busy = useRef(false);
  if (Platform.OS !== 'web' || process.env.EXPO_PUBLIC_DEMO_SITE === '1') return null;
  if (mode !== 'synced' && mode !== 'pro') return null;
  const wide = width >= 520;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t('header.signOut')}
      onPress={() => {
        if (busy.current) return;
        busy.current = true;
        // Edits made offline that haven't been sent would be lost: ask first (confirmSignOut).
        // Signing out also removes this account's private data from this browser (forget), as a shared computer needs.
        void confirmSignOut(waitingToSend)
          .then((go) => (go ? signOut({ forget: true }) : undefined))
          .finally(() => {
            busy.current = false;
          });
      }}
      hitSlop={8}
      style={(state) => ({
        flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: wide ? 10 : 6, paddingVertical: 5, borderRadius: 999,
        borderWidth: 1, borderColor: colors.line,
        // react-native-web adds `hovered` to the press state.
        backgroundColor: (state as { hovered?: boolean }).hovered || state.pressed ? colors.bridgeSoft : colors.card,
      })}
    >
      <Ionicons name="log-out-outline" size={16} color={colors.ink} />
      {wide ? <Text style={{ color: colors.ink, fontWeight: '700', fontSize: 13 }}>{t('header.signOut')}</Text> : null}
    </Pressable>
  );
}
