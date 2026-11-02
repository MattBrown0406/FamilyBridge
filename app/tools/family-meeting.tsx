import { Ionicons } from '@expo/vector-icons';
import { Stack, router } from 'expo-router';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { PastMeetings } from '@/components/together/PastMeetings';
import { WeekSummaryCard } from '@/components/together/WeekSummaryCard';
import { Avatar, Body, Button, Card, Chips, Field, H2, Intro, Label, Pill, Row, Screen, Section, Small } from '@/components/ui';
import { addDays, fmtWhen, meetingIsPast } from '@/lib/dates';
import { friendlyError } from '@/lib/errors';
import { uid } from '@/lib/id';
import { useFamily } from '@/store/FamilyStore';
import { colors, space } from '@/theme';
import { ChoicePressable } from '@/components/ChoicePressable';

const FORMAT = ['checkin', 'review', 'agenda', 'appreciations'] as const;
const WHEN = ['in2', 'in3', 'nextWeek'] as const;

export default function FamilyMeeting() {
  const { t } = useTranslation('familyMeeting');
  const { state, me, member, update, save } = useFamily();
  const [text, setText] = useState('');
  // Adding waits for the store: a refused item stays in the box, with the reason.
  const [addErr, setAddErr] = useState<string | null>(null);
  const [when, setWhen] = useState<(typeof WHEN)[number]>('nextWeek');
  const open = state.agenda.filter((a) => !a.done);
  const done = state.agenda.filter((a) => a.done);
  const past = !!state.nextFamilyMeeting && meetingIsPast(state.nextFamilyMeeting);

  // Enter and the Add button can both fire before the field clears: the text just added isn't added again
  // until it's typed anew.
  const added = useRef<string | null>(null);
  const type = (v: string) => { added.current = null; setText(v); setAddErr(null); };
  const add = async () => {
    if (!text.trim() || added.current === text) return;
    const typed = text;
    added.current = typed;
    setAddErr(null);
    const refused = await save((s) => ({ ...s, agenda: [...s.agenda, { id: uid(), text: typed.trim(), addedBy: me.id, done: false, source: 'manual' }] }));
    if (refused) {
      // Not added: the same text can be added again.
      if (added.current === typed) added.current = null;
      setAddErr(friendlyError(refused));
      return;
    }
    setText((v) => (v === typed ? '' : v));
  };
  const toggle = (id: string) => update((s) => ({ ...s, agenda: s.agenda.map((a) => (a.id === id ? { ...a, done: !a.done } : a)) }));
  const schedule = () => {
    const d = addDays(new Date(), [2, 3, 7][WHEN.indexOf(when)]);
    d.setHours(19, 0, 0, 0);
    update((s) => ({ ...s, nextFamilyMeeting: d.toISOString() }));
  };

  return (
    <Screen>
      <Stack.Screen options={{ title: t('title') }} />
      <Intro icon="people-circle" color={colors.bridge}>
        {t('intro')}
      </Intro>
      <Card tint={colors.bridgeSoft} style={{ gap: space(2) }}>
        <Label>{past ? t('lastMeeting') : t('nextMeeting')}</Label>
        <H2>{state.nextFamilyMeeting ? fmtWhen(state.nextFamilyMeeting) : t('notScheduled')}</H2>
        {past ? <Small style={{ color: colors.ink }}>{t('scheduleNext')}</Small> : null}
        <Chips options={WHEN} value={when} onChange={setWhen} labels={Object.fromEntries(WHEN.map((w) => [w, t(`when.${w}`)]))} />
        <Button small kind="secondary" icon="calendar" title={t('setFor7')} onPress={schedule} />
      </Card>

      <WeekSummaryCard />
      <Button icon="play-circle" title={t('together:meeting.run')} onPress={() => router.push('/tools/meeting-run')} />

      <Section title={t('agendaTitle', { n: open.length })}>
        {open.map((a) => (
          <ChoicePressable key={a.id} accessibilityRole="checkbox" aria-checked={a.done} accessibilityLabel={a.text} onPress={() => toggle(a.id)}>
            <Card style={{ flexDirection: 'row', gap: space(3), alignItems: 'center' }}>
              <Ionicons name="square-outline" size={22} color={colors.muted} />
              <View style={{ flex: 1, gap: 4 }}>
                <Body>{a.text}</Body>
                <Row style={{ gap: 6 }}>
                  <Avatar member={member(a.addedBy)} size={18} />
                  <Small>{member(a.addedBy)?.name}</Small>
                  {a.source === 'boundary' ? <Pill text={t('fromAgreement')} color={colors.plum} /> : null}
                </Row>
              </View>
            </Card>
          </ChoicePressable>
        ))}
        <Row>
          <View style={{ flex: 1 }}>
            <Field value={text} onChangeText={type} placeholder={t('addPlaceholder')} onSubmitEditing={add} />
          </View>
          <Button small title={t('common:actions.add')} onPress={add} />
        </Row>
        {addErr ? <Small style={{ color: colors.coralDeep }}>{addErr}</Small> : null}
        {done.length ? <Small>{t('doneCount', { count: done.length })}</Small> : null}
      </Section>

      <PastMeetings />

      <Section title={t('formatTitle')}>
        {FORMAT.map((f, i) => (
          <Card key={f} style={{ flexDirection: 'row', gap: space(3) }}>
            <H2 style={{ color: colors.bridge }}>{i + 1}</H2>
            <View style={{ flex: 1 }}>
              <H2 style={{ fontSize: 15 }}>{t(`format.${f}.title`)}</H2>
              <Small>{t(`format.${f}.desc`)}</Small>
            </View>
          </Card>
        ))}
      </Section>
    </Screen>
  );
}
