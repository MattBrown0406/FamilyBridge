import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { Button, Card, Field, Small } from '@/components/ui';
import { colors, space } from '@/theme';

/** Irreversible actions: the admin types the exact name/email before the button unlocks. */
export function DangerConfirm({ label, expected, body, onConfirm }: { label: string; expected: string; body: string; onConfirm: (typed: string) => Promise<void> }) {
  const { t } = useTranslation('admin');
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  // A second tap before the re-render that disables the button is ignored too.
  const running = useRef(false);
  const [err, setErr] = useState<string | null>(null);
  if (!open) return <Button small kind="danger" icon="trash" title={label} onPress={() => setOpen(true)} />;
  return (
    <Card tint={colors.coralSoft} style={{ gap: space(2) }}>
      <Small style={{ color: colors.ink }}>{body}</Small>
      <Small style={{ color: colors.ink, fontWeight: '700' }}>{t('typeToConfirm', { value: expected })}</Small>
      <Field value={typed} onChangeText={setTyped} autoCapitalize="none" accessibilityLabel={t('typeToConfirm', { value: expected })} />
      <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
        <Button
          small
          kind="danger"
          title={busy ? t('common:actions.oneMoment') : label}
          disabled={typed !== expected || busy}
          onPress={async () => {
            if (running.current) return;
            running.current = true;
            setBusy(true);
            setErr(null);
            try {
              await onConfirm(typed);
            } catch (e) {
              setErr(e instanceof Error ? e.message : String(e));
            } finally {
              running.current = false;
              setBusy(false);
            }
          }}
        />
        <Button small kind="ghost" title={t('common:actions.cancel')} onPress={() => { setOpen(false); setTyped(''); }} />
      </View>
      {err ? <Small style={{ color: colors.coralDeep }}>{err}</Small> : null}
    </Card>
  );
}
