import { Ionicons } from '@expo/vector-icons';
import { router, type Href } from 'expo-router';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Text, View } from 'react-native';
import { Body, Button, Card, type IconName, Intro, Label, Pill, Progress, Row, Small } from '@/components/ui';
import { useMyProgress } from '@/components/recovery/useMyProgress';
import { money } from '@/lib/dates';
import { approvalsNeeded } from '@/lib/financeRules';
import { colors, space } from '@/theme';

function Block({ icon, color, label, children, action }: { icon: IconName; color: string; label: string; children: ReactNode; action?: { title: string; href: Href } }) {
  return (
    <Card style={{ gap: space(2.5) }}>
      <Row>
        <Ionicons name={icon} size={18} color={color} />
        <Label style={{ flex: 1 }}>{label}</Label>
      </Row>
      {children}
      {action ? <Button small kind="secondary" title={action.title} onPress={() => router.push(action.href)} style={{ alignSelf: 'flex-start' }} /> : null}
    </Card>
  );
}

const big = { fontSize: 28, fontWeight: '900' as const, color: colors.ink, letterSpacing: -0.5 };

/**
 * My progress (7.0, reasons for the person in recovery to join): their own days, check-ins, wins and meetings; the
 * trust they're earning back; and fair money — the rules the family agreed, where their receipts stand, and what lets
 * them ask again. Dignity first: no scores, no verdicts, nothing about anyone's motives.
 */
export function MyProgress() {
  const { t } = useTranslation('recovery');
  const p = useMyProgress();
  if (!p.mine) return <Intro icon="information-circle">{t('page.notYours')}</Intro>;
  const { rules, unlock } = p.money;
  const amount = unlock.kind === 'canAsk' ? '' : money(unlock.request.amount);
  const next = p.trust.next;
  return (
    <View style={{ gap: space(3) }}>
      <Intro icon="sunny" color={colors.sage}>{t('page.intro')}</Intro>

      <Block icon="sunny" color={colors.sunrise} label={t('page.days.label')}>
        {p.days === null ? (
          <Small style={{ color: colors.ink }}>{t('page.days.none')}</Small>
        ) : (
          <>
            <Text style={big}>{t('page.days.count', { count: p.days })}</Text>
            {p.year ? (
              <>
                <Progress value={(p.days - p.year.prev) / (p.year.next - p.year.prev)} color={colors.sunrise} />
                <Small>{t('page.days.toYear', { count: p.year.next - p.days, next: p.year.next })}</Small>
              </>
            ) : null}
          </>
        )}
      </Block>

      <Block icon="heart" color={colors.coral} label={t('page.checkins.label')} action={p.checkedInToday ? undefined : { title: t('page.checkins.button'), href: '/tools/check-in' }}>
        {p.streak ? <Text style={big}>{t('page.checkins.streak', { count: p.streak })}</Text> : <Small style={{ color: colors.ink }}>{t('page.checkins.none')}</Small>}
        <Small>{t(p.checkedInToday ? 'page.checkins.today' : 'page.checkins.notToday')}</Small>
      </Block>

      <Block icon="trophy" color={colors.sunrise} label={t('page.wins.label')} action={{ title: t('page.wins.button'), href: '/tools/wins' }}>
        {p.wins.count ? (
          <>
            <Body style={{ fontWeight: '700' }}>{t('page.wins.count', { count: p.wins.count })}</Body>
            {p.wins.cheers ? <Small style={{ color: colors.ink }}>{t('page.wins.cheers', { count: p.wins.cheers })}</Small> : null}
            {p.wins.latest ? <Small numberOfLines={2}>{t('page.wins.latest', { text: p.wins.latest.text })}</Small> : null}
          </>
        ) : (
          <Small style={{ color: colors.ink }}>{t('page.wins.none')}</Small>
        )}
      </Block>

      <Block icon="people" color={colors.bridge} label={t('page.meetings.label')} action={{ title: t('page.meetings.button'), href: '/tools/meetings' }}>
        <Small style={{ color: colors.ink }}>{p.meetings ? t('page.meetings.count', { count: p.meetings }) : t('page.meetings.none')}</Small>
      </Block>

      <Block icon="trending-up" color={colors.sage} label={t('page.trust.label')} action={{ title: t('page.trust.button'), href: '/tools/trust' }}>
        {p.trust.total === 0 ? (
          <Small style={{ color: colors.ink }}>{t('page.trust.none')}</Small>
        ) : (
          <>
            <Body style={{ fontWeight: '700' }}>{t('page.trust.earned', { count: p.trust.earned.length, total: p.trust.total })}</Body>
            {p.trust.earned.length ? (
              <Row style={{ flexWrap: 'wrap', gap: 6 }}>
                {p.trust.earned.map((s) => <Pill key={s.id} icon="checkmark" text={s.title} color={colors.sage} />)}
              </Row>
            ) : null}
            {next ? (
              <View style={{ gap: 4, padding: space(3), borderRadius: 12, backgroundColor: colors.sageSoft }}>
                <Text style={{ fontWeight: '800', color: colors.ink }}>{t('page.trust.next', { title: next.step.title })}</Text>
                {next.step.requirement ? <Small style={{ color: colors.ink }}>{t('page.trust.needs', { requirement: next.step.requirement })}</Small> : null}
                {next.paused ? (
                  <Small>{t('page.trust.paused')}</Small>
                ) : next.progress !== null ? (
                  <>
                    <Progress value={next.progress} color={colors.sage} />
                    <Small>{next.daysLeft ? t('page.trust.daysLeft', { count: next.daysLeft }) : t('page.trust.daysReached')}</Small>
                  </>
                ) : null}
              </View>
            ) : (
              <Small style={{ color: colors.sageDeep, fontWeight: '700' }}>{t('page.trust.allEarned')}</Small>
            )}
          </>
        )}
      </Block>

      <Block icon="wallet" color={colors.sage} label={t('page.money.label')} action={{ title: t('page.money.button'), href: '/tools/finances' }}>
        <View style={{ gap: 4, padding: space(3), borderRadius: 12, backgroundColor: unlock.kind === 'sendReceipt' ? colors.sunriseSoft : colors.bridgeSoft }}>
          <Text style={{ fontWeight: '800', color: colors.ink }}>{t(`page.money.unlock.${unlock.kind}`, { amount })}</Text>
        </View>
        <Small style={{ fontWeight: '700', color: colors.ink }}>{t('page.money.rules')}</Small>
        <View style={{ gap: 4 }}>
          <Small style={{ color: colors.ink }}>• {t(p.money.suggested ? 'page.money.capSuggested' : 'page.money.cap', { cap: money(rules.monthlyCap) })}</Small>
          <Small style={{ color: colors.ink }}>• {t(rules.noCash ? 'page.money.noCash' : 'page.money.cashOk')}</Small>
          <Small style={{ color: colors.ink }}>• {t(rules.requireReceipt ? 'page.money.receipt' : 'page.money.noReceipt')}</Small>
          <Small style={{ color: colors.ink }}>• {t('page.money.approvals', { count: approvalsNeeded(rules) })}</Small>
        </View>
        {p.money.receiptsAccepted ? <Small>{t('page.money.accepted', { count: p.money.receiptsAccepted })}</Small> : null}
      </Block>
    </View>
  );
}
