import { router } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { usePlus } from '@/components/PlusUpsell';
import { Body, Button, Card, Chips, H2, Label, Row, Section, Small } from '@/components/ui';
import { addDays, dayKey, fmtDay, parseDay } from '@/lib/dates';
import { consensus, loadLevel, roundKey, scenarios, slots, tasks, type Scenario, type Shift } from '@/lib/familyPrograms';
import { useFamily } from '@/store/FamilyStore';
import { colors, space } from '@/theme';
import type { ProgramProps } from './usePrograms';

const gap = { gap: space(2) };
const choices = [0, 1, 2];
export function Simulator({ today, data, save, busy }: ProgramProps) {
  const { state } = useFamily();
  const { t } = useTranslation('journey');
  const plus = usePlus();
  const [topic, choose] = useState<Scenario>('money');
  const [consent, setConsent] = useState<string>();
  const pact = state.pacts[0];
  const line = pact?.body.answers?.[topic]?.trim();
  const personal = plus && !!line && consent === topic + ':' + pact.version;
  const key = roundKey(today, topic, personal ? pact : undefined);
  const [selection, select] = useState<{ key: string; value: number }>();
  const selected = selection?.key === key ? selection.value : undefined;
  const vote = data.votes[key];
  const { total, agreed } = vote ? consensus(vote) : { total: 0, agreed: -1 };
  const prefix = 'simulator.' + topic + '.';
  const answer = (i: number) => personal && i === 2 ? t('simulator.follow') : t(prefix + 'a' + i);
  return <>
    <Small>{t('simulator.how', { month: today.slice(0, 7) })}</Small>
    <Chips options={scenarios} value={topic} onChange={choose} disabled={busy}
      labels={Object.fromEntries(scenarios.map(k => [k, t('simulator.' + k + '.title')]))} />
    <Card style={gap} tint={colors.bridgeSoft}>
      <H2>{t(prefix + 'question')}</H2>
      {personal ? <><Label>{t('simulator.version', { n: pact.version })}</Label><Body>{line}</Body></> : null}
      {plus && line ? <>
        <Small>{t('simulator.consent')}</Small>
        <Button kind="secondary" disabled={busy} title={t(personal ? 'simulator.standard' : 'simulator.personal')}
          onPress={() => setConsent(personal ? undefined : topic + ':' + pact.version)} />
      </> : <Button kind="secondary" title={t(plus ? 'simulator.create' : 'simulator.plus')}
        onPress={() => router.push(plus ? '/tools/pact' : '/tools/subscription')} />}
    </Card>
    {!vote ? <>
      {choices.map(i => <Button key={i} title={answer(i)} kind={selected === i ? 'success' : 'secondary'}
        icon={selected === i ? 'checkmark-circle' : 'ellipse-outline'} onPress={() => select({ key, value: i })} />)}
      <Small>{t('simulator.privacy')}</Small>
      <Button title={t('simulator.vote')} disabled={busy || selected === undefined}
        onPress={() => selected !== undefined && save({ op: 'answer', key, value: selected })} />
    </> : <Section title={t('simulator.results', { n: total })}>
      <Body>{t(total < 2 ? 'simulator.wait' : 'simulator.discuss')}</Body>
      {choices.map(i => <Card key={i} style={gap} tint={vote.answer === i ? colors.bridgeSoft : undefined}>
        <Label>{t('simulator.counts', { n: vote.counts[i], support: vote.support[i] })}</Label>
        <Body>{answer(i)}</Body>
        {vote.answer === i ? <Small>{t('simulator.mine')}</Small> : null}
        <Small>{personal && i === 2 ? t('simulator.pactEffect') : t(prefix + 'effect' + i)}</Small>
        {total > 1 ? <Button small kind={vote.endorse === i ? 'success' : 'secondary'} disabled={busy || vote.endorse === i}
          title={t(vote.endorse === i ? 'simulator.backed' : 'simulator.back')}
          onPress={() => save({ op: 'endorse', key, value: i })} /> : null}
      </Card>)}
      {agreed >= 0 ? <Card tint={colors.sageSoft} style={gap}>
        <Label>{t('simulator.agreed')}</Label><Body>{answer(agreed)}</Body>
        <Small>{t('simulator.practice')}</Small>
        <Button title={t('simulator.review')} onPress={() => router.push('/tools/pact')} />
      </Card> : <Button kind="secondary" title={t('simulator.meet')} onPress={() => router.push('/tools/family-meeting')} />}
    </Section>}
  </>;
}

