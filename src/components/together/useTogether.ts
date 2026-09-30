import { useTranslation } from 'react-i18next';
import { recoveryMember } from '@/lib/scores';
import { analyzeRound, currentRound, familyMap, type AlignmentResult } from '@/lib/together';
import { useFamily } from '@/store/FamilyStore';

/** What every Together screen needs: who the loved one is, whether I'm a helper, and the family's alignment. */
export function useTogether() {
  const { t } = useTranslation('together');
  const { state, me, mode } = useFamily();
  const demo = mode === 'demo';
  const loved = recoveryMember(state);
  const lovedName = loved?.name?.split(' ')[0] || t('lovedOne');
  const helper = me.role !== 'recovery' && me.role !== 'professional';
  const rounds = familyMap(state, demo);
  const round = currentRound();
  const thisMonth = rounds.find((r) => r.round === round);
  const lastMonth = rounds.find((r) => r.round < round);
  const current: AlignmentResult | null = analyzeRound(thisMonth, state.stage);
  const previous: AlignmentResult | null = analyzeRound(lastMonth, state.stage);
  return { demo, loved, lovedName, helper, rounds, round, current, previous };
}
