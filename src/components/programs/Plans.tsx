import { router, type Href } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { usePlus } from '@/components/PlusUpsell';
import { Body, Button, Card, Chips, Field, H2, Label, Progress, Section, Small } from '@/components/ui';
import { focusTools, suggestedTrack, tracks, type Track } from '@/lib/familyPrograms';
import { useFamily } from '@/store/FamilyStore';
import { colors, space } from '@/theme';
import { FAMILY_FOCUSES, type FamilyFocus } from '@/types';
import type { ProgramProps } from './usePrograms';

const gap = { gap: space(2) };
const open = (tool: string) => router.push(('/tools/' + tool) as Href);
const days = [1, 2, 3, 4, 5, 6, 7];
const weeks = [1, 2, 3, 4, 5];
const stages = [1, 2, 3, 4];

export function Reset({ data: { steps }, save, busy }: ProgramProps) {
  const { t } = useTranslation('journey');
  const { state } = useFamily();
  const plus = usePlus();
  const [picked, pick] = useState<FamilyFocus>(state.focus ?? (state.stage === 'treatment' ? 'treatment' : state.stage === 'recovery' ? 'relapse' : 'talking'));
  const focus = (steps.reset1 as FamilyFocus | undefined) ?? picked;
  const [notes, setNotes] = useState<Record<number, string>>({});
  const next = days.find(n => steps['reset' + n] === undefined);
  const completed = days.filter(n => steps['reset' + n] !== undefined);
  const focusLabel = (k: FamilyFocus) => t('auth:onboarding.focus.' + k);
  const tools = ['', focusTools[focus], 'alignment-check', 'boundaries', 'talk-plan', 'pact', 'support', 'family-meeting'];
  const roadTools = ['', focusTools[focus], 'boundaries', 'program', 'family-meeting', 'family-programs?view=impact'];
  const sample = focus === 'money' ? 'money' : focus === 'boundaries' ? 'housing' : 'ride';
  return <>
    <Card tint={colors.sunriseSoft} style={gap}>
      <Label>{t('reset.progress', { n: completed.length })}</Label>
      <Progress value={completed.length / 7} color={colors.sunrise} />
      <Body>{t('reset.stage.' + state.stage)}</Body>
      <Small>{t('reset.privacy')}</Small>
    </Card>
    {next ? <Card style={gap}>
      <Label>{t('reset.day', { n: next })}</Label>
      <H2>{t('reset.days.' + next + '.title')}</H2>
      <Body>{t('reset.days.' + next + '.prompt', { focus: focusLabel(focus) })}</Body>
      {next === 1 ? <Chips options={FAMILY_FOCUSES} value={picked} onChange={pick} disabled={busy}
        labels={Object.fromEntries(FAMILY_FOCUSES.map(k => [k, focusLabel(k)]))} /> :
        <Field multiline maxLength={280} editable={!busy} label={t('reset.note')} value={notes[next] ?? ''}
          onChangeText={value => setNotes({ ...notes, [next]: value })} />}
      <Button kind="secondary" icon="open-outline" title={t('reset.days.' + next + '.tool')} onPress={() => open(tools[next])} />
      {next === 5 ? <Button kind="ghost" title={t('simulator.title')} onPress={() => open('family-programs?view=simulator')} /> : null}
      <Button title={t('reset.finish', { n: next })} disabled={busy}
        onPress={() => save({ op: 'set', key: 'reset' + next, value: next === 1 ? picked : notes[next]?.trim() ?? '' })} />
    </Card> : <Section title={t('reset.road')}>
      <Card tint={colors.sageSoft} style={gap}>
        <H2>{focusLabel(focus)}</H2>
        <Body>{t('reset.focus.' + focus)}</Body>
        <Small>{t('reset.sample', { scenario: t('simulator.' + sample + '.question') })}</Small>
        <Button kind="secondary" title={t('programLink')} onPress={() => open('program')} />
      </Card>
      {weeks.map(n => {
        const key = 'road' + n;
        const done = steps[key] !== undefined;
        return <Card key={key} style={gap}>
          <Label>{t('reset.week.' + n)}</Label>
          <Body>{n === 1 ? t('reset.focus.' + focus) : t('reset.roadmap.' + n, { focus: focusLabel(focus) })}</Body>
          <Button small kind="secondary" title={t('open')} onPress={() => open(roadTools[n])} />
          {plus ? <Button small kind={done ? 'success' : 'primary'} disabled={busy} title={t(done ? 'undo' : 'done')}
            onPress={() => save(done ? { op: 'clear', key } : { op: 'set', key, value: 'done' })} /> : null}
        </Card>;
      })}
      {!plus ? <Card tint={colors.sunriseSoft} style={gap}>
        <Body>{t('reset.plus')}</Body>
        <Button icon="star" title={t('plus')} onPress={() => open('subscription')} />
      </Card> : null}
    </Section>}
    {completed.length ? <Section title={t('reset.review')}>
      {completed.map(n => <View key={n} style={gap}>
        <Body>✓ {t('reset.days.' + n + '.title')}</Body>
        <Small>{n === 1 ? focusLabel(focus) : steps['reset' + n]}</Small>
      </View>)}
      {next || !weeks.some(n => steps['road' + n] !== undefined) ?
        <Button kind="ghost" title={t('reset.reopen')} disabled={busy} onPress={() => {
          const n = completed[completed.length - 1];
          if (n === 1) pick(focus);
          else setNotes({ ...notes, [n]: steps['reset' + n] });
          save({ op: 'clear', key: 'reset' + n });
        }} /> : null}
    </Section> : null}
  </>;
}

