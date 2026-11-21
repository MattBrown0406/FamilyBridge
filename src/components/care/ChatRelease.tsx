import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Share, View } from 'react-native';
import { ConfirmButton } from '@/components/ConfirmButton';
import { useOncePerRender } from '@/components/useBusy';
import { Body, Button, Card, Field, H2, Row, Sheet, Small } from '@/components/ui';
import { currentRelease, licensedPractices, releaseStatus, type LicensedPractice } from '@/lib/chatRelease';
import { dayKey, fmtDayYear } from '@/lib/dates';
import { shareText } from '@/lib/openLater';
import { useFamily } from '@/store/FamilyStore';
import { useCare } from '@/store/useCare';
import { colors, space } from '@/theme';
import type { ChatRelease, Member } from '@/types';

const PARAGRAPHS = ['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7', 'p8'] as const;

/** Each practice that pays for this family, with this member's standing answer to its release ([]: none applies). */
export function useMyReleases(): { practice: LicensedPractice; answer?: ChatRelease; me: Member }[] {
  const { state, me } = useFamily();
  if (!me || me.left) return [];
  return licensedPractices(state).map((practice) => ({ practice, answer: currentRelease(state.chatReleases, me.id, practice.orgId), me }));
}

/** The release itself: who shares what with whom, why, until when, how to take it back; signed with a typed name. */
export function ChatReleaseForm({ orgId, visible, onClose }: { orgId: string; visible: boolean; onClose: () => void }) {
  const { t } = useTranslation('careTeam');
  const mine = useMyReleases().find((x) => x.practice.orgId === orgId);
  const { answerChatRelease } = useCare();
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const once = useOncePerRender();
  if (!mine) return null;
  const practice = mine.practice.name;
  const vars = { practice, name: name.trim() || mine.me.name };
  const answer = once(async (a: 'signed' | 'declined') => {
    setBusy(true);
    setError(null);
    const e = await answerChatRelease(orgId, a, a === 'signed' ? name : undefined);
    setBusy(false);
    // Refused: the typed name stays, with why.
    if (e) return setError(e);
    setName('');
    onClose();
  });
  const copy = async () => {
    const text = [t('release.heading'), ...PARAGRAPHS.map((p) => t(`release.${p}`, vars)), t('release.familyWide', vars)].join('\n\n');
    const how = await shareText(text, (m) => Share.share({ message: m }));
    setNote(how === 'copied' ? t('release.copied') : how === 'failed' ? t('release.shareFailed') : null);
  };
  return (
    <Sheet visible={visible} onClose={onClose} title={t('release.title', { practice })}>
      <H2 style={{ fontSize: 17 }}>{t('release.heading')}</H2>
      {PARAGRAPHS.map((p) => (
        <Body key={p}>{t(`release.${p}`, vars)}</Body>
      ))}
      <Small style={{ color: colors.ink }}>{t('release.familyWide', { practice })}</Small>
      <Field label={t('release.nameLabel')} value={name} onChangeText={setName} autoCapitalize="words" autoComplete="name" maxLength={200} />
      {error ? <Small style={{ color: colors.coralDeep }}>{error}</Small> : null}
      <Button icon="create-outline" title={t('release.sign')} disabled={busy || !name.trim()} onPress={() => answer('signed')} />
      <Button kind="secondary" title={t('release.decline')} disabled={busy} onPress={() => answer('declined')} />
      <Button small kind="ghost" icon="share-outline" title={t('release.share')} onPress={copy} />
      {note ? <Small>{note}</Small> : null}
    </Sheet>
  );
}

/** Shown until this member answers each paying practice's release (one practice at a time). */
export function ChatReleasePrompt() {
  const { t } = useTranslation('careTeam');
  const waiting = useMyReleases().find((x) => !x.answer);
  const [open, setOpen] = useState<string | null>(null);
  if (!waiting) return null;
  const { orgId, name } = waiting.practice;
  return (
    <Card style={{ gap: space(2), borderColor: colors.bridge, borderWidth: 1 }}>
      <Body style={{ fontWeight: '700' }}>{t('release.cardTitle', { practice: name })}</Body>
      <Small>{t('release.cardBody', { practice: name })}</Small>
      <Button small icon="document-text-outline" title={t('release.open')} onPress={() => setOpen(orgId)} />
      <ChatReleaseForm orgId={orgId} visible={open === orgId} onClose={() => setOpen(null)} />
    </Card>
  );
}

const names = (ms: Member[]) => ms.map((m) => m.name).join(', ');

/** Whose things reach the practice, by name (the family sees everyone's answer). */
export function ReleaseWho({ orgId, practice }: { orgId: string; practice: string }) {
  const { t } = useTranslation('careTeam');
  const { state } = useFamily();
  const { shared, declined, waiting } = releaseStatus(state.members, state.chatReleases, orgId);
  return (
    <View style={{ gap: 2 }}>
      {shared.length ? <Small>{t('release.whoShares', { practice, names: names(shared) })}</Small> : null}
      {declined.length ? <Small>{t('release.whoDeclined', { names: names(declined) })}</Small> : null}
      {waiting.length ? <Small>{t('release.whoWaiting', { names: names(waiting) })}</Small> : null}
    </View>
  );
}

/** On a paying practice's page: this member's answer, everyone's, and a way to change it. */
export function ChatReleaseStatus({ orgId }: { orgId: string }) {
  const { t } = useTranslation('careTeam');
  const mine = useMyReleases().find((x) => x.practice.orgId === orgId);
  const { answerChatRelease } = useCare();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!mine) return null;
  const practice = mine.practice.name;
  const a = mine.answer;
  const date = a ? fmtDayYear(dayKey(new Date(a.answeredAt))) : '';
  return (
    <Card style={{ gap: space(2) }}>
      <Body style={{ fontWeight: '700' }}>{t('release.yourRelease')}</Body>
      {a?.answer === 'signed' ? <Small>{t('release.signedOn', { date, practice })}</Small> : null}
      {a?.answer === 'declined' ? <Small>{t('release.declinedOn', { date, practice })}</Small> : null}
      <ReleaseWho orgId={orgId} practice={practice} />
      <Row style={{ flexWrap: 'wrap', gap: 8 }}>
        {a?.answer === 'signed' ? (
          <ConfirmButton
            title={t('release.takeBack')}
            message={t('release.takeBackConfirm', { practice })}
            onConfirm={async () => setError(await answerChatRelease(orgId, 'declined'))}
          />
        ) : (
          <Button small icon="create-outline" title={t('release.signNow')} onPress={() => setOpen(true)} />
        )}
      </Row>
      {error ? <Small style={{ color: colors.coralDeep }}>{error}</Small> : null}
      <ChatReleaseForm orgId={orgId} visible={open} onClose={() => setOpen(false)} />
    </Card>
  );
}
