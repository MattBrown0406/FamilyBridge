import { router } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { ConfirmButton } from '@/components/ConfirmButton';
import { Body, Button, Card, Chips, Field, H2, Label, Progress, Section, Small } from '@/components/ui';
import { addDays, dayKey, fmtDayYear, parseDay } from '@/lib/dates';
import { stageDates, type Pulse } from '@/lib/partnerPrograms';
import { colors, space } from '@/theme';
import { useFeature } from '@/lib/featureSwitches';
import { Aftercare } from './Aftercare';
import { BarrierHelp, ProgramGuide } from './ProgramGuide';
import type { Panel } from './usePartner';

const gap = { gap: space(2) };
const rating = ['1', '2', '3', '4', '5'] as const;
const questions = ['agreement', 'consistency', 'wellbeing'] as const;

export function EnrollmentPanel({ panel, staff }: { panel: Panel; staff: boolean }) {
  const { data, send, busy } = panel;
  const { t } = useTranslation('partners');
  const { enrollment: e, manager, eligible, live, academy } = data;
  const tracking = useFeature('aftercare_progress');
  const [site, setSite] = useState(e.site ?? '');
  const [day, setDay] = useState(e.discharge ?? dayKey(addDays(new Date(), 7)));
  const [guidance, setGuidance] = useState(e.guidance ?? '');
  const today = dayKey();
  const validDay =
    /^\d{4}-\d{2}-\d{2}$/.test(day) &&
    dayKey(parseDay(day)) === day &&
    day >= dayKey(addDays(new Date(), -90)) &&
    day <= dayKey(addDays(new Date(), 365));
  const milestones = e.discharge ? stageDates(e.discharge) : [];
  const total = milestones.filter((x) => e.milestones?.[x.step]).length;
  const canContact =
    live || e.alumni || (e.share && e.discharge && dayKey(addDays(parseDay(e.discharge), 100)) >= today);
  return (
    <>
      {!panel.demo && panel.link && (live || e.alumni) ? (
        <ProgramGuide
          org={panel.org}
          link={panel.link}
          staff={staff}
          alumni={!live}
          primary={eligible && e.primary && !!e.discharge}
        />
      ) : null}
      {eligible && (live || e.discharge) ? (
        <Section title={t('continuity')}>
          <Card style={gap} tint={colors.bridgeSoft}>
            {live ? <Body>{t(e.primary ? 'primary' : staff ? 'designate' : 'primaryNote')}</Body> : null}
            {manager && live ? (
              <ConfirmButton
                title={t(e.primary ? 'stopPrimary' : 'setPrimary')}
                kind="secondary"
                message={t('primaryConfirm')}
                disabled={busy}
                onConfirm={() => send({ op: 'primary', on: !e.primary })}
              />
            ) : null}
            {staff && e.primary && live ? (
              <>
                <Field label={t('date')} value={day} onChangeText={setDay} maxLength={10} />
                <Field
                  multiline
                  label={t('instructions')}
                  value={guidance}
                  onChangeText={setGuidance}
                  maxLength={1000}
                />
                {tracking && !panel.demo && e.discharge && day !== e.discharge ? (
                  <ConfirmButton
                    kind="secondary"
                    title={t('savePlan')}
                    message={t('tracking.dateChange')}
                    disabled={!validDay || busy}
                    onConfirm={() => send({ op: 'discharge', day, guidance })}
                  />
                ) : <Button
                  title={t('savePlan')}
                  disabled={!validDay || busy}
                  onPress={() => send({ op: 'discharge', day, guidance })}
                />}
              </>
            ) : null}
            {e.discharge ? (
              <>
                <Label>{t('dischargeOn', { day: fmtDayYear(e.discharge) })}</Label>
                {e.guidance ? <Body>{e.guidance}</Body> : null}
                {manager ? (
                  <>
                    <Small>{t('shareNote')}</Small>
                    <Button
                      kind="secondary"
                      title={t(e.share ? 'unshare' : 'share')}
                      disabled={busy}
                      onPress={() => send({ op: 'share', on: !e.share })}
                    />
                  </>
                ) : null}
                {staff && !e.milestones ? (
                  <Small>{t('private')}</Small>
                ) : (
                  <>
                    <Progress value={total / 5} />
                    <Small>{t('progress', { n: total })}</Small>
                  </>
                )}
              </>
            ) : null}
          </Card>
          {!panel.demo && panel.link && live && e.primary && e.discharge ? (
            <Aftercare
              key={panel.link + e.discharge}
              link={panel.link}
              staff={staff}
              barrierHelp={<BarrierHelp org={panel.org} link={panel.link} />}
            />
          ) : null}
          {milestones.map(({ step, date }) => {
            const done = !!e.milestones?.[step];
            return (
              <Card key={step} style={gap}>
                <Label>
                  {fmtDayYear(date)} · {t('phase.' + step)}
                </Label>
                <Body>{t('task.' + step)}</Body>
                {staff ? (
                  done ? (
                    <Small>✓ {t('done')}</Small>
                  ) : null
                ) : (
                  <Button
                    small
                    kind={done ? 'success' : 'secondary'}
                    title={t(done ? 'undo' : 'finishStep')}
                    disabled={busy || date > today}
                    onPress={() => send({ op: 'step', step, on: !done })}
                  />
                )}
              </Card>
            );
          })}
          {!staff && e.discharge ? (
            <Button kind="ghost" title={t('safety')} onPress={() => router.push('/tools/crisis')} />
          ) : null}
        </Section>
      ) : null}
      {staff && live ? (
        <Card style={gap}>
          <Field label={t('site')} value={site} maxLength={60} onChangeText={setSite} />
          <Small>{t('siteNote')}</Small>
          <Button
            small
            kind="secondary"
            title={t('saveSite')}
            disabled={busy || site.trim() === (e.site ?? '')}
            onPress={() => send({ op: 'site', site: site.trim() })}
          />
        </Card>
      ) : null}
      {(staff && live) || e.offered ? (
        <Section title={t('alumni')}>
          <Card style={gap} tint={colors.sageSoft}>
            <Body>{t('terms')}</Body>
            {e.offered ? <H2>{t(e.accepted ? 'accepted' : 'offered')}</H2> : null}
            {!academy ? <Small>{t('paidOnly')}</Small> : null}
            {staff && academy && live && !e.offered ? (
              <Button title={t('offer')} disabled={busy} onPress={() => send({ op: 'offer' })} />
            ) : null}
            {manager && e.offered && !e.accepted && academy ? (
              <Button title={t('accept')} disabled={busy} onPress={() => send({ op: 'accept' })} />
            ) : null}
            {(manager || staff) && e.offered ? (
              <ConfirmButton
                title={t(staff ? 'removeAlumni' : e.accepted ? 'leave' : 'decline')}
                disabled={busy}
                message={t('leaveNote')}
                onConfirm={() => send({ op: 'leave' })}
              />
            ) : null}
            {!staff && !academy ? (
              <Button title={t('continue')} onPress={() => router.push('/tools/subscription')} />
            ) : null}
          </Card>
        </Section>
      ) : null}
      {canContact && (!staff || e.follow) ? (
        <Card style={gap}>
          <Body>{t('contactNote')}</Body>
          <Button
            title={t(staff ? 'handled' : e.follow ? 'withdrawRequest' : 'contact')}
            disabled={busy}
            kind="secondary"
            onPress={() => send({ op: 'follow', on: !staff && !e.follow })}
          />
        </Card>
      ) : null}
    </>
  );
}

