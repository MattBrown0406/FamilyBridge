import { PlanNotices } from '@/components/care/FamilyPlan';
import { InterventionGroups } from '@/components/pro/InterventionGroups';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Pressable, View } from 'react-native';
import { STATUS_COLOR } from '@/components/care/StatusPill';
import { Body, Card, Empty, Pill, Row, Screen, Small } from '@/components/ui';
import { relTime } from '@/lib/dates';
import { serverNowMs } from '@/lib/serverClock';
import { usePro } from '@/store/ProStore';
import { useCaseload } from '@/store/useCaseload';
import { colors, space } from '@/theme';
import { ProErrorBanner } from '@/components/pro/ProErrorBanner';
import { isFormerStaff } from '@/store/careMap';
import { ProNotLoaded } from '@/components/pro/ProNotLoaded';
import { DirectoryRequests } from '@/components/pro/DirectoryRequests';

export default function Inbox() {
  const { t } = useTranslation('pro');
  const { rows } = useCaseload();
  const { pro, staffName } = usePro();
  const threads = rows
    .filter((r) => r.messages.length)
    .map((r) => ({ r, last: [...r.messages].sort((a, b) => b.at.localeCompare(a.at))[0] }))
    .sort((a, b) => (a.r.awaitingSince ?? Infinity) - (b.r.awaitingSince ?? Infinity) || b.last.at.localeCompare(a.last.at));

  // Message times are the server's: "5 min ago" and the waiting hours are counted on its clock (serverClock.ts).
  const serverNow = new Date(serverNowMs());
  // Not read yet (or the first read failed): not "no messages".
  if (!pro) return <ProNotLoaded />;
  return (
    <Screen>
      <ProErrorBanner />
      {/* Families who found the practice in "Find a professional" and asked for help (they aren't connected yet). */}
      <DirectoryRequests />
      <InterventionGroups />
      {pro.org?.id && pro.meId && <PlanNotices key={pro.org.id + pro.meId} org={pro.org.id} />}
      {threads.length === 0 ? <Empty icon="mail-outline" title={t('inboxEmptyTitle')} body={t('inboxEmptyBody')} /> : null}
      {threads.map(({ r, last }) => {
        const waiting = r.awaitingSince !== null;
        const hours = waiting ? Math.floor((serverNow.getTime() - (r.awaitingSince as number)) / 3600e3) : 0;
        const who = last.senderStaffId
          ? last.senderStaffId === pro?.meId
            ? t('common:you')
            : isFormerStaff(last.senderStaffId)
              ? t('common:formerStaff')
              : staffName(last.senderStaffId)
          : r.c.family.members.find((m) => m.id === last.senderMemberId)?.name ?? '';
        return (
          <Pressable accessibilityRole="button" key={r.c.link.id} onPress={() => router.push({ pathname: '/pro/family/[id]', params: { id: r.c.link.familyId, tab: 'messages' } })}>
            <Card style={{ flexDirection: 'row', gap: space(3), alignItems: 'flex-start', borderColor: waiting ? colors.sunrise : colors.line }}>
              <View style={{ width: 10, height: 10, borderRadius: 5, marginTop: 7, backgroundColor: STATUS_COLOR[r.status] }} />
              <View style={{ flex: 1, gap: 4 }}>
                <Row style={{ justifyContent: 'space-between' }}>
                  <Body style={{ fontWeight: '800', flex: 1 }}>{r.c.family.familyName}</Body>
                  <Small>{relTime(last.at, serverNow)}</Small>
                </Row>
                <Small numberOfLines={2} style={{ color: colors.ink }}>
                  {who}: {last.text}
                </Small>
                {waiting ? <Pill text={t('waitingHours', { count: hours })} color={hours >= 24 ? colors.coral : colors.sunrise} icon="mail-unread" /> : null}
              </View>
              <Ionicons name="chevron-forward" size={18} color={colors.muted} />
            </Card>
          </Pressable>
        );
      })}
    </Screen>
  );
}
