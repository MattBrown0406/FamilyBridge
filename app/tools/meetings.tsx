import { Stack } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { Avatar, Body, Button, Card, Chips, Field, H2, Intro, Label, MemberPicker, Pill, Progress, Row, Screen, Section, Sheet, Small } from '@/components/ui';
import { addDays, dayKey, fmtDay } from '@/lib/dates';
import { uid } from '@/lib/id';
import { familyMembers, meetingsThisWeek } from '@/lib/scores';
import { useFamily } from '@/store/FamilyStore';
import { colors, space } from '@/theme';
import type { MeetingType, Verification } from '@/types';

const TYPES: readonly MeetingType[] = ['AA', 'NA', 'SMART', 'Celebrate Recovery', 'Al-Anon', 'Nar-Anon', 'CRAFT group', 'Other'];
const VERIFY: readonly Verification[] = ['self', 'sponsor', 'photo', 'location'];
const VERIFY_LABEL: Record<Verification, string> = { self: 'Self-reported', sponsor: 'Sponsor confirmed', photo: 'Photo / signed slip', location: 'Location check-in' };
const WHEN = ['Today', 'Yesterday', '2 days ago'] as const;

export default function Meetings() {
  const { state, me, member, update } = useFamily();
  const [open, setOpen] = useState(false);
  const [who, setWho] = useState(me.role === 'professional' ? familyMembers(state)[0]?.id ?? me.id : me.id);
  const [kind, setKind] = useState<MeetingType>(me.role === 'recovery' ? 'AA' : 'Al-Anon');
  const [name, setName] = useState('');
  const [verification, setVerification] = useState<Verification>('self');
  const [when, setWhen] = useState<(typeof WHEN)[number]>('Today');
  const [takeaway, setTakeaway] = useState('');
  const people = familyMembers(state);
  const logs = [...state.meetings].sort((a, b) => b.date.localeCompare(a.date));

  const save = () => {
    const date = dayKey(addDays(new Date(), -WHEN.indexOf(when)));
    update((s) => ({ ...s, meetings: [{ id: uid(), memberId: who, type: kind, name: name.trim() || kind, date, verification, takeaway: takeaway.trim() || undefined }, ...s.meetings] }));
    setOpen(false);
    setName('');
    setTakeaway('');
  };

  const setGoal = (id: string, delta: number) =>
    update((s) => ({ ...s, meetingGoals: { ...s.meetingGoals, [id]: Math.max(0, Math.min(14, (s.meetingGoals[id] ?? 0) + delta)) } }));

  return (
    <Screen>
      <Stack.Screen options={{ title: 'Meeting Tracker' }} />
      <Intro icon="people" color={colors.bridge}>
        Recovery is a family project. Your loved one goes to their meetings — and family members go to theirs (Al-Anon, Nar-Anon, CRAFT). Everyone sets a weekly goal.
      </Intro>
      <Button title="Log a meeting" icon="add" onPress={() => setOpen(true)} />

      <Section title="This week's goals">
        {people.map((p) => {
          const goal = state.meetingGoals[p.id] ?? 0;
          const done = meetingsThisWeek(state, p.id);
          return (
            <Card key={p.id} style={{ gap: space(2) }}>
              <Row style={{ justifyContent: 'space-between' }}>
                <Row>
                  <Avatar member={p} />
                  <View>
                    <H2 style={{ fontSize: 15 }}>{p.name}</H2>
                    <Small>
                      {done} of {goal} this week
                    </Small>
                  </View>
                </Row>
                <Row style={{ gap: 4 }}>
                  <Button small kind="secondary" title="−" onPress={() => setGoal(p.id, -1)} />
                  <Button small kind="secondary" title="+" onPress={() => setGoal(p.id, 1)} />
                </Row>
              </Row>
              <Progress value={goal ? done / goal : 0} color={done >= goal && goal > 0 ? colors.sage : p.color} />
            </Card>
          );
        })}
      </Section>

      <Section title="Recent meetings">
        {logs.map((m) => {
          const p = member(m.memberId);
          return (
            <Card key={m.id} style={{ gap: 6 }}>
              <Row style={{ justifyContent: 'space-between' }}>
                <Row>
                  <Avatar member={p} size={28} />
                  <Body style={{ fontWeight: '700' }}>{m.name}</Body>
                </Row>
                <Pill text={m.type} color={p?.color} />
              </Row>
              <Row style={{ flexWrap: 'wrap', gap: 6 }}>
                <Small>
                  {p?.name} · {fmtDay(m.date)}
                </Small>
                <Pill text={VERIFY_LABEL[m.verification]} icon={m.verification === 'self' ? 'person' : 'checkmark-circle'} color={m.verification === 'self' ? colors.muted : colors.sage} />
              </Row>
              {m.takeaway ? <Body style={{ fontStyle: 'italic', color: colors.muted }}>"{m.takeaway}"</Body> : null}
            </Card>
          );
        })}
      </Section>

      <Sheet visible={open} onClose={() => setOpen(false)} title="Log a meeting">
        <Label>Who went?</Label>
        <MemberPicker value={who} onChange={setWho} />
        <Label>Meeting type</Label>
        <Chips options={TYPES} value={kind} onChange={setKind} />
        <Field label="Meeting name (optional)" value={name} onChangeText={setName} placeholder="e.g. Sunrise Serenity Group" />
        <Label>When</Label>
        <Chips options={WHEN} value={when} onChange={setWhen} />
        <Label>Verification</Label>
        <Chips options={VERIFY} value={verification} onChange={setVerification} labels={VERIFY_LABEL} />
        <Field label="One thing I took away (optional)" value={takeaway} onChangeText={setTakeaway} multiline />
        <Button title="Save" onPress={save} />
      </Sheet>
    </Screen>
  );
}
