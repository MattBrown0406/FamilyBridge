import { Ionicons } from '@expo/vector-icons';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { openWhenReady } from '@/lib/openLater';
import { Body, Button, Card, H2, Pill, Row, Section, Small } from '@/components/ui';
import { dayKey, fmtDayYear, relTime } from '@/lib/dates';
import { fileSize, releaseState, type ReleaseState } from '@/lib/documentRules';
import { documentUrl, canOpenDocument } from '@/lib/documents';
import { useFamily } from '@/store/FamilyStore';
import type { CaseRow } from '@/store/useCaseload';
import { colors, space } from '@/theme';
import type { FamilyDocument } from '@/types';

const STATE_COLOR: Record<ReleaseState, string> = { active: colors.sage, expired: colors.muted, revoked: colors.coral };

/**
 * What a family chose to put in front of this practice: documents shared with their professional, and releases of
 * information that name the practice. The server sends nothing else (documents_read, releases_read).
 */
export function ProDocuments({ row }: { row: CaseRow }) {
  const { t } = useTranslation('documents');
  const { mode } = useFamily();
  const demo = mode !== 'pro';
  const f = row.c.family;
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [unopened, setUnopened] = useState<{ id: string; text: string } | null>(null);
  // A family the practice pays for: every document the database lets through (family-shared ones, and private ones under
  // their owner's release); otherwise only what the family chose to share.
  const docs = (f.documents ?? []).filter((d) => row.c.link.licensed || (d.sharePro && d.audience !== 'mine')).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const releases = (f.releases ?? []).filter((r) => r.orgId === row.c.link.orgId).sort((a, b) => b.signedAt.localeCompare(a.signedAt));
  const today = dayKey();
  const name = (id: string) => f.members.find((m) => m.id === id)?.name ?? t('docs.someone');

  const open = async (d: FamilyDocument) => {
    setProblem(null);
    setUnopened(null);
    if (!canOpenDocument(d.path, demo)) return setUnopened({ id: d.id, text: t('errors.demoOpen') });
    setBusy(d.id);
    // Opened from the tap itself: on the web a window opened after the wait for the link would be blocked.
    const opened = await openWhenReady(documentUrl(d.path, { demo, familyId: row.c.link.familyId }));
    setBusy(null);
    if (!opened) setUnopened({ id: d.id, text: t(demo ? 'errors.demoOpen' : 'errors.open') });
  };

  return (
    <Section title={t('pro.title')}>
      {problem ? <Card tint={colors.coralSoft}><Body>{problem}</Body></Card> : null}
      {!docs.length && !releases.length ? <Small>{t('pro.none')}</Small> : null}
      {releases.map((r) => {
        const st = releaseState(r, today);
        return (
          <Card key={r.id} style={{ gap: space(1.5) }}>
            <Row style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
              <View style={{ flex: 1, gap: 2 }}>
                <H2 style={{ fontSize: 15 }}>{t('pro.release', { name: r.signedName })}</H2>
                <Small>{t('release.signedBy', { name: r.signedName, date: fmtDayYear(dayKey(new Date(r.signedAt))) })}</Small>
              </View>
              <Pill text={t(`release.state.${st}`)} color={STATE_COLOR[st]} />
            </Row>
            <Small style={{ color: colors.ink }}>{t('release.mayTalkWith', { names: r.recipientNames })}</Small>
            <Small style={{ color: colors.ink }}>{t('release.about2', { info: r.info.map((k) => t(`release.info.${k}`)).join('; ') })}</Small>
            <Small>{t(st === 'revoked' ? 'release.revokedOn' : st === 'expired' ? 'release.endedOn' : 'release.endsOn', { date: fmtDayYear(st === 'revoked' && r.revokedAt ? dayKey(new Date(r.revokedAt)) : r.expiresOn) })}</Small>
          </Card>
        );
      })}
      {docs.map((d) => (
        <Card key={d.id} style={{ gap: space(1.5) }}>
          <Row style={{ alignItems: 'flex-start' }}>
            <Ionicons name={d.mime === 'application/pdf' ? 'document-text' : 'image'} size={20} color={colors.bridge} />
            <View style={{ flex: 1, gap: 2 }}>
              <Body style={{ fontWeight: '700' }}>{d.title}</Body>
              <Small>{t('docs.meta', { name: name(d.uploadedBy), when: relTime(d.createdAt), size: fileSize(d.sizeBytes) })}</Small>
            </View>
            <Pill text={t(`category.${d.category}`)} color={colors.plum} />
          </Row>
          <Button small kind="secondary" icon="open-outline" title={busy === d.id ? t('common:actions.oneMoment') : t('docs.open')} disabled={!!busy} onPress={() => open(d)} />
          {unopened?.id === d.id ? <Small style={{ color: colors.coralDeep }}>{unopened.text}</Small> : null}
        </Card>
      ))}
      <Small>{t(row.c.link.licensed ? 'pro.noteLicensed' : 'pro.note')}</Small>
    </Section>
  );
}
