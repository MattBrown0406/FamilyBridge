import { Ionicons } from '@expo/vector-icons';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { TextInput } from 'react-native';
import { Button, Card, H2, Row, Small } from '@/components/ui';
import { GUIDANCE_MAX } from '@/lib/guidanceDraft';
import type { Draft } from '@/lib/tabDrafts';
import type { WriteOutcome } from '@/store/ProStore';
import { colors, radius, space } from '@/theme';

/**
 * A practice's guidance for the family's AI Coach (Plan tab). It follows a teammate's change unless this person is
 * mid-edit. While this person's own save is on its way, a change to the guidance is that save (or its rollback when
 * the server refuses it): the save's own outcome decides, so a refused save keeps what they typed and says so, and a
 * teammate's edit after a save that went through is followed.
 */
export function GuidanceCard({ guidance, save, kept }: {
  guidance: string;
  save: (text: string) => Promise<WriteOutcome>;
  /** What's typed and not saved, kept above the tabs (empty when it's the saved guidance). */
  kept?: Draft;
}) {
  const { t } = useTranslation('pro');
  const [draft, setDraft] = useState(kept?.[0] || guidance);
  const [saved, setSaved] = useState(false);
  const [refused, setRefused] = useState(false);
  // A teammate's guidance that came in while this person was typing: saving would replace it, so they're told.
  const [theirs, setTheirs] = useState<string | null>(null);
  const base = useRef(guidance);
  const saving = useRef<{ text: string } | null>(null);
  // After a refused save the box keeps what was typed until this person types or saves again: the old guidance can
  // come back later than the refusal (a read after another edit that saved on top), not only in its rollback.
  const keepDraft = useRef(false);
  useEffect(() => {
    if (guidance === base.current) return;
    const was = base.current;
    base.current = guidance;
    if (saving.current || keepDraft.current) return;
    setTheirs(draft === was ? null : guidance);
    setDraft((d) => (d === was ? guidance : d));
    setSaved(false);
  }, [guidance]); // eslint-disable-line react-hooks/exhaustive-deps

  const onSave = async () => {
    const mine = { text: draft.trim().slice(0, GUIDANCE_MAX) };
    saving.current = mine;
    keepDraft.current = false;
    kept?.[1]('');
    setTheirs(null);
    setRefused(false);
    setSaved(true);
    const outcome = await save(mine.text);
    // A newer save decides.
    if (saving.current !== mine) return;
    saving.current = null;
    if (outcome === 'refused') {
      keepDraft.current = true;
      kept?.[1](mine.text);
      setSaved(false);
      setRefused(true);
      return;
    }
    // Saved. If a teammate changed it since, show theirs unless this person has typed again meanwhile.
    const now = base.current;
    setDraft((d) => (d.trim() === mine.text ? now : d));
    setSaved(now === mine.text);
  };

  return (
    <Card tint={colors.plumSoft} style={{ gap: space(2.5) }}>
      <Row>
        <Ionicons name="sparkles" size={18} color={colors.plum} />
        <H2 style={{ fontSize: 15, flex: 1 }}>{t('guidanceTitle')}</H2>
      </Row>
      <Small style={{ color: colors.ink }}>{t('guidanceBody')}</Small>
      <TextInput
        value={draft}
        onChangeText={(v) => {
          keepDraft.current = false;
          setDraft(v);
          kept?.[1](v === guidance ? '' : v);
          setSaved(false);
          setRefused(false);
        }}
        multiline
        maxLength={GUIDANCE_MAX}
        accessibilityLabel={t('guidanceTitle')}
        placeholder={t('guidancePlaceholder')}
        placeholderTextColor="#9AA5B1"
        style={{ minHeight: 110, backgroundColor: colors.card, borderRadius: radius.sm, borderWidth: 1, borderColor: colors.line, padding: 12, fontSize: 15, color: colors.ink, textAlignVertical: 'top' }}
      />
      {draft.length >= GUIDANCE_MAX - 200 ? <Small style={{ alignSelf: 'flex-end', color: draft.length >= GUIDANCE_MAX ? colors.coralDeep : colors.muted }}>{t('guidanceLength', { count: draft.length, max: GUIDANCE_MAX })}</Small> : null}
      {refused ? <Small style={{ color: colors.coralDeep }}>{t('guidanceNotSaved')}</Small> : null}
      {theirs !== null && theirs !== draft ? (
        <>
          <Small style={{ color: colors.coralDeep }}>{theirs ? t('guidanceChanged', { text: theirs }) : t('guidanceClearedByOther')}</Small>
          <Button small kind="ghost" title={t('guidanceUseTheirs')} onPress={() => { setDraft(theirs); kept?.[1](''); setTheirs(null); setSaved(false); }} />
        </>
      ) : null}
      <Row style={{ justifyContent: 'space-between' }}>
        <Small>{t('guidanceVisible')}</Small>
        <Button small title={saved ? t('saved') : t('common:actions.save')} kind={saved ? 'success' : 'primary'} disabled={draft === guidance && !saved} onPress={onSave} />
      </Row>
    </Card>
  );
}
