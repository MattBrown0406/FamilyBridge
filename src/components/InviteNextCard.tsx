import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Text } from 'react-native';
import { useEasyView } from '@/components/EasyView';
import { Button, Card, H2, Label, Row, Small } from '@/components/ui';
import { inviteLink } from '@/lib/links';
import { dismissInviteCard, inviteCardDismissed } from '@/lib/pendingConnect';
import { shareText } from '@/lib/shareText';
import { track } from '@/lib/usage';
import { useFamily } from '@/store/FamilyStore';
import { colors, space } from '@/theme';

/** Whether anyone else in the family has an account yet, or is waiting to be let in. */
export const aloneInFamily = (members: { id: string; userId?: string; left?: boolean; role: string }[], meId: string, pending = 0) =>
  !pending && !members.some((m) => m.id !== meId && m.userId && !m.left && m.role !== 'professional');

/**
 * FamilyBridge needs two or more of the family: while this person is the only one with an account, the family's invite
 * link and code are the first thing on Today (the same share as Family Members), until they put it away. The "Invite
 * your family" to-do below stays until someone joins.
 */
export function InviteNextCard() {
  const { t } = useTranslation('family');
  const { state, me, mode } = useFamily();
  const { on: easy } = useEasyView();
  const familyId = state.familyId;
  // Unknown until read: nothing shows rather than a card that blinks away.
  const [dismissed, setDismissed] = useState<boolean | null>(null);
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  useEffect(() => {
    let live = true;
    void inviteCardDismissed(familyId).then((d) => {
      if (live) setDismissed(d);
    });
    return () => {
      live = false;
    };
  }, [familyId]);
  const code = state.inviteCode;
  if (mode !== 'synced' || me.role === 'professional' || !code || dismissed !== false) return null;
  if (!aloneInFamily(state.members, me.id, state.pendingMembers?.length ?? 0)) return null;
  const link = inviteLink(code);
  // 7.0: the person in recovery gets an invite that says what's in it for them (no one in recovery has an account yet:
  // this card shows only while this person is the only one with an account).
  const recoveryInvite = me.role !== 'recovery';
  const share = (message = t('shareMessageLink', { code, link })) => {
    void shareText(message).then((r) => {
      if (r !== 'failed') track('family_invited');
      setCopied(r === 'copied');
      setCopyFailed(r === 'failed');
    });
  };
  const later = () => {
    setDismissed(true);
    void dismissInviteCard(familyId);
  };
  return (
    <Card tint={colors.bridgeSoft} style={{ gap: space(2), borderColor: `${colors.bridge}55` }}>
      <Label>{t('next.label')}</Label>
      <Small style={{ color: colors.ink }}>{t('next.body')}</Small>
      <Small style={{ color: colors.ink, fontWeight: '700' }}>{t('inviteCode')}</Small>
      <H2 style={{ fontSize: 28, letterSpacing: 4, color: colors.bridgeDeep }}>{code}</H2>
      <Text selectable style={{ color: colors.bridgeDeep, fontWeight: '700', fontSize: 13 }}>{link}</Text>
      {/* Easy view has no Tools tab: Our Professionals is at the bottom of its Home. */}
      <Small>{t(easy ? 'next.relativesOnlyEasy' : 'next.relativesOnly')}</Small>
      <Row style={{ gap: space(2), flexWrap: 'wrap' }}>
        <Button small icon="share-outline" title={t('shareInvite')} onPress={() => share()} />
        <Button small kind="ghost" title={t('next.later')} onPress={later} />
      </Row>
      {recoveryInvite ? (
        <>
          <Small style={{ color: colors.ink }}>{t('recovery:invite.why')}</Small>
          <Button small kind="secondary" icon="heart-outline" title={t('recovery:invite.button')} onPress={() => share(t('recovery:invite.message', { code, link }))} style={{ alignSelf: 'flex-start' }} />
        </>
      ) : null}
      {copied ? <Small style={{ color: colors.ink }}>{t('copiedTitle')} · {t('copiedBody')}</Small> : null}
      {copyFailed ? <Small style={{ color: colors.coralDeep }}>{t('copyFailed')}</Small> : null}
    </Card>
  );
}
