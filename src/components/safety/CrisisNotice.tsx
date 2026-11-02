import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Pressable, View } from 'react-native';
import { Body, Button, Card, Row, Small } from '@/components/ui';
import { colors } from '@/theme';

/**
 * Crisis help beside a conversation. A screen keeps this outside its scrolling list, above the composer: scrolled with
 * the list it would be out of sight just when it's needed. A false alarm only costs a tap on the X.
 */
export function CrisisNotice({ onDismiss, note }: { onDismiss: () => void; note?: string }) {
  const { t } = useTranslation('coach');
  return (
    <Card tint={colors.coralSoft} style={{ margin: 8 }}>
      <Row style={{ alignItems: 'flex-start' }}>
        <Ionicons name="warning" size={20} color={colors.coral} />
        <View style={{ flex: 1, gap: 6 }}>
          <Body style={{ fontWeight: '800', color: colors.coralDeep }}>{t('crisis.title')}</Body>
          <Small style={{ color: colors.ink }}>{t('crisis.body')}</Small>
          {note ? <Small style={{ color: colors.ink }}>{note}</Small> : null}
          <Button small kind="danger" icon="call" title={t('crisis.open')} onPress={() => router.push('/tools/crisis')} />
        </View>
        <Pressable accessibilityRole="button" accessibilityLabel={t('common:actions.dismiss')} onPress={onDismiss} hitSlop={10}>
          <Ionicons name="close" size={20} color={colors.muted} />
        </Pressable>
      </Row>
    </Card>
  );
}
