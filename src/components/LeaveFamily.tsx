import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { ConfirmButton } from '@/components/ConfirmButton';
import { isNetworkFailure } from '@/data/familyData';
import { Small } from '@/components/ui';
import { alreadyLeft, leaveFamilyErrorKey } from '@/lib/removeErrors';
import { supabase } from '@/lib/supabase';
import { useFamily } from '@/store/FamilyStore';
import { colors, space } from '@/theme';
import type { Member } from '@/types';

/** Whether `me` is the family's only account: nobody else, still in the family, has one. */
export const onlyAccount = (members: readonly Member[], meId: string): boolean => !members.some((m) => m.id !== meId && !!m.userId && !m.left);

/**
 * Whether this account still holds its member row. false: it doesn't (the row's account was cleared, so the row can no
 * longer be read by it, or it reads as nobody's): they have left. null: couldn't be asked.
 */
async function stillMember(memberId: string, userId: string): Promise<boolean | null> {
  try {
    const { data, error } = await supabase!.from('family_members').select('id').eq('id', memberId).eq('user_id', userId).limit(1);
    if (error || !Array.isArray(data)) return null;
    return data.length > 0;
  } catch {
    return null;
  }
}

/**
 * "Leave this family", for the signed-in member themselves (Family Members). Until now the only ways out were being
 * removed by a parent or partner, or deleting the whole account: someone approved into the wrong family, or who no
 * longer wants to be part of it, had no other way. The server's remove_member already lets a member remove themselves
 * (their row stays as someone who left, with what they added, as when a parent removes them); it refuses the family's
 * last account, which is told to use Delete my account instead. After leaving, the account has no family: the app goes
 * on to the screen where a family is made or joined.
 *
 * A request that went through with its answer lost (the connection dropped on the way back) used to say "Couldn't
 * leave" for good: the second try was refused too ("no such member": the row no longer holds an account), and nothing
 * read the account again until the app was closed and reopened. An answer that doesn't say (no answer at all, or "no
 * such member") is now checked: if this account is no longer on its member row, they have left, and the app goes on.
 */
export function LeaveFamily() {
  const { t } = useTranslation('family');
  const { state, me, mode, refresh } = useFamily();
  const [err, setErr] = useState<string | null>(null);
  const account = me?.userId;
  if (mode !== 'synced' || !supabase || !state.familyId || !account) return null;

  const leave = async () => {
    setErr(null);
    // Known here already: no question to the server, and its own check stands behind this one.
    if (onlyAccount(state.members, me.id)) return setErr(t('leave.lastAccount'));
    let refused: { message?: string } | null = null;
    // No answer at all (the connection, as an error or thrown): whether it went through isn't known.
    let unanswered = false;
    try {
      refused = (await supabase!.rpc('remove_member', { p_member: me.id })).error;
      unanswered = !!refused && isNetworkFailure(refused.message);
    } catch {
      refused = { message: '' };
      unanswered = true;
    }
    // Left already, by a try whose answer never came: the same as leaving now. Asked only when the answer doesn't say;
    // while offline nothing can be asked, and the note below says to check the connection (no offline screen for a tap).
    if (refused && (unanswered || alreadyLeft(refused.message)) && (await stillMember(me.id, account)) === false) refused = null;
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
