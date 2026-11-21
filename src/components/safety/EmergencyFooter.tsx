import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { callNumber } from '@/components/callNumber';
import { Button, Row, Small } from '@/components/ui';
import { colors, space } from '@/theme';

/**
 * Emergency help on the screens before someone is fully in (welcome, setup, waiting for approval): 911, 988 and
 * Crisis & Safety (Poison Control, overdose steps), one tap each. Nobody has to finish signing up to get help.
 */
export function EmergencyFooter({ onDark = false }: { onDark?: boolean }) {
  const { t } = useTranslation('auth');
  return (
    <View style={{ gap: space(2), alignItems: 'center' }}>
      <Small style={{ textAlign: 'center', color: onDark ? 'rgba(255,255,255,0.9)' : colors.ink }}>{t('welcome.crisisFoot')}</Small>
      <Row style={{ gap: 8, flexWrap: 'wrap', justifyContent: 'center' }}>
        <Button small kind="danger" icon="call" title="911" onPress={() => callNumber('tel:911')} />
        <Button small kind="danger" icon="chatbubble-ellipses" title="988" onPress={() => callNumber('tel:988')} />
        <Button small kind="secondary" icon="medkit" title={t('offline.crisisTools')} onPress={() => router.push('/tools/crisis')} />
      </Row>
    </View>
  );
}
