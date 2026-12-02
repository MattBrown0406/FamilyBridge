import { useTranslation } from 'react-i18next';
import { router } from 'expo-router';
import { Platform, Text, View } from 'react-native';
import { Body, Button, Card, Label, Pill, Progress, Row, Small } from '@/components/ui';
import { dayKey, fmtDay } from '@/lib/dates';
import { serverNowMs } from '@/lib/serverClock';
import { usePro } from '@/store/ProStore';
import { colors, space } from '@/theme';
import { PLAN_LIMITS, PLAN_PRICES, type PracticePlan } from '@/types';
import { orgPaid } from '@/lib/chatRelease';

/** The practice's plan, how many families it covers, and that those families get Family Plus included. Owner only. */
export function PlanCard() {
  const { t } = useTranslation('pro');
  const { pro } = usePro();
  if (!pro) return null;
  // The server's date (serverClock.ts), with the 3 days to renew after a lapse, as the server counts the plan.
  const active = orgPaid(pro.org);
  const plan: PracticePlan = active ? pro.org.plan ?? 'none' : 'none';
  const limit = PLAN_LIMITS[plan];
  const used = pro.cases.filter((c) => (c.link.kind ?? 'ongoing') === 'ongoing').length;
  const full = limit !== null && used >= limit;
  return (
    <Card style={{ gap: space(2.5) }}>
      <Row wrap style={{ justifyContent: 'space-between' }}>
        <Label style={{ flexShrink: 1 }}>{t('plan.title')}</Label>
        <Pill text={plan === 'none' ? t('plan.trial') : t(`plan.names.${plan}`)} color={plan === 'none' ? colors.sunrise : colors.sage} />
      </Row>
      <Row style={{ alignItems: 'flex-end', gap: 6 }}>
        <Text style={{ fontSize: 26, fontWeight: '900', color: full ? colors.coralDeep : colors.ink, fontVariant: ['tabular-nums'] }}>{used}</Text>
        <Small style={{ marginBottom: 4 }}>{limit === null ? t('plan.unlimited') : t('plan.ofLimit', { limit })}</Small>
      </Row>
      {limit !== null ? <Progress value={used / limit} color={full ? colors.coral : colors.bridge} height={6} /> : null}
      {plan !== 'none' ? <Small style={{ color: colors.ink }}>{t('plan.includesPlus')}</Small> : <Small style={{ color: colors.ink }}>{t('plan.trialBody')}</Small>}
      {/* iPhone: no hardcoded prices (App Store prices come from StoreKit; the rest are sold only on the web — 3.1.1). */}
      {active && plan !== 'none' ? (
        <Small>
          {Platform.OS === 'ios'
            ? t('plan.through', { date: fmtDay(dayKey(new Date(pro.org.planUntil!))) })
            : t(`plan.renews.${pro.org.billingPeriod ?? 'monthly'}`, { price: PLAN_PRICES[plan as Exclude<PracticePlan, 'none'>][pro.org.billingPeriod ?? 'monthly'].toLocaleString('en-US'), date: fmtDay(dayKey(new Date(pro.org.planUntil!))) })}
        </Small>
      ) : null}
      {full || plan === 'none' ? (
        <View style={{ gap: 2 }}>
          <Body style={{ fontWeight: '700' }}>{t('plan.upgrade')}</Body>
          <Small>{Platform.OS === 'ios' ? t('plan.tiersIos') : t('plan.tiers')}</Small>
        </View>
      ) : null}
      <Button small kind="secondary" icon="card" title={t('billing.open')} onPress={() => router.push('/pro/billing')} />
    </Card>
  );
}
