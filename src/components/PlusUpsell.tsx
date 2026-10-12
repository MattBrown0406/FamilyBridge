import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Body, Button, Card, H2, Row, Small } from '@/components/ui';
import { useFamily } from '@/store/FamilyStore';
import { colors, space } from '@/theme';

export type PlusFeature = 'coach' | 'live' | 'insights' | 'practice' | 'letters' | 'docs' | 'program' | 'outreach';

/**
 * AI features are part of Family Plus (own subscription, or included by a practice on a paid plan).
 * The demo shows everything with sample data.
 */
export function usePlus(): boolean {
  const { state, mode } = useFamily();
  return mode !== 'synced' || !!state.premium;
}

/** Explains that a feature is part of Family Plus, with a way to upgrade. */
export function PlusUpsell({ feature }: { feature: PlusFeature }) {
  const { t } = useTranslation('subscription');
  return (
    <Card tint={colors.sunriseSoft} style={{ gap: space(2) }}>
      <Row>
        <Ionicons name="star" size={20} color={colors.sunrise} />
        <H2 style={{ flex: 1, fontSize: 17 }}>{t('upsell.title')}</H2>
      </Row>
      <Body>{t(`upsell.${feature}`)}</Body>
      <Small style={{ color: colors.ink }}>{t('upsell.includes')}</Small>
      <Button icon="star" title={t('upsell.cta')} onPress={() => router.push('/tools/subscription')} />
    </Card>
  );
}
