import { Stack } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { Avatar, Body, Button, Card, Chips, Empty, Field, H2, Intro, Label, MemberPicker, Pill, Row, Screen, Section, Sheet, Small, Stat } from '@/components/ui';
import { addDays, fmtWhen } from '@/lib/dates';
import { uid } from '@/lib/id';
import { apptAttendance, pct, recoveryMember } from '@/lib/scores';
import { useFamily } from '@/store/FamilyStore';
import { colors, space } from '@/theme';
import type { ApptKind, ApptStatus, Appointment } from '@/types';

const KINDS: readonly ApptKind[] = ['therapy', 'psychiatry', 'medical', 'family-therapy', 'IOP', 'drug-test', 'sponsor'];
const KIND_LABEL: Record<ApptKind, string> = { therapy: 'Therapy', psychiatry: 'Psychiatry', medical: 'Medical', 'family-therapy': 'Family therapy', IOP: 'IOP / program', 'drug-test': 'Drug test', sponsor: 'Sponsor' };
const DAYS = ['Today', 'Tomorrow', 'In 2 days', 'In 3 days', 'Next week'] as const;
const DAY_OFFSET = [0, 1, 2, 3, 7];
const TIMES = ['9:00', '11:00', '13:00', '15:00', '17:00', '19:00'] as const;
const STATUS_COLOR: Record<ApptStatus, string> = { upcoming: colors.bridge, attended: colors.sage, missed: colors.coral, rescheduled: colors.sunrise };

export default function Appointments() {
  const { state, me, member, update } = useFamily();
  const [open, setOpen] = useState(false);
  const [who, setWho] = useState(recoveryMember(state)?.id ?? me.id);
  const [kind, setKind] = useState<ApptKind>('therapy');
  const [title, setTitle] = useState('');
  const [provider, setProvider] = useState('');
  const [day, setDay] = useState<(typeof DAYS)[number]>('Tomorrow');
  const [time, setTime] = useState<(typeof TIMES)[number]>('11:00');
  const [noteFor, setNoteFor] = useState<Appointment | null>(null);
  const [note, setNote] = useState('');
  const now = new Date();
  const sorted = [...state.appointments].sort((a, b) => a.at.localeCompare(b.at));
  const needsCheckIn = sorted.filter((a) => a.status === 'upcoming' && new Date(a.at) < now);
  const upcoming = sorted.filter((a) => a.status === 'upcoming' && new Date(a.at) >= now);
  const past = sorted.filter((a) => a.status !== 'upcoming').reverse();
  const r = recoveryMember(state);

  const save = () => {
    const d = addDays(new Date(), DAY_OFFSET[DAYS.indexOf(day)]);
    const [h, m] = time.split(':').map(Number);
    d.setHours(h, m, 0, 0);
    update((s) => ({ ...s, appointments: [...s.appointments, { id: uid(), memberId: who, kind, title: title.trim() || KIND_LABEL[kind], provider: provider.trim(), at: d.toISOString(), status: 'upcoming' }] }));
    setOpen(false);
    setTitle('');
    setProvider('');
  };

  const setStatus = (id: string, status: ApptStatus, n?: string) =>
    update((s) => ({ ...s, appointments: s.appointments.map((a) => (a.id === id ? { ...a, status, note: n ?? a.note } : a)) }));

  const card = (a: Appointment, checkIn: boolean) => {
    const p = member(a.memberId);
    const mine = a.memberId === me.id || me.role === 'professional';
    return (
      <Card key={a.id} style={{ gap: space(2) }}>
        <Row style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
          <Row style={{ flex: 1 }}>
            <Avatar member={p} />
            <View style={{ flex: 1 }}>
              <H2 style={{ fontSize: 15 }}>{a.title}</H2>
              <Small>
                {p?.name} · {a.provider || KIND_LABEL[a.kind]}
              </Small>
              <Small>{fmtWhen(a.at)}</Small>
            </View>
          </Row>
          <Pill text={a.status} color={STATUS_COLOR[a.status]} />
        </Row>
        {a.note ? <Small style={{ color: colors.ink }}>Note: {a.note}</Small> : null}
        {checkIn && mine ? (
          <Row style={{ flexWrap: 'wrap', gap: 8 }}>
            <Button small kind="success" icon="checkmark-circle" title="I went" onPress={() => { setNoteFor(a); setNote(''); }} />
            <Button small kind="secondary" title="Rescheduled" onPress={() => setStatus(a.id, 'rescheduled')} />
            <Button small kind="danger" title="Missed it" onPress={() => setStatus(a.id, 'missed')} />
          </Row>
        ) : checkIn ? (
          <Small>Waiting for {p?.name} to check in.</Small>
        ) : null}
      </Card>
    );
  };

  return (
    <Screen>
      <Stack.Screen options={{ title: 'Appointments' }} />
      <Intro icon="calendar" color={colors.coral}>
        Keep therapy, psychiatry, program and medical appointments in one place. After each one, check in so the family knows it happened — no interrogation needed.
      </Intro>
      <Row style={{ flexWrap: 'wrap' }}>
        <Stat label="Kept (30 days)" value={pct(apptAttendance(state))} color={colors.sage} icon="checkmark-done" />
        <Stat label={r ? `${r.name}'s rate` : 'Upcoming'} value={r ? pct(apptAttendance(state, r.id)) : `${upcoming.length}`} color={colors.bridge} icon="person" />
      </Row>
      <Button title="Add appointment" icon="add" onPress={() => setOpen(true)} />

      {needsCheckIn.length ? <Section title="Needs check-in">{needsCheckIn.map((a) => card(a, true))}</Section> : null}
      <Section title="Upcoming">{upcoming.length ? upcoming.map((a) => card(a, false)) : <Empty icon="calendar-outline" title="Nothing scheduled" body="Add therapy, psychiatry, IOP or drug-test appointments." />}</Section>
      <Section title="History">{past.map((a) => card(a, false))}</Section>

      <Sheet visible={open} onClose={() => setOpen(false)} title="Add appointment">
        <Label>For</Label>
        <MemberPicker value={who} onChange={setWho} />
        <Label>Type</Label>
        <Chips options={KINDS} value={kind} onChange={setKind} labels={KIND_LABEL} />
        <Field label="Title (optional)" value={title} onChangeText={setTitle} placeholder={KIND_LABEL[kind]} />
        <Field label="Provider / location" value={provider} onChangeText={setProvider} placeholder="e.g. Dr. Alvarez" />
        <Label>Day</Label>
        <Chips options={DAYS} value={day} onChange={setDay} />
        <Label>Time</Label>
        <Chips options={TIMES} value={time} onChange={setTime} labels={{ '9:00': '9 AM', '11:00': '11 AM', '13:00': '1 PM', '15:00': '3 PM', '17:00': '5 PM', '19:00': '7 PM' }} />
        <Button title="Save" onPress={save} />
      </Sheet>

      <Sheet visible={!!noteFor} onClose={() => setNoteFor(null)} title="Nice — you made it">
        <Body>Anything you want the family to know? (Optional — share only what you're comfortable with.)</Body>
        <Field value={note} onChangeText={setNote} multiline placeholder="e.g. Good session. Talking about sleep next time." />
        <Button title="Check in" icon="checkmark" onPress={() => { if (noteFor) setStatus(noteFor.id, 'attended', note.trim() || undefined); setNoteFor(null); }} />
      </Sheet>
    </Screen>
  );
}
