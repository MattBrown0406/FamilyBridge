import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { ConfirmButton } from '@/components/ConfirmButton';
import { Small } from '@/components/ui';
import { leaveFamilyErrorKey } from '@/lib/removeErrors';
import { supabase } from '@/lib/supabase';
import { useFamily } from '@/store/FamilyStore';
import { colors, space } from '@/theme';
import type { Member } from '@/types';

/** Whether `me` is the family's only account: nobody else, still in the family, has one. */
export const onlyAccount = (members: readonly Member[], meId: string): boolean => !members.some((m) => m.id !== meId && !!m.userId && !m.left);

/**
 * "Leave this family", for the signed-in member themselves (Family Members). Until now the only ways out were being
 * removed by a parent or partner, or deleting the whole account: someone approved into the wrong family, or who no
 * longer wants to be part of it, had no other way. The server's remove_member already lets a member remove themselves
 * (their row stays as someone who left, with what they added, as when a parent removes them); it refuses the family's
 * last account, which is told to use Delete my account instead. After leaving, the account has no family: the app goes
 * on to the screen where a family is made or joined.
 */
export function LeaveFamily() {
  const { t } = useTranslation('family');
  const { state, me, mode, refresh } = useFamily();
  const [err, setErr] = useState<string | null>(null);
  if (mode !== 'synced' || !supabase || !state.familyId || !me?.userId) return null;

  const leave = async () => {
    setErr(null);
    // Known here already: no question to the server, and its own check stands behind this one.
    if (onlyAccount(state.members, me.id)) return setErr(t('leave.lastAccount'));
    let refused: { message?: string } | null = null;
    try {
      refused = (await supabase!.rpc('remove_member', { p_member: me.id })).error;
    } catch {
      refused = { message: '' };
    }
    if (refused) return setErr(t(leaveFamilyErrorKey(refused.message)));
    // The read finds no family for this account now, and the app goes on to onboarding (offline: the offline screen,
    // and its Retry does the same).
    await refresh().catch(() => {});
  };

  return (
    <View style={{ gap: space(1.5) }}>
      <ConfirmButton icon="exit-outline" title={t('leave.button')} message={t('leave.confirm', { family: state.familyName })} confirmTitle={t('leave.button')} onConfirm={leave} />
      {err ? <Small style={{ color: colors.coralDeep }}>{err}</Small> : null}
    </View>
  );
}
