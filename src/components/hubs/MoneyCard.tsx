import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { Body, Button, Card, Progress, Row, Section, Small } from '@/components/ui';
import { DEFAULT_FINANCE_RULES } from '@/lib/financeRules';
import { money } from '@/lib/dates';
import { moneySummary } from '@/lib/hubs';
import { moneyThisMonth } from '@/lib/scores';
import { useFamily } from '@/store/FamilyStore';
import { colors, space } from '@/theme';

/**
 * Life's Money section: the month against the family's limit, what is waiting (votes, receipts), and, for someone who
 * owes a receipt, what unlocks their next request. Clear rules everyone can see; the money screen has the details.
 */
export function MoneyCard() {
  const { t } = useTranslation('hubs');
  const { state, me } = useFamily();
  const rules = { ...DEFAULT_FINANCE_RULES, ...state.financeRules };
  const spent = moneyThisMonth(state);
  const over = rules.monthlyCap > 0 && spent > rules.monthlyCap;
  const sum = moneySummary(state.financeRequests, rules, me.id);
  const waiting = [
    sum.pending ? t('life.money.pending', { count: sum.pending }) : null,
    sum.receiptsWaiting ? t('life.money.receipts', { count: sum.receiptsWaiting }) : null,
  ].filter(Boolean);
  return (
    <Section title={t('life.money.title')}>
      <Card style={{ gap: space(2.5) }}>
        <Row style={{ alignItems: 'flex-start' }}>
          <Ionicons name="wallet" size={20} color={colors.sage} style={{ marginTop: 1 }} />
          <View style={{ flex: 1, gap: 2 }}>
            <Body style={{ fontWeight: '800' }}>{t('life.money.thisMonth', { spent: money(spent), cap: money(rules.monthlyCap) })}</Body>
            <Small>{waiting.length ? waiting.join(' · ') : t('life.money.none')}</Small>
          </View>
        </Row>
        <Progress value={rules.monthlyCap ? Math.min(1, spent / rules.monthlyCap) : 0} color={over ? colors.coral : colors.sage} />
        {sum.iOwe ? <Small style={{ color: colors.coralDeep, fontWeight: '700' }}>{t('life.money.iOwe')}</Small> : null}
        <Small>{t('life.money.rules')}</Small>
        <Button small kind="secondary" icon="wallet" title={t('life.money.open')} onPress={() => router.push('/tools/finances')} />
      </Card>
    </Section>
  );
}
