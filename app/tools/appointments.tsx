import { Stack } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { Avatar, Body, Button, Card, Chips, Empty, Field, H2, Intro, isPickable, Label, MemberPicker, Pill, Row, Screen, Section, Sheet, Small, Stat } from '@/components/ui';
import { addDays, fmtClock, fmtWhen } from '@/lib/dates';
import { friendlyError } from '@/lib/errors';
import { uid } from '@/lib/id';
import { apptName } from '@/lib/labels';
import { apptAttendance, pct, recoveryDefault, recoveryMember } from '@/lib/scores';
import { useFamily } from '@/store/FamilyStore';
import { colors, space } from '@/theme';
import type { ApptKind, ApptStatus, Appointment } from '@/types';

const KINDS: readonly ApptKind[] = ['therapy', 'psychiatry', 'medical', 'family-therapy', 'IOP', 'drug-test', 'sponsor'];
const DAYS = ['today', 'tomorrow', 'in2', 'in3', 'nextWeek'] as const;
const DAY_OFFSET = [0, 1, 2, 3, 7];
const TIMES = ['9:00', '11:00', '13:00', '15:00', '17:00', '19:00'] as const;
const STATUS_COLOR: Record<ApptStatus, string> = { upcoming: colors.bridge, attended: colors.sage, missed: colors.coral, rescheduled: colors.sunrise };

