import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Pressable } from 'react-native';
import { Body, Button, Card, H2, Row, Small } from '@/components/ui';
import { freeResetTime } from '@/lib/freeAi';
import { useFamily } from '@/store/FamilyStore';
import { colors, space } from '@/theme';

export type PlusFeature = 'coach' | 'live' | 'insights' | 'practice' | 'letters' | 'docs' | 'program' | 'outreach';

/**
 * AI features are part of Family Plus (own subscription, or included by a practice on a paid plan).
 * Free families get a small taste of the Coach, text rewrites and Insights (see src/lib/freeAi.ts).
 * The demo shows everything with sample data.
 */
export function usePlus(): boolean {
  const { state, mode } = useFamily();
  return mode !== 'synced' || !!state.premium;
}

/**
 * Explains that a feature is part of Family Plus, with a way to upgrade.
 * `usedUp`: the family already tried it with the free allowance, so the card says that first.
 */
export function PlusUpsell({ feature, usedUp = false }: { feature: PlusFeature; usedUp?: boolean }) {
  const { t, i18n } = useTranslation('subscription');
  return (
    <Card tint={colors.sunriseSoft} style={{ gap: space(2) }}>
      <Row>
        <Ionicons name="star" size={20} color={colors.sunrise} />
        <H2 style={{ flex: 1, fontSize: 17 }}>{usedUp ? t(feature === 'insights' ? 'upsell.usedUpTitleInsights' : 'upsell.usedUpTitle') : t('upsell.title')}</H2>
      </Row>
      {usedUp && (feature === 'coach' || feature === 'outreach' || feature === 'insights') ? <Body>{t(`upsell.usedUp.${feature}`, freeResetTime(i18n.language))}</Body> : null}
      <Body>{t(`upsell.${feature}`)}</Body>
      <Small style={{ color: colors.ink }}>{t('upsell.includes')}</Small>
      <Button icon="star" title={t('upsell.cta')} onPress={() => router.push('/tools/subscription')} />
    </Card>
  );
}

/** A quiet line for free families: how much of the free taste is left, with a way to see Plus. */
export function FreeLeft({ kind, left }: { kind: 'coach' | 'outreach' | 'insights'; left: number | null }) {
  const { t } = useTranslation('subscription');
  if (left === null || left <= 0) return null;
  return (
    <Pressable accessibilityRole="button" onPress={() => router.push('/tools/subscription')}>
      <Row style={{ gap: 6 }}>
        <Ionicons name="sparkles" size={14} color={colors.sunrise} />
        <Small style={{ flex: 1, color: colors.ink }}>{t(`free.${kind}`, { count: left })}</Small>
        <Small style={{ color: colors.bridge, fontWeight: '800' }}>{t('free.seePlus')}</Small>
      </Row>
    </Pressable>
  );
}
