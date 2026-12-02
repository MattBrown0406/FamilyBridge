import { isFamilyHelper } from '@/data/tools';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { Body, Button, Card, H2, Intro, Progress, Row, Small } from '@/components/ui';
import { useStageChanges } from '@/components/outcomes/useStageChanges';
import { fmtDayYear } from '@/lib/dates';
import { familyOutcomes, type HeldCount, STAGE_REREAD_MS, stageHistoryBehind } from '@/lib/outcomes7';
import { useFamily } from '@/store/FamilyStore';
import { colors, space } from '@/theme';

const pct = (rate: number | null) => (rate === null ? '–' : `${Math.round(rate * 100)}%`);

/**
 * "Our progress": the family's own outcomes — how much the family agrees (Alignment Check), lines held, and when
 * treatment started. Everyone in the family sees it; nothing here is shared beyond what the family already shares.
 */
export function FamilyOutcomes() {
  const { t, i18n } = useTranslation('outcomes');
  const { state, mode, me } = useFamily();
  const demo = mode === 'demo';
  const synced = mode === 'synced' && !!state.familyId;
  // The stage is changed on another screen (Family Members) while this one stays open underneath: back here, the
  // history is read again.
  const [again, setAgain] = useState(0);
  const opened = useRef(false);
  useFocusEffect(useCallback(() => {
    if (opened.current) setAgain((n) => n + 1);
    opened.current = true;
  }, []));
  const { changes, loading: reading } = useStageChanges(state.familyId ? [state.familyId] : [], synced, state.stage, again);
  // A read that came in before the save of the stage it should show (outcomes7.ts: stageHistoryBehind): read again, a
  // few times, and say "loading" meanwhile instead of a treatment line that is about to change.
  const [tries, setTries] = useState({ stage: state.stage, n: 0 });
  const tried = tries.stage === state.stage ? tries.n : 0;
  const behind = synced && !reading && stageHistoryBehind(state.stage, changes) && tried < STAGE_REREAD_MS.length;
  useEffect(() => {
    if (!behind) return;
    const timer = setTimeout(() => {
      setTries({ stage: state.stage, n: tried + 1 });
      setAgain((n) => n + 1);
    }, STAGE_REREAD_MS[tried]);
    return () => clearTimeout(timer);
  }, [behind, tried, state.stage, changes]);
  const loading = reading || behind;
  const o = useMemo(() => familyOutcomes(state, synced ? changes : null, { demo }), [state, synced, changes, demo]);
  const monthName = (m: string) => new Date(`${m}-15T12:00:00Z`).toLocaleDateString(i18n.language, { month: 'long', year: 'numeric', timeZone: 'UTC' });
  // A family helper (not the person in recovery, not a professional): the Alignment Check is theirs.
  const helper = isFamilyHelper(me.role);

  const a = o.alignment;
  const l = o.lines;
  const tr = o.treatment;
  const heldLine = (key: 'recent' | 'earlier', c: HeldCount) =>
    c.held + c.broken ? t(`lines.${key}`, { held: c.held, count: c.held + c.broken, rate: pct(c.rate) }) : t(key === 'recent' ? 'lines.noRecent' : 'lines.noEarlier');

  return (
    <View style={{ gap: space(3) }}>
      <Intro icon="trending-up" color={colors.sage}>
        {t('intro')}
      </Intro>

      <Card style={{ gap: space(2) }}>
        <H2 style={{ fontSize: 17 }}>{t('alignment.title')}</H2>
        <Small style={{ color: colors.ink }}>{t('alignment.body')}</Small>
        {a.latest ? (
          <View style={{ gap: space(1.5) }}>
            <Body style={{ fontSize: 22, fontWeight: '900' }}>{t('alignment.score', { score: a.latest.score })}</Body>
            {a.previous && a.change !== null ? (
              <Small style={{ color: colors.ink }}>
                {t(a.change > 0 ? 'alignment.up' : a.change < 0 ? 'alignment.down' : 'alignment.same', { points: Math.abs(a.change), month: monthName(a.previous.round) })}
              </Small>
            ) : null}
            {a.points.slice(-6).map((p) => (
              <View key={p.round} style={{ gap: 2 }}>
                <Row style={{ justifyContent: 'space-between' }}>
                  <Small>{monthName(p.round)}</Small>
                  <Small style={{ fontWeight: '700' }}>{t('alignment.score', { score: p.score })}</Small>
                </Row>
                <Progress value={p.score / 100} color={colors.sage} />
              </View>
            ))}
          </View>
        ) : (
          <Small>{helper ? t('alignment.empty') : t('alignment.emptyRecovery')}</Small>
        )}
        {helper ? <Button small kind="secondary" icon="people" title={t('alignment.open')} onPress={() => router.push('/tools/alignment-check')} /> : null}
      </Card>

      <Card style={{ gap: space(2) }}>
        <H2 style={{ fontSize: 17 }}>{t('lines.title')}</H2>
        <Small style={{ color: colors.ink }}>{t('lines.body')}</Small>
        {l.total.held + l.total.broken ? (
          <View style={{ gap: space(1.5) }}>
            <Body style={{ fontWeight: '800' }}>{heldLine('recent', l.recent)}</Body>
            <Small>{heldLine('earlier', l.earlier)}</Small>
            {l.byMonth.filter((m) => m.held + m.broken).map((m) => (
              <View key={m.month} style={{ gap: 2 }}>
                <Small>{t('lines.monthHeld', { month: monthName(m.month), held: m.held, broken: m.broken })}</Small>
                <Progress value={m.rate ?? 0} color={colors.bridge} />
              </View>
            ))}
          </View>
        ) : (
          <Small>{t('lines.empty')}</Small>
        )}
        <Button small kind="secondary" icon="shield-checkmark" title={t('lines.open')} onPress={() => router.push('/tools/boundaries')} />
      </Card>

      <Card style={{ gap: space(2) }}>
        <H2 style={{ fontSize: 17 }}>{t('treatment.title')}</H2>
        {synced && loading ? (
          <Small>{t('loading')}</Small>
        ) : (
          <View style={{ gap: space(1) }}>
            {tr.status === 'started' && tr.startedOn ? (
              <>
                <Body style={{ fontWeight: '800' }}>{t('treatment.started', { day: fmtDayYear(tr.startedOn) })}</Body>
                {tr.daysToStart !== null ? <Small>{t('treatment.startedAfter', { count: tr.daysToStart })}</Small> : null}
                {tr.stage === 'active' ? <Small style={{ color: colors.ink }}>{t('treatment.nowActive')}</Small> : null}
              </>
            ) : (
              <Body>{t(`treatment.${tr.status}`)}</Body>
            )}
          </View>
        )}
        {tr.status === 'notYet' && helper ? (
          <Button small kind="secondary" icon="people-circle" title={t('treatment.openSettings')} onPress={() => router.push('/tools/family')} />
        ) : null}
      </Card>
    </View>
  );
}
