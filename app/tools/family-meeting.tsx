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
import type { AgendaItem } from '@/types';
import { ChoicePressable } from '@/components/ChoicePressable';

const FORMAT = ['checkin', 'review', 'agenda', 'appreciations'] as const;
const WHEN = ['in2', 'in3', 'nextWeek'] as const;

export default function FamilyMeeting() {
  const { t } = useTranslation('familyMeeting');
  const { state, me, member, update, save } = useFamily();
  const addId = useRef<{ text: string; id: string } | null>(null);
  const [text, setText] = useState('');
  const [when, setWhen] = useState<(typeof WHEN)[number]>('nextWeek');
  // The database keeps helpers-only items from the person in recovery; the demo holds everyone's, so filter here too.
  const agenda = state.agenda.filter((a) => me.role !== 'recovery' || !a.helpersOnly);
  const open = agenda.filter((a) => !a.done);
  const done = agenda.filter((a) => a.done);
  // An item ticked off here stays in view, so a wrong tap can be undone; the rest are one tap away.
  const [ticked, setTicked] = useState<string[]>([]);
  const [showDone, setShowDone] = useState(false);
  const shownDone = showDone ? done : done.filter((a) => ticked.includes(a.id));
  const past = !!state.nextFamilyMeeting && meetingIsPast(state.nextFamilyMeeting);

  const [adding, setAdding] = useState(false);
  const [addFailed, setAddFailed] = useState<string | null>(null);
  // Enter and the Add button can both fire before the re-render that disables the button: one add at a time.
  const inFlight = useRef(false);
  const type = (v: string) => { setAddFailed(null); setText(v); };
  const add = () => {
    const typed = text.trim();
    if (!typed || inFlight.current) return;
    inFlight.current = true;
    setAdding(true);
    // One id for a retry of the same words: a save can land and lose its answer.
    if (addId.current?.text !== typed) addId.current = { text: typed, id: uid() };
    const { id } = addId.current;
    setAddFailed(null);
    void save((s) => ({ ...s, agenda: [...s.agenda.filter((x) => x.id !== id), { id, text: typed, addedBy: me.id, done: false, source: 'manual' }] })).then((refused) => {
      inFlight.current = false;
      setAdding(false);
      if (refused) return setAddFailed(friendlyError(refused));
      addId.current = null;
      // Anything typed on top of it meanwhile stays.
      setText((now) => (now.trim() === typed ? '' : now));
    });
  };
  const toggle = (id: string) => {
    setTicked((ids) => (ids.includes(id) ? ids : [...ids, id]));
    update((s) => ({ ...s, agenda: s.agenda.map((a) => (a.id === id ? { ...a, done: !a.done } : a)) }));
  };
  const row = (a: AgendaItem) => (
    <ChoicePressable key={a.id} accessibilityRole="checkbox" aria-checked={a.done} accessibilityLabel={a.text} onPress={() => toggle(a.id)}>
      <Card style={{ flexDirection: 'row', gap: space(3), alignItems: 'center' }}>
        <Ionicons name={a.done ? 'checkbox' : 'square-outline'} size={22} color={a.done ? colors.sage : colors.muted} />
        <View style={{ flex: 1, gap: 4 }}>
          <Body style={a.done ? { color: colors.muted, textDecorationLine: 'line-through' } : undefined}>{a.text}</Body>
          <Row style={{ gap: 6, flexWrap: 'wrap' }}>
            <Avatar member={member(a.addedBy)} size={18} />
            <Small>{member(a.addedBy)?.name}</Small>
            {a.source === 'boundary' ? <Pill text={t('fromAgreement')} color={colors.plum} /> : null}
            {a.helpersOnly ? <Pill text={t('helpersOnly')} color={colors.sunrise} icon="eye-off" /> : null}
          </Row>
        </View>
      </Card>
    </ChoicePressable>
  );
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
        {open.map(row)}
        <Row>
          <View style={{ flex: 1 }}>
            <Field value={text} onChangeText={type} placeholder={t('addPlaceholder')} onSubmitEditing={add} />
          </View>
          <Button small title={adding ? t('common:actions.oneMoment') : t('common:actions.add')} disabled={adding} onPress={add} />
        </Row>
        {addFailed ? <Small style={{ color: colors.coralDeep }}>{addFailed}</Small> : null}
        {shownDone.map(row)}
        {done.length ? <Button small kind="ghost" icon={showDone ? 'chevron-down' : 'chevron-forward'} title={t('doneCount', { count: done.length })} onPress={() => setShowDone((v) => !v)} /> : null}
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
