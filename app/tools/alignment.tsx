import { Ionicons } from '@expo/vector-icons';
import { Stack, router, useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useTogether } from '@/components/together/useTogether';
import { Body, Button, Card, Empty, H2, Intro, Label, Pill, Row, Screen, Section, Small, TextCol } from '@/components/ui';
import { friendlyError } from '@/lib/errors';
import { uid } from '@/lib/id';
import { analyzeRound, myResponse, type TopicResult, type TopicStatus } from '@/lib/together';
import { useFamily } from '@/store/FamilyStore';
import { colors, radius, space, textColor } from '@/theme';

const STATUS_COLOR: Record<TopicStatus, string> = { aligned: colors.sage, split: colors.sunrise, apart: colors.coral };
const STATUS_ICON: Record<TopicStatus, 'checkmark-circle' | 'git-compare' | 'alert-circle'> = { aligned: 'checkmark-circle', split: 'git-compare', apart: 'alert-circle' };

/** How the family answered the Alignment Check: where you agree and where you're split — never who said what. */
export default function AlignmentMap() {
  const { t } = useTranslation('together');
  // Larger text (Dynamic Type / font scale) needs a taller history chart, or its labels spill above the card.
  const { fontScale } = useWindowDimensions();
  const { state, me, save, poll } = useFamily();
  const { lovedName, helper, current, previous, rounds, round } = useTogether();
  const [added, setAdded] = useState<string[]>([]);
  const [adding, setAdding] = useState<string | null>(null);
  const [addFailed, setAddFailed] = useState<{ key: string; message: string } | null>(null);
  // Holds off a second tap made before the re-render that disables the button.
  const inFlight = useRef(false);
  const mine = myResponse(state, me.id, round);
  // Each person's answers are private to them, so nothing live arrives when someone else answers: the family's map
  // comes with a read of the family, made each time this screen opens (nothing happens in the sample family).
  useFocusEffect(useCallback(() => {
    void poll();
  }, [poll]));

  if (!helper) {
    return (
      <Screen>
        <Stack.Screen options={{ title: t('map.title') }} />
        <Empty icon="people" title={t('map.title')} body={t('check.helpersOnly', { name: lovedName })} />
      </Screen>
    );
  }

  const label = (key: string, v: number) => t(`check.q.${key}.${Math.min(5, Math.max(1, Math.round(v)))}`);
  const toMeeting = (topic: TopicResult) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setAdding(topic.key);
    setAddFailed(null);
    const text = t('map.agendaItem', { topic: t(`check.q.${topic.key}.text`, { name: lovedName }) });
    void save((s) => (s.agenda.some((a) => !a.done && a.text === text) ? s : { ...s, agenda: [...s.agenda, { id: uid(), text, addedBy: me.id, done: false, source: 'alignment', helpersOnly: true }] })).then((refused) => {
      inFlight.current = false;
      setAdding(null);
      if (refused) return setAddFailed({ key: topic.key, message: friendlyError(refused) });
      setAdded((a) => [...a, topic.key]);
    });
  };
  const approach = current?.topics.filter((x) => x.kind === 'approach') ?? [];
  const feelings = current?.topics.filter((x) => x.kind === 'feeling') ?? [];
  const change = current?.score !== null && current?.score !== undefined && previous?.score !== null && previous?.score !== undefined ? current.score - previous.score : null;
  const history = rounds.map((r) => ({ round: r.round, score: analyzeRound(r, state.stage)?.score ?? null })).filter((x) => x.score !== null).reverse();

  return (
    <Screen>
      <Stack.Screen options={{ title: t('map.title') }} />
      <Intro icon="git-network" color={colors.plum}>{t('map.intro')}</Intro>

      <Card style={{ gap: space(3) }}>
        <Row wrap style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
          <TextCol style={{ gap: 2 }}>
            <Label>{t('map.score')}</Label>
            <Small>{t('map.scoreSub')}</Small>
            <Small>{t('map.respondents', { count: current?.respondents ?? 0 })}</Small>
          </TextCol>
          <View style={{ alignItems: 'flex-end' }}>
            <Text style={[styles.score, { color: textColor(scoreColor(current?.score ?? null)) }]}>{current?.score ?? '—'}</Text>
            {change !== null ? <Small style={{ color: change >= 0 ? colors.sageDeep : colors.coralDeep, fontWeight: '700' }}>{t('hub.trend', { change: `${change >= 0 ? '+' : ''}${change}` })}</Small> : null}
          </View>
        </Row>
        <Button small kind={mine ? 'secondary' : 'primary'} icon="create-outline" title={mine ? t('check.retake') : t('check.take')} onPress={() => router.push('/tools/alignment-check')} />
      </Card>

      {!current || current.respondents < 3 ? (
        <Card tint={colors.plumSoft}>
          <Body>{t('map.waiting')}</Body>
        </Card>
      ) : (
        <>
          <Section title={t('map.approach')}>
            {[...approach].sort((a, b) => b.max - b.min - (a.max - a.min)).map((x) => (
              <Card key={x.key} style={{ gap: space(2.5) }}>
                <Row wrap style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
                  <TextCol><Body style={{ fontWeight: '700' }}>{t(`check.q.${x.key}.text`, { name: lovedName })}</Body></TextCol>
                  <Pill text={t(`map.${x.status}`)} color={STATUS_COLOR[x.status]} icon={STATUS_ICON[x.status]} />
                </Row>
                <Spread counts={x.counts} color={STATUS_COLOR[x.status]} />
                <Small>{x.min === x.max ? t('map.same', { answer: label(x.key, x.min) }) : t('map.spread', { low: label(x.key, x.min), high: label(x.key, x.max) })}</Small>
                {x.status !== 'aligned' ? (
                  added.includes(x.key) ? (
                    <Pill text={t('map.added')} color={colors.sage} icon="checkmark" />
                  ) : (
                    <>
                      {addFailed?.key === x.key ? <Small style={{ color: colors.coralDeep }}>{addFailed.message}</Small> : null}
                      <Button small kind="secondary" icon="people-circle" title={adding === x.key ? t('common:actions.oneMoment') : t('map.talkAbout')} disabled={adding !== null} onPress={() => toMeeting(x)} />
                    </>
                  )
                ) : null}
              </Card>
            ))}
          </Section>

          <Section title={t('map.feelings')}>
            {feelings.map((x) => (
              <Card key={x.key} style={{ gap: space(2) }}>
                <Body style={{ fontWeight: '700' }}>{t(`check.q.${x.key}.text`, { name: lovedName })}</Body>
                <Spread counts={x.counts} color={colors.bridge} />
                <Small>{t('map.average', { answer: label(x.key, x.avg) })}</Small>
              </Card>
            ))}
          </Section>

          {current.needs.length ? (
            <Section title={t('map.needs')}>
              {current.needs.map((n, i) => (
                <Card key={i} tint={colors.sunriseSoft} style={{ flexDirection: 'row', gap: space(3) }}>
                  <Ionicons name="chatbox-ellipses" size={18} color={colors.sunrise} />
                  <Body style={{ flex: 1 }}>“{n}”</Body>
                </Card>
              ))}
            </Section>
          ) : null}
        </>
      )}

      <Section title={t('map.history')}>
        {history.length < 2 ? (
          <Small>{t('map.noHistory')}</Small>
        ) : (
          <Card style={{ flexDirection: 'row', alignItems: 'flex-end', gap: space(2), height: chartHeight(fontScale) }}>
            {history.map((h) => (
              <View key={h.round} style={{ flex: 1, alignItems: 'center', gap: 4, justifyContent: 'flex-end', height: '100%' }} accessibilityLabel={`${h.round}: ${h.score}`}>
                <Small style={{ fontWeight: '700', color: colors.ink }}>{h.score}</Small>
                {/* The bar is a share of the room between the two labels, so 76 and 100 differ and a high score stays in the card. */}
                <View style={{ flex: 1, width: '70%', justifyContent: 'flex-end' }}>
                  <View style={{ width: '100%', height: `${Math.max(6, h.score!)}%`, backgroundColor: scoreColor(h.score), borderRadius: 6 }} />
                </View>
                <Small>{h.round.slice(5)}</Small>
              </View>
            ))}
          </Card>
        )}
      </Section>

      <Section title={t('map.howItWorks')}>
        <Small>{t('map.howBody', { name: lovedName })}</Small>
      </Section>
    </Screen>
  );
}