export default function Appointments() {
  const { t } = useTranslation('appointments');
  const { state, me, member, mode, update, save: saveFamily } = useFamily();
  const KIND_LABEL = Object.fromEntries(KINDS.map((k) => [k, t(`kinds.${k}`)])) as Record<ApptKind, string>;
  const DAY_LABEL = Object.fromEntries(DAYS.map((d) => [d, t(`days.${d}`)])) as Record<(typeof DAYS)[number], string>;
  const TIME_LABEL = Object.fromEntries(TIMES.map((tm) => [tm, fmtClock(tm)])) as Record<(typeof TIMES)[number], string>;
  const [open, setOpen] = useState(false);
  const [pickedWho, setWho] = useState(recoveryDefault(state, me.id));
  // The first render can run on demo data; once the real family loads, an id from it is no longer a choice.
  const who = isPickable(state.members, pickedWho) ? pickedWho : recoveryDefault(state, me.id);
  const [kind, setKind] = useState<ApptKind>('therapy');
  const [title, setTitle] = useState('');
  const [provider, setProvider] = useState('');
  // Saving waits for the store: a refused save keeps the sheet and what was typed, with the reason.
  const [saving, setSaving] = useState(false);
  const [saveErr, setSaveErr] = useState<string | null>(null);
  const [day, setDay] = useState<(typeof DAYS)[number]>('tomorrow');
  const [time, setTime] = useState<(typeof TIMES)[number]>('11:00');
  const [noteFor, setNoteFor] = useState<Appointment | null>(null);
  const [note, setNote] = useState('');
  const now = new Date();
  const sorted = [...state.appointments].sort((a, b) => a.at.localeCompare(b.at));
  const needsCheckIn = sorted.filter((a) => a.status === 'upcoming' && new Date(a.at) < now);
  const upcoming = sorted.filter((a) => a.status === 'upcoming' && new Date(a.at) >= now);
  const past = sorted.filter((a) => a.status !== 'upcoming').reverse();
  const r = recoveryMember(state);

  const save = async () => {
    if (saving) return;
    const d = addDays(new Date(), DAY_OFFSET[DAYS.indexOf(day)]);
    const [h, m] = time.split(':').map(Number);
    d.setHours(h, m, 0, 0);
    // Nothing typed still saves the type label, so builds from before reader-language labels show a name; newer builds
    // read a saved label as nothing typed and show it in the reader's language (src/lib/labels.ts).
    setSaving(true);
    setSaveErr(null);
    const refused = await saveFamily((s) => ({ ...s, appointments: [...s.appointments, { id: uid(), memberId: who, kind, title: title.trim() || KIND_LABEL[kind], provider: provider.trim(), at: d.toISOString(), status: 'upcoming' }] }));
    setSaving(false);
    if (refused) return setSaveErr(friendlyError(refused));
    setOpen(false);
    setTitle('');
    setProvider('');
  };

  const setStatus = (id: string, status: ApptStatus, n?: string) =>
    update((s) => ({ ...s, appointments: s.appointments.map((a) => (a.id === id ? { ...a, status, note: n ?? a.note } : a)) }));

  const card = (a: Appointment, checkIn: boolean) => {
    const p = member(a.memberId);
    // Your own appointment — or one for a family member without an account, which someone has to check in for them.
    const mine = a.memberId === me.id || me.role === 'professional' || (mode === 'synced' && !!p && !p.userId && !p.left);
    return (
      <Card key={a.id} style={{ gap: space(2) }}>
        <Row style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
          <Row style={{ flex: 1 }}>
            <Avatar member={p} />
            <View style={{ flex: 1 }}>
              <H2 style={{ fontSize: 15 }}>{apptName(a, t)}</H2>
              <Small>
                {p?.name} · {a.provider || KIND_LABEL[a.kind]}
              </Small>
              <Small>{fmtWhen(a.at)}</Small>
            </View>
          </Row>
          <Pill text={t(`status.${a.status}`)} color={STATUS_COLOR[a.status]} />
        </Row>
        {a.note ? <Small style={{ color: colors.ink }}>{t('note', { note: a.note })}</Small> : null}
        {checkIn && mine ? (
          <Row style={{ flexWrap: 'wrap', gap: 8 }}>
            <Button small kind="success" icon="checkmark-circle" title={t('checkIn.went')} onPress={() => { setNoteFor(a); setNote(''); }} />
            <Button small kind="secondary" title={t('checkIn.rescheduled')} onPress={() => setStatus(a.id, 'rescheduled')} />
            <Button small kind="danger" title={t('checkIn.missed')} onPress={() => setStatus(a.id, 'missed')} />
          </Row>
        ) : checkIn ? (
          <Small>{t('checkIn.waiting', { name: p?.name })}</Small>
        ) : null}
      </Card>
    );
  };

  return (
    <Screen>
      <Stack.Screen options={{ title: t('title') }} />
      <Intro icon="calendar" color={colors.coral}>
        {t('intro')}
      </Intro>
      <Row style={{ flexWrap: 'wrap' }}>
        <Stat label={t('stats.kept')} value={pct(apptAttendance(state))} color={colors.sage} icon="checkmark-done" />
        <Stat label={r ? t('stats.rateFor', { name: r.name }) : t('upcoming')} value={r ? pct(apptAttendance(state, r.id)) : `${upcoming.length}`} color={colors.bridge} icon="person" />
      </Row>
      <Button title={t('add')} icon="add" onPress={() => setOpen(true)} />

      {needsCheckIn.length ? <Section title={t('needsCheckIn')}>{needsCheckIn.map((a) => card(a, true))}</Section> : null}
      <Section title={t('upcoming')}>{upcoming.length ? upcoming.map((a) => card(a, false)) : <Empty icon="calendar-outline" title={t('empty.title')} body={t('empty.body')} />}</Section>
      <Section title={t('history')}>{past.map((a) => card(a, false))}</Section>

      <Sheet visible={open} onClose={() => { setOpen(false); setSaveErr(null); }} title={t('add')}>
        <Label>{t('sheet.for')}</Label>
        <MemberPicker value={who} onChange={setWho} />
        <Label>{t('sheet.type')}</Label>
        <Chips options={KINDS} value={kind} onChange={setKind} labels={KIND_LABEL} />
        <Field label={t('sheet.title')} value={title} onChangeText={setTitle} placeholder={KIND_LABEL[kind]} />
        <Field label={t('sheet.provider')} value={provider} onChangeText={setProvider} placeholder={t('sheet.providerPlaceholder')} />
        <Label>{t('sheet.day')}</Label>
        <Chips options={DAYS} value={day} onChange={setDay} labels={DAY_LABEL} />
        <Label>{t('sheet.time')}</Label>
        <Chips options={TIMES} value={time} onChange={setTime} labels={TIME_LABEL} />
        {saveErr ? <Small style={{ color: colors.coralDeep }}>{saveErr}</Small> : null}
        <Button title={saving ? t('common:actions.oneMoment') : t('common:actions.save')} disabled={saving} onPress={save} />
      </Sheet>

      <Sheet visible={!!noteFor} onClose={() => setNoteFor(null)} title={t('attended.title')}>
        <Body>{t('attended.body')}</Body>
        <Field value={note} onChangeText={setNote} multiline placeholder={t('attended.placeholder')} />
        <Button title={t('attended.confirm')} icon="checkmark" onPress={() => { if (noteFor) setStatus(noteFor.id, 'attended', note.trim() || undefined); setNoteFor(null); }} />
      </Sheet>
    </Screen>
  );
}
