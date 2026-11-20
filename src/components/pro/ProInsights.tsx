import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { Body, Card, H2, Intro, Label, Pill, Row, Section, Small } from '@/components/ui';
import { INSIGHT_SCOPES } from '@/lib/accessLog';
import { everyoneReleased } from '@/lib/chatRelease';
import { dayKey, fmtDay, relTime } from '@/lib/dates';
import { serverNowMs } from '@/lib/serverClock';
import type { CaseRow } from '@/store/useCaseload';
import type { Scope } from '@/types';
import { colors, space, textColor } from '@/theme';

const WIN = { closed: colors.muted, opening: colors.sunrise, open: colors.sage };

/** Family Insights (when the family shares everything they're built from, and has them on) and letters they shared. */
export function ProInsights({ row }: { row: CaseRow }) {
  const { t } = useTranslation('insights');
  const { t: tp } = useTranslation('pro');
  const { t: tl } = useTranslation('letters');
  const f = row.c.family;
  const name = row.lovedOne?.name ?? t('lovedOne');
  const ins = f.insights?.[0];
  const d = ins?.data;
  const letters = (f.letters ?? []).filter((l) => l.sharePro);
  const memberName = (id?: string | null) => f.members.find((m) => m.id === id)?.name ?? '';
  // Insights are built from all of these, so a practice reads them only when the family shares every one.
  const insightsShared = INSIGHT_SCOPES.every((k) => row.c.link.scopes[k]);
  // A family the practice pays for: Insights sum up everyone, so they arrive once everyone has signed its release.
  const waitingRelease = !!row.c.link.licensed && !everyoneReleased(f.members, f.chatReleases, row.c.link.orgId);
  // The family turned Insights off: the server stops giving them to the practice, and a copy on screen isn't shown.
  const insightsOff = f.insightsEnabled === false;

  return (
    <View style={{ gap: space(4) }}>
      {!insightsShared ? (
        <Intro icon="lock-closed">{tp('insightsNotShared')}</Intro>
      ) : waitingRelease ? (
        <Intro icon="lock-closed">{tp('insightsWaitingRelease')}</Intro>
      ) : insightsOff ? (
        <Intro icon="power">{tp('insightsTurnedOff')}</Intro>
      ) : !d ? (
        <Small>{tp('insightsNone')}</Small>
      ) : (
        <>
          <Card style={{ gap: space(2.5) }}>
            <Row style={{ justifyContent: 'space-between' }}>
              <Label>{t('updated', { when: relTime(ins.createdAt, new Date(serverNowMs())) })}</Label>
              <Pill text={t(`stage.${d.stage}`)} color={colors.plum} />
            </Row>
            {d.safety ? <Body style={{ color: colors.coralDeep, fontWeight: '700' }}>{d.safety}</Body> : null}
            <H2 style={{ fontSize: 16 }}>{d.headline}</H2>
          </Card>
          <Card style={{ gap: space(2) }}>
            <Row>
              <Ionicons name="sunny" size={18} color={WIN[d.window.state]} />
              <H2 style={{ fontSize: 15, flex: 1, color: textColor(WIN[d.window.state]) }}>{t(`window.headline.${d.window.state}`)}</H2>
              <Small>{t('window.confidence', { level: t(`confidence.${d.window.confidence}`) })}</Small>
            </Row>
            <Small style={{ color: colors.ink }}>{d.window.why}</Small>
            {d.window.signals.map((s) => (
              <Small key={s.quote} style={{ color: colors.ink, fontStyle: 'italic' }}>
                “{s.quote}” — {s.source}
              </Small>
            ))}
            <Label>{t('window.move')}</Label>
            <Small style={{ color: colors.ink }}>{d.window.move}</Small>
          </Card>
          {d.messengers.length ? (
            <Section title={t('messengers.title', { name })}>
              {d.messengers.map((m, i) => (
                <Small key={m.memberId} style={{ color: colors.ink }}>
                  {i + 1}. <Small style={{ fontWeight: '800', color: colors.ink }}>{memberName(m.memberId)}</Small> — {m.why}
                </Small>
              ))}
            </Section>
          ) : null}
          {d.drift.length ? (
            <Section title={t('drift')}>
              {d.drift.map((x) => (
                <Small key={x.title} style={{ color: colors.ink }}>
                  • <Small style={{ fontWeight: '800', color: colors.ink }}>{x.title}</Small> — {x.detail}
                </Small>
              ))}
            </Section>
          ) : null}
        </>
      )}

      <Section title={tp('lettersTitle')}>
        {letters.length === 0 ? <Small>{tp('lettersNone')}</Small> : null}
        {letters.map((l) => (
          <Card key={l.id} style={{ gap: space(1.5) }}>
            <Row style={{ justifyContent: 'space-between' }}>
              <H2 style={{ fontSize: 15, flex: 1 }}>{tp('letterFrom', { from: memberName(l.authorId), to: l.recipient || name })}</H2>
              <Pill text={tl(`status.${l.status}`)} color={l.status === 'ready' ? colors.sage : colors.muted} />
            </Row>
            <Small>{fmtDay(dayKey(new Date(l.updatedAt)))}</Small>
            <Body>{l.body}</Body>
            {l.feedback ? <Pill text={tl(`fb.tone.${l.feedback.tone}`)} icon="sparkles" color={colors.plum} /> : null}
          </Card>
        ))}
      </Section>
    </View>
  );
}
