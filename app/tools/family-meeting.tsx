import { Ionicons } from '@expo/vector-icons';
import { Stack } from 'expo-router';
import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { Avatar, Body, Button, Card, Chips, Field, H2, Intro, Label, Pill, Row, Screen, Section, Small } from '@/components/ui';
import { addDays, fmtWhen } from '@/lib/dates';
import { uid } from '@/lib/id';
import { useFamily } from '@/store/FamilyStore';
import { colors, space } from '@/theme';

const FORMAT = [
  ['Check-in round', 'Each person: one word for how you feel + one win this week. No cross-talk.'],
  ['Review the plan', 'Meetings, appointments, meds, money — facts only, no blame.'],
  ['Agenda items', 'One topic at a time. Use I-statements. Anyone can call a pause.'],
  ['Appreciations', 'End with one thing you appreciate about someone in the room.'],
] as const;
const WHEN = ['In 2 days', 'In 3 days', 'Next week'] as const;

export default function FamilyMeeting() {
  const { state, me, member, update } = useFamily();
  const [text, setText] = useState('');
  const [when, setWhen] = useState<(typeof WHEN)[number]>('Next week');
  const open = state.agenda.filter((a) => !a.done);
  const done = state.agenda.filter((a) => a.done);

  const add = () => {
    if (!text.trim()) return;
    update((s) => ({ ...s, agenda: [...s.agenda, { id: uid(), text: text.trim(), addedBy: me.id, done: false, source: 'manual' }] }));
    setText('');
  };
  const toggle = (id: string) => update((s) => ({ ...s, agenda: s.agenda.map((a) => (a.id === id ? { ...a, done: !a.done } : a)) }));
  const schedule = () => {
    const d = addDays(new Date(), [2, 3, 7][WHEN.indexOf(when)]);
    d.setHours(19, 0, 0, 0);
    update((s) => ({ ...s, nextFamilyMeeting: d.toISOString() }));
  };

  return (
    <Screen>
      <Stack.Screen options={{ title: 'Family Meeting' }} />
      <Intro icon="people-circle" color={colors.bridge}>
        A short, structured weekly meeting keeps small things from becoming big things. Anyone can add to the agenda all week — so nobody has to ambush anyone.
      </Intro>
      <Card tint={colors.bridgeSoft} style={{ gap: space(2) }}>
        <Label>Next meeting</Label>
        <H2>{state.nextFamilyMeeting ? fmtWhen(state.nextFamilyMeeting) : 'Not scheduled'}</H2>
        <Chips options={WHEN} value={when} onChange={setWhen} />
        <Button small kind="secondary" icon="calendar" title="Set for 7 PM" onPress={schedule} />
      </Card>

      <Section title={`Agenda · ${open.length}`}>
        {open.map((a) => (
          <Pressable key={a.id} onPress={() => toggle(a.id)}>
            <Card style={{ flexDirection: 'row', gap: space(3), alignItems: 'center' }}>
              <Ionicons name="square-outline" size={22} color={colors.muted} />
              <View style={{ flex: 1, gap: 4 }}>
                <Body>{a.text}</Body>
                <Row style={{ gap: 6 }}>
                  <Avatar member={member(a.addedBy)} size={18} />
                  <Small>{member(a.addedBy)?.name}</Small>
                  {a.source === 'boundary' ? <Pill text="From Family Agreement" color={colors.plum} /> : null}
                </Row>
              </View>
            </Card>
          </Pressable>
        ))}
        <Row>
          <View style={{ flex: 1 }}>
            <Field value={text} onChangeText={setText} placeholder="Add something to talk about" onSubmitEditing={add} />
          </View>
          <Button small title="Add" onPress={add} />
        </Row>
        {done.length ? <Small>{done.length} item{done.length === 1 ? '' : 's'} already talked through</Small> : null}
      </Section>

      <Section title="Meeting format (20–30 min)">
        {FORMAT.map(([t, d], i) => (
          <Card key={t} style={{ flexDirection: 'row', gap: space(3) }}>
            <H2 style={{ color: colors.bridge }}>{i + 1}</H2>
            <View style={{ flex: 1 }}>
              <H2 style={{ fontSize: 15 }}>{t}</H2>
              <Small>{d}</Small>
            </View>
          </Card>
        ))}
      </Section>
    </Screen>
  );
}
