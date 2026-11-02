import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';
import { Linking, Text, View } from 'react-native';
import { useBrand } from '@/components/BrandProvider';
import { Button, Card, Row, Small } from '@/components/ui';
import { COACHING_URL, FAMILY_SQUARES_URL, FREEDOM_CONSULT_URL, tracked } from '@/lib/links';
import { serverNowMs } from '@/lib/serverClock';
import { offersAllowed, recentSosEnded } from '@/lib/serviceOffers';
import { useFamily } from '@/store/FamilyStore';
import { colors, space } from '@/theme';

/**
 * Matt's services, offered at the moment they help: Family Squares in the meeting tracker, coaching after a 24-hour
 * SOS session, and a Freedom Interventions consult when Family Insights sees a window opening.
 *
 * Never shown to a family a practice is working with (their care team comes first, and a white-label practice's
 * families shouldn't see another provider's offers), and never to the person in recovery.
 */
function useOffers() {
  const { state, me, mode } = useFamily();
  const brand = useBrand();
  const helper = me.role !== 'recovery' && me.role !== 'professional';
  return { ok: helper && !brand && offersAllowed(state.care), state, mode };
}

function Offer({ icon, color, title, body, cta, url }: { icon: 'people' | 'heart-circle' | 'call'; color: string; title: string; body: string; cta: string; url: string }) {
  return (
    <Card tint={`${color}12`} style={{ gap: space(2), borderColor: `${color}44` }}>
      <Row style={{ alignItems: 'flex-start' }}>
        <Ionicons name={icon} size={20} color={color} />
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={{ fontWeight: '800', fontSize: 15, color: colors.ink }}>{title}</Text>
          <Small style={{ color: colors.ink }}>{body}</Small>
        </View>
      </Row>
      <Button small kind="secondary" icon="open-outline" title={cta} onPress={() => Linking.openURL(url).catch(() => {})} />
    </Card>
  );
}

/** Meeting tracker: the free Monday family meeting. */
export function FamilySquaresOffer() {
  const { t } = useTranslation('tools');
  const { ok } = useOffers();
  if (!ok || !FAMILY_SQUARES_URL) return null;
  return <Offer icon="people" color={colors.bridge} title={t('offers.squares.title')} body={t('offers.squares.body')} cta={t('offers.squares.cta')} url={tracked(FAMILY_SQUARES_URL, 'meetings')} />;
}

/** Today and the crisis screen: after a 24-hour SOS session, keep going with a coach. */
export function CoachingAfterSosOffer() {
  const { t } = useTranslation('tools');
  const { ok, state } = useOffers();
  if (!ok || !COACHING_URL || !recentSosEnded(state.care)) return null;
  return <Offer icon="heart-circle" color={colors.plum} title={t('offers.coaching.title')} body={t('offers.coaching.body')} cta={t('offers.coaching.cta')} url={tracked(COACHING_URL, 'after_sos')} />;
}

/** Family Insights: a window may be opening, and a certified interventionist can help use it. */
/** `readAt`: when that Insights read was made; a window from more than a week ago isn't offered on (pass it on Today). */
export function ConsultOffer({ window, readAt }: { window: 'closed' | 'opening' | 'open' | undefined; readAt?: string }) {
  const { t } = useTranslation('tools');
  const { ok } = useOffers();
  if (!ok || !FREEDOM_CONSULT_URL || (window !== 'opening' && window !== 'open')) return null;
  // readAt is the server's time, so its age is measured on the server's clock (serverClock.ts).
  if (readAt && serverNowMs() - new Date(readAt).getTime() > 7 * 864e5) return null;
  return <Offer icon="call" color={colors.sage} title={t(`offers.consult.title_${window}`)} body={t('offers.consult.body')} cta={t('offers.consult.cta')} url={tracked(FREEDOM_CONSULT_URL, 'insights_window')} />;
}
