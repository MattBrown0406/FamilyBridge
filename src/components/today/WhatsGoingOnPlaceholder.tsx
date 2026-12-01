import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Pressable, Text, View } from 'react-native';
import { Body, Card, Pill, Row, Small } from '@/components/ui';
import { familyShifts, shiftsToRaise } from '@/lib/shifts';
import { useFamily } from '@/store/FamilyStore';
import { colors, space, textColor } from '@/theme';

/**
 * Today's small "What's going on" card (helpers only): the latest Family Insights headline, or what has shifted lately,
 * one tap from the whole picture.
 *
 * TODO(7.0 D1): replace with D1's `WhatsGoingOnCard` from src/components/hubs/ once track D1 (navigation) merges, and
 * point it at `/whats-going-on` instead of `/tools/insights`.
 */
export function WhatsGoingOnPlaceholder() {
  const { t } = useTranslation('nextStep');
  const { t: ti } = useTranslation('insights');
  const { state, me } = useFamily();
  if (me.role === 'recovery' || me.role === 'professional') return null;
  const d = state.insightsEnabled ? state.insights?.[0]?.data : undefined;
  const tone = !d ? colors.plum : d.window.state === 'open' ? colors.sage : d.window.state === 'opening' ? colors.sunrise : colors.plum;
  const mine = d?.coaching.find((c) => c.memberId === me.id);
  const shifted = shiftsToRaise(familyShifts(state, new Date())).length;
  return (
    <Pressable onPress={() => router.push('/tools/insights')} accessibilityRole="button">
      <Card tint={`${tone}10`} style={{ gap: space(2), borderColor: `${tone}55` }}>
        {/* The headline can run long in Spanish: it drops under the title on a narrow phone. */}
        <Row style={{ flexWrap: 'wrap' }}>
          <Ionicons name="sparkles" size={18} color={tone} />
          <Text style={{ flexGrow: 1, flexShrink: 1, fontWeight: '800', color: colors.ink }}>{t('whatsGoingOn.title')}</Text>
          {d ? <Pill text={ti(`window.headline.${d.window.state}`)} color={tone} /> : null}
        </Row>
        {d?.safety ? <Body style={{ color: colors.coralDeep, fontWeight: '700' }}>{d.safety}</Body> : null}
        <Small style={{ color: colors.ink }} numberOfLines={3}>
          {d ? d.headline : shifted ? t('whatsGoingOn.shifts', { count: shifted }) : t('whatsGoingOn.sub')}
        </Small>
        {mine ? (
          <View style={{ backgroundColor: colors.card, borderRadius: 12, padding: space(3), gap: 2 }}>
            <Small style={{ fontWeight: '700', color: colors.bridgeDeep }}>{ti('coaching.next')}</Small>
            <Small style={{ color: colors.ink }}>“{mine.nextLine}”</Small>
          </View>
        ) : null}
        <Row style={{ justifyContent: 'flex-end' }}>
          <Small style={{ color: textColor(tone), fontWeight: '700' }}>{t('whatsGoingOn.open')}</Small>
          <Ionicons name="chevron-forward" size={14} color={tone} />
        </Row>
      </Card>
    </Pressable>
  );
}
