import { useCallback, useRef, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { useAiConsent } from '@/components/AiConsent';
import { CrisisNotice } from '@/components/safety/CrisisNotice';
import { Body, Button, Card, Field, H2, Small } from '@/components/ui';
import { askCoach, coachFailureText, looksLikeCrisis } from '@/lib/coach';
import { useCrisisCheck } from '@/lib/crisisCheck';
import { colors, space } from '@/theme';

type Turn = { from: 'me' | 'coach'; text: string };
type Props = { familyId: string; useAgreements: boolean; summary?: string };

// Only this short exchange and optional summary are sent. No transcript, prior chat, or storage.
export function FollowUp({ familyId, useAgreements, summary }: Props) {
  const { t } = useTranslation('live');
  const consent = useAiConsent();
  const check = useCrisisCheck();
  const [turns, setTurns] = useState<Turn[]>([]);
  const [draft, edit] = useState('');
  const [busy, wait] = useState(false);
  const [error, fail] = useState('');
  const [crisis, warn] = useState(false);
  const sending = useRef(false);
  const generation = useRef(0);
  const remaining = 3 - turns.length / 2;
  const clear = useCallback(() => {
    generation.current++;
    sending.current = false;
    setTurns([]);
    edit('');
    fail('');
    wait(false);
    warn(false);
  }, []);
  useFocusEffect(useCallback(() => clear, [clear]));
  const ask = async () => {
    const text = draft.trim();
    if (!text || !remaining || sending.current) return;
    const id = generation.current;
    const active = () => generation.current === id;
    sending.current = true;
    wait(true);
    fail('');
    const urgent = looksLikeCrisis(text);
    if (urgent) warn(true);
    try {
      if (!(await consent.request()) || !active()) return;
      if (!urgent)
        void check(text, () => {
          if (active()) warn(true);
        });
      const next: Turn[] = [...turns, { from: 'me', text }];
      const reply = await askCoach(next, '', [], familyId, { summary, useAgreements });
      if (!active()) return;
      setTurns([...next, { from: 'coach', text: reply }]);
      edit('');
    } catch (e) {
      if (active()) fail(coachFailureText(e));
    } finally {
      if (active()) {
        sending.current = false;
        wait(false);
      }
    }
  };
  return (
    <Card tint={colors.plumSoft} style={{ gap: space(2) }}>
      <H2>{t('follow.title')}</H2>
      <Small>{t(summary ? 'follow.summary' : 'follow.noSummary')}</Small>
      <Small>{t('follow.privacy')}</Small>
      {turns.map((turn, i) => (
        <Card key={i} tint={turn.from === 'me' ? colors.bridgeSoft : undefined}>
          <Small>{t(turn.from === 'me' ? 'follow.you' : 'follow.coach')}</Small>
          <Body>{turn.text}</Body>
        </Card>
      ))}
      {crisis && <CrisisNotice onDismiss={() => warn(false)} />}
      {remaining ? (
        <>
          <Field
            multiline
            maxLength={900}
            editable={!busy}
            value={draft}
            onChangeText={edit}
            label={t('follow.label', { n: remaining })}
            placeholder={t('follow.example')}
          />
          {error ? <Small style={{ color: colors.coralDeep }}>{error}</Small> : null}
          <Button
            icon="chatbubble"
            disabled={busy || !draft.trim()}
            title={t(busy ? 'follow.busy' : 'follow.ask')}
            onPress={ask}
          />
        </>
      ) : (
        <Small>{t('follow.end')}</Small>
      )}
      {(!!turns.length || busy || !!draft) && <Button small kind="ghost" title={t('follow.clear')} onPress={clear} />}
    </Card>
  );
}