const trackTool: Record<Track, string> = {
  prepare: 'treatment-plan', home: 'aftercare', month: 'family-meeting', work: 'goals',
  finances: 'finances', return: 'relapse-plan', six: 'trust', year: 'wins',
};

export function Transitions({ data: { steps }, today, save, busy }: ProgramProps) {
  const { state } = useFamily();
  const { t } = useTranslation('journey');
  const suggested = suggestedTrack(state, today);
  const [selected, select] = useState<Track>();
  const track = selected ?? suggested;
  const title = (k: Track) => t('transitions.' + k + '.title');
  const prefix = 'transitions.' + track + '.';
  const count = stages.filter(n => steps[track + n]).length;
  return <>
    <Small>{t('transitions.suggested', { name: title(suggested) })}</Small>
    <Chips options={tracks} value={track} onChange={select} labels={Object.fromEntries(tracks.map(k => {
      const n = stages.filter(i => steps[k + i]).length;
      return [k, title(k) + (n ? ' · ' + n + '/4' : '')];
    }))} />
    <Card tint={colors.bridgeSoft} style={gap}>
      <H2>{title(track)}</H2>
      <Body>{t(prefix + 'talk')}</Body>
      <Button kind="secondary" title={t('transitions.practice')} onPress={() => open('talk-plan')} />
      <Small>{t('transitions.private', { n: count })}</Small>
      <Progress value={count / 4} />
    </Card>
    {stages.map(n => {
      const key = track + n;
      const done = !!steps[key];
      return <Card key={key} style={gap}>
        <Label>{t('transitions.' + (track === 'home' || track === 'return' ? 'urgent' : 'week') + '.' + n)}</Label>
        <Body>{t(prefix + n)}</Body>
        {n === 2 ? <Button small kind="secondary" title={t('transitions.boundary')} onPress={() => open('boundaries')} /> : null}
        {n === 1 ? <Button small kind="secondary" title={t('open')} onPress={() => open(trackTool[track])} /> : null}
        <Button kind={done ? 'success' : 'primary'} small disabled={busy} title={t(done ? 'undo' : 'done')}
          onPress={() => save(done ? { op: 'clear', key } : { op: 'set', key, value: today })} />
      </Card>;
    })}
    {count === 4 ? <Button icon="people" title={t('transitions.review')} onPress={() => open('family-meeting')} /> : null}
    <Button kind="ghost" title={t('safety')} onPress={() => open('crisis')} />
  </>;
}