const scale = ['0', '1', '2', '3'] as const;
export function Caregiver({ today, data: { steps, shifts }, save, busy }: ProgramProps) {
  const { t } = useTranslation('journey');
  const { member, me } = useFamily();
  const [answers, setAnswers] = useState<Partial<Record<number, typeof scale[number]>>>({});
  const [offset, setOffset] = useState(0);
  const [slot, setSlot] = useState<Shift['slot']>('morning');
  const [task, setTask] = useState<Shift['task']>('calls');
  const day = dayKey(addDays(parseDay(today), offset));
  const key = 'load:' + today;
  const score = choices.every(i => answers[i] !== undefined) ? choices.reduce((sum, i) => sum + Number(answers[i]), 0) : null;
  const saved = steps[key] === undefined ? null : Number(steps[key]);
  const show = score ?? saved;
  const labels = (options: readonly string[]) => Object.fromEntries(options.map(k => [k, t('caregiver.' + k)]));
  const scheduled = (date: string, time: Shift['slot']) =>
    shifts.some(s => (s.owner === me.id || s.volunteer === me.id) && s.day === date && s.slot === time);
  const duplicate = scheduled(day, slot);
  return <>
    <Small>{t('caregiver.private')}</Small>
    {choices.map(i => <Card key={i} style={gap}>
      <Body>{t('caregiver.q' + i)}</Body>
      <Chips options={scale} value={answers[i] ?? null} labels={labels(scale)} disabled={busy}
        onChange={value => setAnswers({ ...answers, [i]: value })} />
    </Card>)}
    {show !== null ? <Card style={gap} tint={colors.sageSoft}>
      <Label>{t('caregiver.score', { n: show })}</Label>
      <Body>{t('caregiver.' + loadLevel(show))}</Body>
      <Button kind="secondary" title={t('caregiver.support')} onPress={() => router.push('/tools/support')} />
      {score !== null && score !== saved ? <Button title={t('caregiver.save')} disabled={busy}
        onPress={() => save({ op: 'set', key, value: String(score) })} /> : null}
      {saved !== null ? <Button kind="ghost" disabled={busy} title={t('caregiver.remove', { n: saved })}
        onPress={() => save({ op: 'clear', key })} /> : null}
    </Card> : null}
    <Section title={t('caregiver.rotation')}>
      <Small>{t('caregiver.shared')}</Small>
      {shifts.map(s => {
        const mine = me.id === s.owner;
        const busySlot = scheduled(s.day, s.slot);
        const op = mine ? 'cancel' : s.volunteer ? 'release' : 'take';
        return <Card style={gap} key={[s.owner, s.day, s.slot].join('/')}>
          <Label>{fmtDay(s.day)} · {t('caregiver.' + s.slot)}</Label>
          <Body>{t('caregiver.needs', { name: member(s.owner)?.name, task: t('caregiver.' + s.task) })}</Body>
          <Small>{s.volunteer ? t('caregiver.covered', { name: member(s.volunteer)?.name }) : t('caregiver.waiting')}</Small>
          {mine || !s.volunteer || s.volunteer === me.id ?
            <Button small kind={op === 'take' ? 'primary' : 'secondary'} title={t('caregiver.' + (op === 'take' && busySlot ? 'posted' : op))}
              disabled={busy || (op === 'take' && busySlot)} onPress={() => save({ ...s, op })} /> : null}
        </Card>;
      })}
      <Card style={gap}>
        <H2>{t('caregiver.ask')}</H2>
        <Row wrap>
          <Button small kind="secondary" title={t('caregiver.prev')} disabled={!offset} onPress={() => setOffset(offset - 1)} />
          <Body>{fmtDay(day)}</Body>
          <Button small kind="secondary" title={t('caregiver.next')} disabled={offset >= 30} onPress={() => setOffset(offset + 1)} />
        </Row>
        <Chips options={slots} labels={labels(slots)} value={slot} onChange={setSlot} />
        <Chips options={tasks} labels={labels(tasks)} value={task} onChange={setTask} />
        <Button title={t(duplicate ? 'caregiver.posted' : 'caregiver.request')} disabled={busy || duplicate}
          onPress={() => save({ op: 'request', day, slot, task, owner: me.id })} />
      </Card>
    </Section>
  </>;
}
