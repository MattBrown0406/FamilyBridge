import { receiptState } from '@/lib/moneyTypes';
import type { FinanceRequest, Member } from '@/types';

export function moneyTimeline(r: FinanceRequest, voters: Member[], requireReceipt: boolean, blocker?: FinanceRequest) {
  const events: { key: string; at?: string; person?: string; note?: string }[] = [];
  const add = (key: string, at?: string, person?: string, note?: string) => events.push({ key, at, person, note });
  add('asked', r.createdAt, r.requesterId);
  if (r.loggedBy && r.loggedBy !== r.requesterId) add('logged', r.createdAt, r.loggedBy);
  if (r.proofPath) add('bill', r.createdAt);
  if (r.proofCheck) add('bill_' + r.proofCheck.verdict, r.proofCheck.checkedAt);
  for (const [id, vote] of Object.entries(r.votes)) if (vote === 'yes' || vote === 'no') add(vote, undefined, id);
  if (r.status !== 'pending') add(r.status, r.decidedAt);
  if (r.receiptPath) add('sent');
  const checks = r.receiptChecks?.length ? [...r.receiptChecks] : [];
  if (r.receiptCheck && !checks.some((c) => c.checkedAt === r.receiptCheck?.checkedAt && c.path === r.receiptCheck?.path && c.verdict === r.receiptCheck?.verdict)) checks.push(r.receiptCheck);
  for (const c of checks) add('receipt_' + c.verdict, c.checkedAt);
  if (r.receiptRetakeAt) add('retake', r.receiptRetakeAt, r.receiptRetakeBy);
  if (r.receiptAcceptedAt) add('accepted', r.receiptAcceptedAt, r.receiptAcceptedBy);
  else if (r.receiptConfirmed && !r.receiptWaivedAt) add('confirmed');
  if (r.receiptWaivedAt) add('unlocked', r.receiptWaivedAt, r.receiptWaivedBy, r.receiptWaiveNote);

  const eligible = voters.filter((v) => v.id !== r.requesterId);
  const pending = eligible.filter((v) => !r.votes[v.id]);
  const receipt = receiptState(r);
  const next = r.status === 'pending'
    ? blocker ? 'blocker' : !eligible.length ? 'invite' : pending.length ? 'vote' : 'decision'
    : r.status !== 'approved' || !requireReceipt || r.receiptConfirmed ? 'done'
    : receipt === 'retake' ? 'replace' : receipt === 'owed' ? 'upload' : receipt === 'checking' ? 'checking'
    : ['looks_ok_parent', 'needs_look', 'not_checked'].includes(receipt) ? 'review' : 'done';
  const people = next === 'blocker' && blocker
    ? ['retake', 'owed'].includes(receiptState(blocker)) ? [blocker.requesterId] : voters.filter((m) => m.id !== blocker.requesterId).map((m) => m.id)
    : next === 'vote' ? pending.map((m) => m.id) : next === 'review' ? eligible.map((m) => m.id)
    : next === 'upload' || next === 'replace' ? [r.requesterId] : [];
  return { events, next, people };
}
