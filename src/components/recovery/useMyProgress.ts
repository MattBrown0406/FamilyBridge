import { dayKey } from '@/lib/dates';
import { milestone } from '@/lib/milestone';
import { daysInRecovery } from '@/lib/recoveryDays';
import { checkInStreak, meetingsThisWeek, moneySummary, myWins, trustSummary } from '@/lib/recoveryProgress';
import { useFamily } from '@/store/FamilyStore';

/**
 * The person in recovery's own progress, from the family's records as this person already sees them (their own days,
 * check-ins, wins and meetings; the Trust Ladder; the family's money rules and their own requests).
 */
export function useMyProgress() {
  const { state, me } = useFamily();
  const now = new Date();
  const today = dayKey(now);
  const days = daysInRecovery(state, now);
  return {
    mine: me.role === 'recovery',
    days,
    year: days === null ? null : milestone(days),
    checkedInToday: state.checkIns.some((c) => c.memberId === me.id && c.day === today),
    streak: checkInStreak(state.checkIns, me.id, today),
    wins: myWins(state.wins, me.id),
    meetings: meetingsThisWeek(state.meetings ?? [], me.id, today),
    trust: trustSummary(state.trustSteps ?? [], days),
    money: moneySummary(state.financeRequests, state.financeRules, me.id),
  };
}
