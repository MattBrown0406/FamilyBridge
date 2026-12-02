import { Stack } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Platform, Share, Text, View } from 'react-native';
import { Body, Button, Card, Intro, Label, Pill, Row, Screen, Section, Small, Stat } from '@/components/ui';
import { INTEGRITY_CHECK, INTEGRITY_CHECK_READY } from '@/data/integrityCheck';
import { dayKey } from '@/lib/dayKeys';
import { integrityWeek, linkStartedAt, outcomesReport, shiftMonth } from '@/lib/outcomes';
import { serverNowMs } from '@/lib/serverClock';
import { usePro } from '@/store/ProStore';
import { colors, space } from '@/theme';
import { ProNotLoaded } from '@/components/pro/ProNotLoaded';
import { ProofLines, proofLines } from '@/components/outcomes/PracticeOutcomes';
import { useStageChanges } from '@/components/outcomes/useStageChanges';
import { useFeature } from '@/lib/featureSwitches';
import { useFamily } from '@/store/FamilyStore';

const pct = (n: number | null) => (n === null ? '–' : `${Math.round(n * 100)}%`);

/** The practice's monthly outcomes report, and where each family is in the Blueprint 13-week Integrity Check. */
export default function OutcomesReportScreen() {
  const { t, i18n } = useTranslation('pro');
  const { pro } = usePro();
  const [month, setMonth] = useState(() => dayKey().slice(0, 7));
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  // "Copied" is about the month that was copied.
  useEffect(() => setCopied(false), [month]);
  // 7.0 outcomes proof: the stage history of the families connected now (the live practice only; the demo has none).
  const { mode } = useFamily();
  const proofOn = useFeature('practice_outcomes');
  const familyIds = useMemo(() => (pro ? pro.cases.filter((c) => c.link.kind !== 'crisis').map((c) => c.link.familyId) : []), [pro]);
  const { changes } = useStageChanges(familyIds, proofOn && mode === 'pro');
  const r = useMemo(() => (pro ? outcomesReport({ ...pro, stageChanges: changes }, month) : null), [pro, month, changes]);
  if (!pro || !r) return <ProNotLoaded title={t('report.title')} />;
  const thisMonth = dayKey().slice(0, 7);
  // The practice only loads live links, so SOS sessions are reported as those open now, on this month's report.
  // A crisis link stays in the list until it is cleaned up after its 24 hours, so count only those still open (by the
  // server's clock, which set the expiry: serverClock.ts).
  const sos = month === thisMonth ? pro.cases.filter((c) => c.link.kind === 'crisis' && (!c.link.expiresAt || new Date(c.link.expiresAt).getTime() > serverNowMs())).length : 0;
  const label = new Date(`${month}-15T12:00:00Z`).toLocaleDateString(i18n.language, { month: 'long', year: 'numeric', timeZone: 'UTC' });
  const name = pro.org.brandName || pro.org.name;
  // Numbers read as everywhere else in the app (src/lib/dates.ts): Spanish in the United States writes 2.2, where the
  // bare "es" gave "2,2 h" on a page whose other numbers ($1,499, 4.0/5) use a point.
  const numberLocale = i18n.language === 'es' ? 'es-US' : 'en-US';
  const reply = r.medianReplyHours === null ? '–' : t('report.hours', { count: Math.round(r.medianReplyHours * 10) / 10, hours: new Intl.NumberFormat(numberLocale, { maximumFractionDigits: 1 }).format(r.medianReplyHours) });
  const inCheck = pro.cases
    .filter((c) => c.link.kind !== 'crisis')
    .map((c) => ({ c, week: integrityWeek(linkStartedAt(c.link)) }))
    .filter((x): x is { c: (typeof pro.cases)[number]; week: number } => x.week !== null)
    .sort((a, b) => b.week - a.week);

  const text = [
    t('report.shareTitle', { name, month: label }),
    t('report.line.families', { count: r.families, added: r.newFamilies, engaged: r.engaged }),
    t('report.line.sessions', { attended: r.sessions.attended, missed: r.sessions.missed, rate: pct(r.sessions.rate) }),
    t('report.line.activity', { checkIns: r.checkIns, meetings: r.meetings, done: r.tasks.done, due: r.tasks.due }),
    r.tests.total ? t('report.line.tests', { negative: r.tests.negative, total: r.tests.total }) : null,
    t('report.line.reply', { reply }),
    r.medianDaysSober !== null ? t('report.line.sober', { days: r.medianDaysSober }) : null,
    sos ? t('report.line.sos', { count: sos }) : null,
    ...(proofOn ? proofLines(r.proof, t) : []),
    t('report.footnote'),
  ].filter(Boolean).join('\n');

  const share = async () => {
    if (Platform.OS === 'web') {
      try {
        await navigator.clipboard.writeText(text);
        setCopied(true);
        setCopyFailed(false);
      } catch {
        setCopied(false);
        setCopyFailed(true);
      }
    } else Share.share({ message: text }).catch(() => {});
  };

  return (
    <Screen>
      <Stack.Screen options={{ title: t('report.title') }} />
      <Intro icon="bar-chart" color={colors.bridge}>
        {t('report.intro')}
      </Intro>
      <Text style={{ textAlign: 'center', fontWeight: '800', fontSize: 17, color: colors.ink }}>{label.charAt(0).toUpperCase() + label.slice(1)}</Text>
      <Row style={{ justifyContent: 'space-between' }}>
        <Button small kind="ghost" icon="chevron-back" title={t('report.prev')} onPress={() => setMonth((m) => shiftMonth(m, -1))} />
        <Button small kind="ghost" icon="chevron-forward" title={t('report.next')} disabled={month >= thisMonth} onPress={() => setMonth((m) => shiftMonth(m, 1))} />
      </Row>

      <Row style={{ gap: space(2), flexWrap: 'wrap' }}>
        <View style={{ flex: 1, minWidth: 140 }}>
          <Stat icon="people" label={t('report.families')} value={String(r.families)} sub={t('report.newSub', { count: r.newFamilies })} />
        </View>
        <View style={{ flex: 1, minWidth: 140 }}>
          <Stat icon="pulse" color={colors.sage} label={t('report.engaged')} value={String(r.engaged)} sub={t('report.engagedSub')} />
        </View>
        <View style={{ flex: 1, minWidth: 140 }}>
          <Stat icon="calendar" color={colors.plum} label={t('report.attendance')} value={pct(r.sessions.rate)} sub={t('report.attendanceSub', { attended: r.sessions.attended, missed: r.sessions.missed })} />
        </View>
        <View style={{ flex: 1, minWidth: 140 }}>
          <Stat icon="chatbubbles" color={colors.sunrise} label={t('report.reply')} value={reply} sub={t('report.replySub')} />
        </View>
      </Row>

      <Card style={{ gap: space(1.5) }}>
        <Label>{t('report.activity')}</Label>
        <Body>{t('report.line.activity', { checkIns: r.checkIns, meetings: r.meetings, done: r.tasks.done, due: r.tasks.due })}</Body>
        {r.tests.total ? <Body>{t('report.line.tests', { negative: r.tests.negative, total: r.tests.total })}</Body> : null}
        {r.medianDaysSober !== null ? <Body>{t('report.line.sober', { days: r.medianDaysSober })}</Body> : null}
        {sos ? <Body>{t('report.line.sos', { count: sos })}</Body> : null}
        <Small>{t('report.footnote')}</Small>
      </Card>
      {proofOn ? <ProofLines proof={r.proof} /> : null}
      <Button small kind="secondary" icon={copied ? 'checkmark' : 'share-outline'} title={copied ? t('copied') : t('report.share')} onPress={share} />
      {copyFailed ? <Small style={{ color: colors.coralDeep }}>{t('common:errors.copyFailed')}</Small> : null}

      {/* Only once its content exists: until then it would read as an unfinished part of the app. */}
      {INTEGRITY_CHECK_READY ? (
      <Section title={t('report.integrity.title')}>
        <Card style={{ gap: space(2) }}>
          <Small style={{ color: colors.ink }}>{t('report.integrity.body')}</Small>
          {inCheck.length === 0 ? <Small>{t('report.integrity.none')}</Small> : null}
          {inCheck.map(({ c, week }) => {
            const w = INTEGRITY_CHECK[week - 1];
            return (
              <View key={c.link.id} style={{ gap: 2 }}>
                <Row style={{ justifyContent: 'space-between' }}>
                  <Text style={{ fontWeight: '700', color: colors.ink, flex: 1 }}>{c.family.familyName}</Text>
                  <Pill text={t('report.integrity.week', { week })} color={colors.bridge} />
                </Row>
                {w.focus ? <Small>{w.focus}</Small> : null}
              </View>
            );
          })}
        </Card>
      </Section>
      ) : null}
    </Screen>
  );
}
