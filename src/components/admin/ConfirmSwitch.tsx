import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Switch, View } from 'react-native';
import { Body, Button, Card, Row, Small } from '@/components/ui';
import { colors, space } from '@/theme';

/**
 * A setting with a wide blast radius: flipping the switch asks first, naming what will happen, and nothing changes until
 * that's confirmed. What's saved stays with the caller, so a refused change shows the value as it is.
 */
export function ConfirmSwitch({ title, body, value, disabled, messageOn, messageOff, onConfirm }: {
  title: string;
  body: string;
  value: boolean;
  disabled?: boolean;
  /** The consequence of turning it on, and of turning it off. */
  messageOn: string;
  messageOff: string;
  onConfirm: (next: boolean) => void | Promise<unknown>;
}) {
  const { t } = useTranslation('admin');
  const [asking, setAsking] = useState<boolean | null>(null);
  return (
    <View style={{ gap: space(2) }}>
      <Row style={{ alignItems: 'flex-start' }}>
        <View style={{ flex: 1, gap: 2 }}>
          <Body style={{ fontWeight: '800' }}>{title}</Body>
          <Small style={{ color: colors.ink }}>{body}</Small>
        </View>
        <Switch accessibilityLabel={title} value={asking ?? value} disabled={disabled || asking !== null} onValueChange={setAsking} />
      </Row>
      {asking !== null ? (
        <Card tint={colors.coralSoft} style={{ gap: space(2) }}>
          <Small style={{ color: colors.ink }}>{asking ? messageOn : messageOff}</Small>
          <Row style={{ gap: 8, flexWrap: 'wrap' }}>
            <Button
              small
              kind="danger"
              title={asking ? t('confirm.turnOn') : t('confirm.turnOff')}
              disabled={disabled}
              onPress={async () => {
                const next = asking;
                setAsking(null);
                await onConfirm(next);
              }}
            />
            <Button small kind="ghost" title={t('common:actions.cancel')} onPress={() => setAsking(null)} />
          </Row>
        </Card>
      ) : null}
    </View>
  );
}
