import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Pressable, Text, View } from 'react-native';
import { Card, Label, Row, Small } from '@/components/ui';
import { useMyProgress } from '@/components/recovery/useMyProgress';
import { money } from '@/lib/dates';
import { colors, space } from '@/theme';

/** On Today for the person in recovery: their days, check-in streak, next trust step and where money stands. */
export function MyProgressCard() {
  const { t } = useTranslation('recovery');
  const p = useMyProgress();
  if (!p.mine) return null;
  const { unlock } = p.money;
  const next = p.trust.next;
  return (
    <Pressable accessibilityRole="button" onPress={() => router.push('/tools/my-progress')}>
      <Card tint={colors.sageSoft} style={{ gap: space(2.5), borderColor: `${colors.sage}55` }}>
        <Row>
          <Ionicons name="sunny" size={18} color={colors.sageDeep} />
          <Label style={{ flex: 1, color: colors.sageDeep }}>{t('card.label')}</Label>
          <Ionicons name="chevron-forward" size={16} color={colors.sage} />
        </Row>
        <Row style={{ gap: space(4), flexWrap: 'wrap' }}>
          <View style={{ gap: 2 }}>
            <Text style={{ fontSize: 22, fontWeight: '900', color: colors.ink }}>{p.days === null ? '—' : t('card.days', { count: p.days })}</Text>
            {p.days === null ? <Small>{t('card.noDays')}</Small> : null}
          </View>
          <Small style={{ color: colors.ink, flexShrink: 1, alignSelf: 'center' }}>{p.streak ? t('card.streak', { count: p.streak }) : t('card.noStreak')}</Small>
        </Row>
        <Small style={{ color: colors.ink }}>
          {p.trust.total === 0 ? t('card.trustNone') : next ? t('card.trustNext', { title: next.step.title }) : t('card.trustAll')}
        </Small>
        <Small style={{ color: colors.ink, fontWeight: '700' }}>
          {t(`page.money.unlock.${unlock.kind}`, { amount: unlock.kind === 'canAsk' ? '' : money(unlock.request.amount) })}
        </Small>
        <Small style={{ color: colors.sageDeep, fontWeight: '700' }}>{t('card.open')}</Small>
      </Card>
    </Pressable>
  );
}
