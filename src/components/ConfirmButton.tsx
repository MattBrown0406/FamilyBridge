import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { Button, Small, type IconName } from '@/components/ui';
import { colors, space } from '@/theme';

/** A destructive or hard-to-undo action: the first tap asks, the second does it. */
export function ConfirmButton({
  title,
  message,
  confirmTitle,
  onConfirm,
  icon,
  kind = 'ghost',
}: {
  title: string;
  message: string;
  confirmTitle?: string;
  onConfirm: () => void | Promise<unknown>;
  icon?: IconName;
  kind?: 'ghost' | 'secondary' | 'danger';
}) {
  const { t } = useTranslation();
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!asking) return <Button small kind={kind} icon={icon} title={title} onPress={() => setAsking(true)} />;
  return (
    <View style={{ gap: space(1.5), flexShrink: 1 }}>
      <Small style={{ color: colors.ink }}>{message}</Small>
      <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
        <Button
          small
          kind="danger"
          title={busy ? t('actions.oneMoment') : confirmTitle ?? title}
          disabled={busy}
          onPress={async () => {
            setBusy(true);
            try {
              await onConfirm();
            } finally {
              setBusy(false);
              setAsking(false);
            }
          }}
        />
        <Button small kind="ghost" title={t('actions.cancel')} onPress={() => setAsking(false)} />
      </View>
    </View>
  );
}