/**
 * The history chart is a fixed height (each bar is a share of the room left between its two labels). The label rows
 * grow with the text size, so the chart grows with them: 140 at 1x, and 18 more per label row for each extra 1x of
 * font scale, which keeps the bars' room the same (62 pt inside the card's padding) at any size.
 */
export const chartHeight = (fontScale: number) => 140 + Math.round(36 * Math.max(0, fontScale - 1));

function scoreColor(score: number | null) {
  return score === null ? colors.muted : score >= 75 ? colors.sage : score >= 50 ? colors.sunrise : colors.coral;
}

/** Five columns — how many people chose each answer, lowest to highest. */
function Spread({ counts, color }: { counts: number[]; color: string }) {
  const most = Math.max(1, ...counts);
  return (
    <View style={styles.spread} accessibilityLabel={counts.join(', ')}>
      {counts.map((c, i) => (
        <View key={i} style={styles.col}>
          <View style={[styles.bar, { height: 6 + (c / most) * 30, backgroundColor: c ? color : colors.line }]} />
          <Text style={styles.n}>{c || ''}</Text>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  score: { fontSize: 40, fontWeight: '900', letterSpacing: -1 },
  spread: { flexDirection: 'row', gap: 6, alignItems: 'flex-end', minHeight: 52 },
  col: { flex: 1, alignItems: 'center', gap: 2, justifyContent: 'flex-end' },
  bar: { width: '100%', borderRadius: radius.sm },
  n: { fontSize: 11, color: colors.muted, fontWeight: '700', minHeight: 14 },
});
