import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Pressable, Text, View } from 'react-native';
import { Card, Pill, Row, Section, Small } from '@/components/ui';
import { fmtWhen } from '@/lib/dates';
import { orgName } from '@/lib/orgName';
import { isLinkLive } from '@/store/careMap';
import { useFamily } from '@/store/FamilyStore';
import { useCare } from '@/store/useCare';
import { colors, space } from '@/theme';
import type { CareTask, FamilyCare } from '@/types';

/**
 * What the family's care team has for this person now: the live links, the newest message from staff newer than this
 * person's own last message to that practice, the next session and this person's open tasks. Today shows the message and
 * the tasks as rows ("Also today"); this card shows them all.
 */
export function careNews(care: FamilyCare, meId: string, canToggleTask: (x: CareTask) => boolean, now = Date.now()) {
  const links = care.links.filter((l) => isLinkLive(l));
  // Only the practices this family still works with: a handed-off, disconnected or expired (SOS) practice's sessions,
  // tasks and messages stay in care for their own screens, but never title, fill or count this card.
  const liveOrgs = new Set(links.map((l) => l.orgId));
  // A 24-hour SOS link is a conversation: the practice's screen has no tasks or sessions for it, so none are counted
  // (older ones, from care that ended before this session, would point to a tab that isn't there).
  const ongoingOrgs = new Set(links.filter((l) => l.kind !== 'crisis').map((l) => l.orgId));
  const sessions = care.sessions.filter((s) => ongoingOrgs.has(s.orgId));
  const tasks = care.tasks.filter((x) => ongoingOrgs.has(x.orgId));
  const messages = care.messages.filter((m) => liveOrgs.has(m.orgId));
  const next = sessions.filter((s) => s.status === 'upcoming' && new Date(s.at).getTime() > now).sort((a, b) => a.at.localeCompare(b.at))[0];
  const myTasks = tasks.filter((x) => !x.doneAt && canToggleTask(x));
  // A practice's message is new when it's newer than this person's own last message to that practice (a reply to
  // practice A says nothing about practice B's); the newest such message across practices is shown.
  const lastMine = new Map<string, string>();
  for (const m of messages) if (m.senderMemberId === meId && m.at > (lastMine.get(m.orgId) ?? '')) lastMine.set(m.orgId, m.at);
  const fresh = messages.filter((m) => m.senderStaffId && m.at > (lastMine.get(m.orgId) ?? '')).sort((a, b) => b.at.localeCompare(a.at))[0];
  return { links, next, myTasks, fresh };
}

/** Home's card for the practices a family works with now: the newest message, the next session and open tasks. */
export function CareTeamCard() {
  const { t } = useTranslation('careTeam');
  const { me } = useFamily();
  const { care, canToggleTask } = useCare();
  const { links, next, myTasks, fresh } = careNews(care, me.id, canToggleTask);
  if (!links.length) return null;
  const org = care.orgs.find((o) => o.id === (fresh?.orgId ?? links[0].orgId));
  const staff = (id?: string) => care.staff.find((s) => s.id === id)?.name ?? orgName(org);
  return (
    <Section title={t('todayTitle')}>
      <Pressable accessibilityRole="button" onPress={() => router.push(links.length === 1 ? { pathname: '/tools/professional/[orgId]', params: { orgId: links[0].orgId, ...(!fresh && myTasks.length ? { tab: 'tasks' } : {}) } } : '/tools/professionals')}>
        <Card style={{ gap: space(2.5) }}>
          <Row>
            <Ionicons name="briefcase" size={18} color={colors.bridgeDeep} />
            <Text style={{ flex: 1, fontWeight: '800', color: colors.ink }}>{links.length === 1 ? orgName(org) : t('practicesCount', { count: links.length })}</Text>
            <Ionicons name="chevron-forward" size={16} color={colors.muted} />
          </Row>
          {fresh ? (
            <View style={{ backgroundColor: colors.bridgeSoft, borderRadius: 12, padding: space(3), gap: 2 }}>
              <Small style={{ fontWeight: '700', color: colors.bridgeDeep }}>{t('newFrom', { name: staff(fresh.senderStaffId) })}</Small>
              <Small numberOfLines={2} style={{ color: colors.ink }}>{fresh.text}</Small>
            </View>
          ) : null}
          <Row style={{ flexWrap: 'wrap', gap: 6 }}>
            {next ? <Pill text={t('nextSession', { when: fmtWhen(next.at) })} icon="calendar" color={colors.bridge} /> : null}
            {myTasks.length ? <Pill text={t('yourTasks', { count: myTasks.length })} icon="checkbox" color={colors.sunrise} /> : null}
          </Row>
        </Card>
      </Pressable>
    </Section>
  );
}