export function Feedback({ panel }: { panel: Panel }) {
  const { t } = useTranslation('partners');
  const {
    send,
    busy,
    data: { enrollment: e, live, manager },
  } = panel;
  const [values, setValues] = useState<Partial<Pulse>>({});
  const active = live || e.alumni;
  if (!manager || !(active || e.reporting)) return null;
  return (
    <Section title={t('feedback')}>
      <Card style={gap}>
        <Body>{t('consent')}</Body>
        <ConfirmButton
          kind="secondary"
          disabled={busy}
          title={t(e.reporting ? 'optOut' : 'optIn')}
          message={t(e.reporting ? 'withdrawNote' : 'consent')}
          onConfirm={() => send({ op: 'reporting', on: !e.reporting })}
        />
        {e.reporting && active ? (
          <>
            <Label>{t('rate')}</Label>
            {questions.map((k) => (
              <View key={k} style={gap}>
                <Body>{t('questions.' + k)}</Body>
                <Chips
                  options={rating}
                  value={(values[k] ? String(values[k]) : null) as (typeof rating)[number] | null}
                  onChange={(n) => setValues({ ...values, [k]: Number(n) })}
                />
              </View>
            ))}
            {values.wellbeing ? (
              <Button kind="ghost" title={t('omit')} onPress={() => setValues({ ...values, wellbeing: null })} />
            ) : null}
            <Button
              title={t(e.pulse ? 'replace' : 'submit')}
              disabled={busy || !values.agreement || !values.consistency}
              onPress={() =>
                send({
                  op: 'pulse',
                  agreement: values.agreement!,
                  consistency: values.consistency!,
                  wellbeing: values.wellbeing,
                })
              }
            />
          </>
        ) : null}
      </Card>
    </Section>
  );
}
