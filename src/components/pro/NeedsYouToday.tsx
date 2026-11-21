import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Pressable, View } from 'react-native';
import { Body, Card, Row, Small } from '@/components/ui';
import { releaseStatus } from '@/lib/chatRelease';
import { serverNowMs } from '@/lib/serverClock';
import type { CaseRow } from '@/store/useCaseload';
import { colors, space } from '@/theme';
import type { ProState } from '@/types';

export type TodayReason = 'reply' | 'session' | 'test' | 'appointment' | 'task' | 'release';
const ORDER: TodayReason[] = ['reply', 'session', 'test', 'appointment', 'task', 'release'];
const DAY = 864e5;
const ALARMING = new Set(['positive', 'missed', 'refused', 'dilute']);

/**
 * The families this professional is responsible for that need them today, and why: the same rules as the morning
 * summary (pro_digest_items), so the push's count and this list agree. A family message from the last week still
 * waiting for a reply, a session within a day, a positive, missed, refused or dilute drug test or a missed
 * appointment in the last two days (only what the practice can see reaches the app), an overdue task, and on a
 * family the practice pays for, someone who hasn't answered its release yet. Families with nobody responsible count
 * for the practice owner. (The red and yellow tiles below still rank every family by all its signals.)
 */
export function needsToday(rows: CaseRow[], pro: Pick<ProState, 'meId' | 'staff'>, now = serverNowMs()): { row: CaseRow; reasons: TodayReason[] }[] {
  // Active and still with an account (a deleted account leaves its staff row active, with no user): as the morning
  // summary counts them. The demo has no accounts at all, so there everyone active counts.
  const accounts = pro.staff.some((s) => !!s.userId);
  const active = pro.staff.filter((s) => s.status === 'active' && (!!s.userId || !accounts));
  const owner = active.find((s) => s.id === pro.meId)?.role === 'owner';
  const mine = (r: CaseRow) => {
    const lead = r.c.link.leadStaffId;
    if (lead && active.some((s) => s.id === lead)) return lead === pro.meId;
    return owner || active.length === 1;
  };
  return rows
    .filter(mine)
    .map((row) => {
      const reasons = new Set<TodayReason>();
      const f = row.c.family;
      if (row.awaitingSince && row.messages.some((m) => !!m.senderMemberId && now - Date.parse(m.at) < 7 * DAY)) reasons.add('reply');
      const next = row.nextSession ? Date.parse(row.nextSession.at) : NaN;
      if (next >= now && next - now < DAY) reasons.add('session');
      const twoDaysAgo = new Date(now - 2 * DAY).toISOString().slice(0, 10);
      if ((f.drugTests ?? []).some((d) => ALARMING.has(d.result) && d.day >= twoDaysAgo)) reasons.add('test');
      if ((f.appointments ?? []).some((a) => a.status === 'missed' && now - Date.parse(a.at) < 2 * DAY)) reasons.add('appointment');
      if (row.overdue > 0) reasons.add('task');
      if (row.c.link.licensed && releaseStatus(f.members, f.chatReleases, row.c.link.orgId).waiting.length > 0) reasons.add('release');
      return { row, reasons: ORDER.filter((x) => reasons.has(x)) };
    })
    .filter((x) => x.reasons.length > 0)
    .sort((a, b) => ORDER.indexOf(a.reasons[0]) - ORDER.indexOf(b.reasons[0]));
}

export function NeedsYouToday({ rows, pro }: { rows: CaseRow[]; pro: Pick<ProState, 'meId' | 'staff'> }) {
  const { t } = useTranslation('pro');
  const today = needsToday(rows, pro);
  if (!today.length) return null;
  return (
    <Card style={{ gap: space(2) }}>
      <Row>
        <Ionicons name="sunny" size={18} color={colors.sunrise} />
        <Body style={{ flex: 1, fontWeight: '800' }}>{t('today.title', { count: today.length })}</Body>
      </Row>
      {today.slice(0, 6).map(({ row, reasons }) => (
        <Pressable
          key={row.c.link.id}
          accessibilityRole="button"
          onPress={() => router.push({ pathname: '/pro/family/[id]', params: { id: row.c.link.familyId } })}
        >
          <Row style={{ alignItems: 'flex-start' }}>
            <View style={{ flex: 1, gap: 2 }}>
              <Small style={{ color: colors.ink, fontWeight: '700' }}>{row.c.family.familyName}</Small>
              <Small>{reasons.map((r) => t(`today.${r}`)).join(' · ')}</Small>
            </View>
            <Ionicons name="chevron-forward" size={16} color={colors.muted} />
          </Row>
        </Pressable>
      ))}
      {today.length > 6 ? <Small>{t('today.more', { count: today.length - 6 })}</Small> : null}
    </Card>
  );
}
