import { router } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useTogether } from '@/components/together/useTogether';
import { Body, Button, Card, Chips, H2, Label, Section, Small } from '@/components/ui';
import { impact, monthKey, priorities } from '@/lib/familyPrograms';
import { analyzeRound } from '@/lib/together';
import { useFamily } from '@/store/FamilyStore';
import { colors, space } from '@/theme';
import type { ProgramProps } from './usePrograms';

const routes = {
  alignment: '/tools/alignment-check', meetings: '/tools/family-meeting', held: '/tools/boundaries',
  load: '/tools/family-programs?view=caregiver', goals: '/tools/goals',
} as const;
const fields = Object.keys(routes) as (keyof typeof routes)[];
export function Impact({ data: { steps }, today }: ProgramProps) {
  const { t } = useTranslation('journey');
  const { state } = useFamily();
  const { rounds } = useTogether();
  const [period, select] = useState<'last' | 'current'>('last');
  const month = monthKey(today, period === 'last' ? -1 : 0);
  const previous = monthKey(today, period === 'last' ? -2 : -1);
  const now = new Date();
  const metrics = (key: string) => {
    const round = rounds.find(r => r.round === key);
    // Earlier rounds may have used the other stage's questions.
    const stage = round?.counts.talkRecovery ? 'recovery' : round?.counts.serious ? 'active' : state.stage;
    return impact(state, steps, key, now, analyzeRound(round, stage)?.score ?? null);
  };
  const current = metrics(month);
  const prior = metrics(previous);
  const improved = fields.filter(k => {
    const a = prior[k], b = current[k];
    return a !== null && b !== null && (k === 'load' ? b < a : b > a);
  });
  const slipped = fields.filter(k => {
    const a = prior[k], b = current[k];
    return a !== null && b !== null && (k === 'load' ? b > a : b < a);
  });
  const format = (k: keyof typeof routes, m: typeof current) => {
    if (m[k] == null) return t('impact.none');
    if (k === 'goals') return m.goals + '/' + m.due;
    if (k === 'load') return m.load + '/9';
    return String(m[k]) + (k === 'held' || k === 'alignment' ? '%' : '');
  };
  return <>
    <Small>{t('impact.private')}</Small>
    <Chips options={['last', 'current'] as const} labels={{ last: t('impact.last'), current: t('impact.current') }}
      value={period} onChange={select} />
    <H2>{t('impact.compare', { month, previous })}</H2>
    {improved.length ? <Card tint={colors.sageSoft}>
      <Body>{t('impact.celebrate', { wins: improved.map(k => t('impact.wins.' + k)).join(' · ') })}</Body>
    </Card> : <Small>{t('impact.encourage')}</Small>}
    {period === 'last' && slipped.length ? <Card tint={colors.sunriseSoft}>
      <Body>{t('impact.attention', { areas: slipped.map(k => t('impact.labels.' + k)).join(' · ') })}</Body>
    </Card> : null}
    {fields.map(k => <Card key={k} style={{ gap: space(1) }}>
      <Label>{t('impact.labels.' + k)}</Label>
      <H2>{format(k, current)}</H2>
      <Small>{t('impact.prior', { previous, value: format(k, prior) })}</Small>
      <Small>{t('impact.detail.' + k, { entries: current.entries, logs: current.logs })}</Small>
    </Card>)}
    <Section title={t('impact.next')}>
      {priorities(current).map(k => <Button key={k} kind="secondary" title={t('impact.actions.' + k)}
        onPress={() => router.push(routes[k])} />)}
    </Section>
  </>;
}
