import { Ionicons } from '@expo/vector-icons';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ConfirmButton } from '@/components/ConfirmButton';
import { Body, Card, H2, Row } from '@/components/ui';
import { uid } from '@/lib/id';
import { notifyFamily } from '@/lib/notify';
import { supabase } from '@/lib/supabase';
import { useFamily } from '@/store/FamilyStore';
import { colors, space } from '@/theme';

/** For the person in recovery: tell the family "I need help" — the moment the window opens. */
export function HelpButton() {
  const { t } = useTranslation('together');
  const { state, me, mode, update } = useFamily();
  const [sent, setSent] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  if (me.role !== 'recovery') return null;

  const ask = async () => {
    setErr(null);
    if (mode === 'demo') {
      update((s) => ({ ...s, asks: [...s.asks, { id: uid(), memberId: me.id, kind: 'help', note: '', response: 'family', createdAt: new Date().toISOString() }] }));
      setSent(true);
      return;
    }
    if (!supabase || !state.familyId) return setErr(t('errors.offline'));
    // Recorded for the helpers (the person in recovery can't read the family's asks), then everyone is told.
    const { data, error } = await supabase.rpc('ask_for_help', { p_family: state.familyId, p_note: '' });
    if (error || typeof data !== 'string') return setErr(t('errors.generic'));
    notifyFamily('ask', data);
    setSent(true);
  };

  return (
    <Card tint={colors.sageSoft} style={{ gap: space(2), borderColor: colors.sage }}>
      <Row>
        <Ionicons name="heart" size={20} color={colors.sage} />
        <H2 style={{ flex: 1, fontSize: 16 }}>{t('hub.helpButton')}</H2>
      </Row>
      {sent ? <Body>{t('hub.helpSent')}</Body> : <Body>{t('hub.helpBody')}</Body>}
      {!sent ? <ConfirmButton kind="secondary" icon="heart" title={t('hub.helpButton')} message={t('hub.helpBody')} onConfirm={ask} /> : null}
      {err ? <Body style={{ color: colors.coralDeep }}>{err}</Body> : null}
    </Card>
  );
}
