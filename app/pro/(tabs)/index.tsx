import { PracticeBrief } from '@/components/care/Preparation';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { CaseCard } from '@/components/care/CaseCard';
import { STATUS_COLOR } from '@/components/care/StatusPill';
import { Card, Chips, Empty, Row, Screen, Small } from '@/components/ui';
import type { CaseStatus } from '@/lib/signals';
import { NeedsYouToday } from '@/components/pro/NeedsYouToday';
import { PracticePlanNotices } from '@/components/plan/PlanNotices';
import { ProErrorBanner } from '@/components/pro/ProErrorBanner';
import { usePro } from '@/store/ProStore';
import { useCaseload } from '@/store/useCaseload';
import { colors, radius, space, textColor } from '@/theme';

const WHO = ['mine', 'all'] as const;

export default function Caseload() {
  const { t } = useTranslation('pro');
  const { pro, me, loading, error } = usePro();
  const { rows, counts, awaiting, overdue } = useCaseload();
  const [filter, setFilter] = useState<CaseStatus | null>(null);
  const [who, setWho] = useState<(typeof WHO)[number]>('all');

  if (!pro) {
    return (
      <Screen>
        {loading ? <ActivityIndicator color={colors.bridge} /> : <Small>{error ?? t('loading')}</Small>}
      </Screen>
    );
  }
  const hour = new Date().getHours();
  const greeting = t(hour < 12 ? 'greeting.morning' : hour < 17 ? 'greeting.afternoon' : 'greeting.evening', { name: me?.name.split(' ').find((word) => word && !word.endsWith('.') && !/^(dr|dra|mr|mrs|ms|sr|sra)$/i.test(word)) ?? me?.name ?? '' });
  // Tiles count the families in the current view (All / Mine), so tapping one lists exactly that many.
  const mine = rows.filter((r) => who === 'all' || r.c.link.leadStaffId === pro.meId);
  const shown = { red: mine.filter((r) => r.status === 'red').length, yellow: mine.filter((r) => r.status === 'yellow').length, green: mine.filter((r) => r.status === 'green').length };
  const visible = mine.filter((r) => !filter || r.status === filter);

  return (
    <Screen>
      <ProErrorBanner />
      <View style={{ gap: 2 }}>
        <Small>{pro.org.name}</Small>
        <Text style={styles.greeting}>{greeting}</Text>
      </View>

      <PracticeBrief org={pro.org.id} key={pro.org.id + pro.meId} />
      <PracticePlanNotices pro={pro} />
      <NeedsYouToday rows={rows} pro={pro} />

      <View style={styles.triage}>
        {(['red', 'yellow', 'green'] as const).map((s) => {
          const on = filter === s;
          return (
            <Pressable key={s} accessibilityRole="button" aria-selected={on} onPress={() => setFilter(on ? null : s)} style={[styles.tile, on && { borderColor: STATUS_COLOR[s], backgroundColor: `${STATUS_COLOR[s]}14` }]}>
              <Text style={[styles.tileNum, { color: textColor(STATUS_COLOR[s]) }]}>{shown[s]}</Text>
              <Text style={styles.tileLabel}>{t(`triage.${s}`)}</Text>
            </Pressable>
          );
        })}
      </View>

      {awaiting || overdue ? (
        <Card tint={colors.sunriseSoft} style={{ gap: 6 }}>
          {awaiting ? (
            <Pressable accessibilityRole="button" onPress={() => router.push('/pro/inbox')}>
              <Row>
                <Ionicons name="mail-unread" size={18} color={colors.sunrise} />
                <Small style={{ flex: 1, color: colors.ink, fontWeight: '700' }}>{t('awaitingStrip', { count: awaiting })}</Small>
                <Ionicons name="chevron-forward" size={16} color={colors.muted} />
              </Row>
            </Pressable>
          ) : null}
          {overdue ? (
            <Row>
              <Ionicons name="time" size={18} color={colors.coral} />
              <Small style={{ flex: 1, color: colors.ink, fontWeight: '700' }}>{t('overdueStrip', { count: overdue })}</Small>
            </Row>
          ) : null}
        </Card>
      ) : null}

      <Row style={{ justifyContent: 'space-between', marginTop: space(2) }}>
        <Chips options={WHO} value={who} onChange={setWho} labels={{ mine: t('who.mine'), all: t('who.all') }} />
        {filter ? <Small>{t('filtered', { status: t(`triage.${filter}`) })}</Small> : null}
      </Row>

      {visible.length === 0 ? <Empty icon="albums-outline" title={t('emptyTitle')} body={rows.length ? t('emptyFiltered') : t('emptyBody', { code: pro.org.connectCode ?? '' })} /> : null}
      <View style={{ gap: space(3) }}>
        {visible.map((r) => (
          <CaseCard key={r.c.link.id} row={r} />
        ))}
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  greeting: { fontSize: 26, fontWeight: '800', color: colors.ink, letterSpacing: -0.5 },
  triage: { flexDirection: 'row', gap: space(2.5) },
  tile: { flex: 1, backgroundColor: colors.card, borderRadius: radius.md, borderWidth: 1.5, borderColor: colors.line, paddingVertical: space(3), paddingHorizontal: space(3), gap: 2 },
  tileNum: { fontSize: 28, fontWeight: '900', letterSpacing: -1 },
  tileLabel: { fontSize: 12, fontWeight: '700', color: colors.muted },
});
