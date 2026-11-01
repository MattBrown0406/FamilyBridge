import type { AdminMember } from '@/lib/adminApi';

/**
 * A family's members for the admin family page: the ones in the family now, and the ones who were removed (their row
 * stays, with left_at set and no account). Former members are newest-removed first and get no actions.
 */
export function splitMembers(members: AdminMember[]): { current: AdminMember[]; former: AdminMember[] } {
  const current = members.filter((m) => !m.leftAt);
  const former = members.filter((m) => !!m.leftAt).sort((a, b) => (b.leftAt ?? '').localeCompare(a.leftAt ?? ''));
  return { current, former };
}
