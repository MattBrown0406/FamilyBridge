import { useTranslation } from 'react-i18next';
import { careNews } from '@/components/care/CareTeamCard';
import type { TodayTodo } from '@/components/today/TodayFocus';
import { familyPendingHandoffs } from '@/lib/handoffs';
import { orgName } from '@/lib/orgName';
import { canManageFamily } from '@/lib/scores';
import { useFamily } from '@/store/FamilyStore';
import { useCare } from '@/store/useCare';
import { colors } from '@/theme';

/**
 * The care team's part of Today (7.0): a practice's recommended next step (handoff or invitation) waiting for a parent
 * or partner, the newest message from the care team, and this person's open tasks. Each is a to-do, so it can be the one
 * next step or a row in "Also today", instead of a card of its own. Our Professionals (Life) has the rest.
 */
export function useCareTodos(): TodayTodo[] {
  const { t } = useTranslation('careTeam');
  const { t: tn } = useTranslation('nextStep');
  const { state, me, mode } = useFamily();
  const { care, canToggleTask } = useCare();
  const out: TodayTodo[] = [];
  const decides = canManageFamily(me, state.members, mode === 'demo');
  for (const h of familyPendingHandoffs(state.care?.handoffs, state.care?.links)) {
    const invite = h.kind === 'invite';
    out.push({
      key: `handoff-${h.id}`,
      // Only a parent or partner decides: for anyone else it's news, low on the list.
      kind: decides ? 'handoff' : 'handoffInfo',
      icon: 'swap-horizontal',
      color: colors.bridgeDeep,
      title: invite ? t('invite.title', { org: h.toOrgName }) : t('handoff.title', { from: h.fromOrgName, to: h.toOrgName }),
      sub: decides ? t('handoff.reviewCta') : t('handoff.waitingParent'),
      href: '/tools/professionals',
    });
  }
  const { links, myTasks, fresh } = careNews(care, me.id, canToggleTask);
  if (!links.length) return out;
  const one = links.length === 1 ? links[0].orgId : null;
  if (fresh) {
    const org = care.orgs.find((o) => o.id === fresh.orgId);
    const name = care.staff.find((s) => s.id === fresh.senderStaffId)?.name ?? orgName(org);
    out.push({
      key: `care-msg-${fresh.id}`,
      kind: 'careMessage',
      icon: 'briefcase',
      color: colors.bridgeDeep,
      title: tn('steps.careMessage.title', { name }),
      sub: fresh.text,
      href: { pathname: '/tools/professional/[orgId]', params: { orgId: fresh.orgId } },
    });
  }
  if (myTasks.length) {
    const orgs = new Set(myTasks.map((x) => x.orgId));
    const only = orgs.size === 1 ? [...orgs][0] : one;
    out.push({
      key: 'care-tasks',
      kind: 'careTask',
      icon: 'checkbox',
      color: colors.sunrise,
      title: tn('steps.careTask.title', { count: myTasks.length }),
      sub: myTasks[0].title,
      href: only ? { pathname: '/tools/professional/[orgId]', params: { orgId: only, tab: 'tasks' } } : '/tools/professionals',
    });
  }
  return out;
}
