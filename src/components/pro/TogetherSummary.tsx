import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { Body, Card, type IconName, Label, Row, Small } from '@/components/ui';
import { recoveryMember } from '@/lib/scores';
import { analyzeRound, asksSince, currentPact, currentRound, hasSignedLatest, lessonOfWeek, oneVoice, signers, splitTopic, trackFor } from '@/lib/together';
import { colors, space } from '@/theme';
import type { FamilyState } from '@/types';

/** For the professional: how united the family is — alignment, pact, one voice, program and trust. */
export function TogetherSummary({ family: f }: { family: FamilyState }) {
  const { t } = useTranslation('together');
  const { t: tp } = useTranslation('program');
  const name = recoveryMember(f)?.name?.split(' ')[0] || t('lovedOne');
  const rounds = f.alignmentMap ?? [];
  const current = analyzeRound(rounds.find((r) => r.round === currentRound()) ?? rounds[0], f.stage);
  const split = splitTopic(current);
  const pact = currentPact(f);
  const who = signers(f);
  const signed = who.filter((m) => hasSignedLatest(f, m.id)).length;
  const voice = oneVoice(asksSince(f, 7));
  const lesson = lessonOfWeek(f);
  const earned = f.trustSteps.filter((x) => x.status === 'earned').length;
  const lines: { icon: IconName; text: string }[] = [
    { icon: 'flag', text: `${t('stage.label')}: ${t(`stage.${f.stage}.name`)}` },
    { icon: 'git-network', text: current?.score != null ? `${t('hub.alignment')}: ${current.score}${split ? ` · ${t('hub.splitOn', { topics: t(`map.topic.${split.key}`) })}` : ''}` : t('hub.alignmentEmpty') },
    { icon: 'ribbon', text: pact ? `${t('hub.pact')}: ${signed}/${who.length} · v${pact.version}` : t('hub.pactNone') },
  ];
  if (voice.total) lines.push({ icon: 'hand-left', text: t('hub.oneVoiceSub', { count: voice.total, together: voice.together }) });
  if (f.programStartedAt) lines.push({ icon: 'school', text: `${t('hub.lesson')}: ${tp(`tracks.${trackFor(f.stage)}.lessons.${lesson}.title`, { name })}` });
  if (f.trustSteps.length) lines.push({ icon: 'trending-up', text: t('hub.trustSub', { count: earned }) });
  return (
    <Card tint={colors.plumSoft} style={{ gap: space(2) }}>
      <Label>{t('pro.title')}</Label>
      {lines.map((l, i) => (
        <Row key={i} style={{ alignItems: 'flex-start' }}>
          <View style={{ width: 20, alignItems: 'center' }}>
            <Ionicons name={l.icon} size={16} color={colors.plum} />
          </View>
          <Body style={{ flex: 1 }}>{l.text}</Body>
        </Row>
      ))}
      <Small>{t('pro.note')}</Small>
    </Card>
  );
}
