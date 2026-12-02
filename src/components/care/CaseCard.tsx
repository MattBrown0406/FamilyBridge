import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { STATUS_COLOR } from '@/components/care/StatusPill';
import { Avatar, Pill, Row, Small, TextCol } from '@/components/ui';
import { fmtWhen } from '@/lib/dates';
import { serverNowMs } from '@/lib/serverClock';
import { usePro } from '@/store/ProStore';
import type { CaseRow } from '@/store/useCaseload';
import { colors, radius, space } from '@/theme';
import { signalText } from '@/components/care/signalText';

export function CaseCard({ row }: { row: CaseRow }) {
  const { t } = useTranslation('pro');
  const { staffName } = usePro();
  const top = row.signals.filter((s) => s.level !== 'info').slice(0, 2);
  const more = row.signals.filter((s) => s.level !== 'info').length - top.length;
  const lead = staffName(row.c.link.leadStaffId);
  const waitingH = row.awaitingSince ? Math.floor((serverNowMs() - row.awaitingSince) / 3600e3) : null;
  return (
    <Pressable accessibilityRole="button" onPress={() => router.push({ pathname: '/pro/family/[id]', params: { id: row.c.link.familyId } })} style={({ pressed }) => [styles.card, { opacity: pressed ? 0.85 : 1 }]}>
      <View style={[styles.stripe, { backgroundColor: STATUS_COLOR[row.status] }]} />
      <View style={{ flex: 1, padding: space(4), gap: space(2) }}>
        {/* Wraps: on a narrow phone the tags go under the family's name instead of squeezing it to a letter a line. */}
        <Row wrap style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
          <TextCol>
            <Text style={styles.name}>{row.c.family.familyName}</Text>
            <Small>
              {!row.lovedOne ? t('noLovedOne') : row.daysSober === null ? row.lovedOne.name : t('lovedOneDays', { name: row.lovedOne.name, count: row.daysSober })}
            </Small>
          </TextCol>
          <View style={{ alignItems: 'flex-end', gap: 4, maxWidth: '100%' }}>
            {row.c.link.kind === 'crisis' && row.c.link.expiresAt ? (
              <Pill text={t('crisisPill', { count: Math.max(1, Math.ceil((new Date(row.c.link.expiresAt).getTime() - serverNowMs()) / 3600e3)) })} color={colors.coral} icon="time" />
            ) : null}
            {waitingH !== null ? <Pill text={t('waitingHours', { count: waitingH })} color={waitingH >= 24 ? colors.coral : colors.sunrise} icon="mail-unread" /> : null}
          </View>
        </Row>
        {top.length ? (
          <View style={{ gap: 4 }}>
            {top.map((s) => (
              <Row key={s.key} style={{ gap: 6 }}>
                <Ionicons name={s.level === 'high' ? 'alert-circle' : 'ellipse'} size={s.level === 'high' ? 15 : 8} color={s.level === 'high' ? colors.coral : colors.sunrise} />
                <Small style={{ flex: 1, color: colors.ink }}>{signalText(t, s)}</Small>
              </Row>
            ))}
            {more > 0 ? <Small>{t('moreSignals', { count: more })}</Small> : null}
          </View>
        ) : (
          <Row style={{ gap: 6 }}>
            {Object.values(row.c.link.scopes).some(Boolean) ? (
              <>
                <Ionicons name="checkmark-circle" size={15} color={colors.sage} />
                <Small style={{ color: colors.ink }}>{t('onTrackLine')}</Small>
              </>
            ) : (
              <>
                <Ionicons name="eye-off" size={15} color={colors.muted} />
                <Small style={{ color: colors.ink }}>{t('nothingSharedLine')}</Small>
              </>
            )}
          </Row>
        )}
        <Row style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 }}>
          <Row style={{ gap: 6, flexShrink: 1 }}>
            {lead ? <Avatar member={{ id: 'lead', name: lead, role: 'professional', relation: '', color: colors.bridgeDeep }} size={20} /> : null}
            <Small style={{ flexShrink: 1 }}>{row.nextSession ? t('nextSessionShort', { when: fmtWhen(row.nextSession.at) }) : t('noSession')}</Small>
          </Row>
          {row.overdue ? <Pill text={t('overdueTasks', { count: row.overdue })} color={colors.coral} icon="time" /> : null}
        </Row>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: { flexDirection: 'row', backgroundColor: colors.card, borderRadius: radius.md, borderWidth: 1, borderColor: colors.line, overflow: 'hidden' },
  stripe: { width: 5 },
  name: { fontSize: 17, fontWeight: '800', color: colors.ink },
});
