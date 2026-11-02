import { Stack } from 'expo-router';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { ConfirmButton } from '@/components/ConfirmButton';
import { Avatar, Body, Button, Card, Chips, Empty, Field, H2, Intro, isPickable, Label, MemberPicker, Pill, Row, Screen, Section, Sheet, Small, Stat } from '@/components/ui';
import { addDays, fmtClock, fmtWhen } from '@/lib/dates';
import { friendlyError } from '@/lib/errors';
import { uid } from '@/lib/id';
import { apptName } from '@/lib/labels';
import { withNewRow } from '@/lib/newRow';
import { apptAttendance, canManageFamily, pct, recoveryDefault, recoveryMember } from '@/lib/scores';
import { useFamily } from '@/store/FamilyStore';
import { colors, space } from '@/theme';
import type { ApptKind, ApptStatus, Appointment } from '@/types';

const KINDS: readonly ApptKind[] = ['therapy', 'psychiatry', 'medical', 'family-therapy', 'IOP', 'drug-test', 'sponsor'];
const DAYS = ['today', 'tomorrow', 'in2', 'in3', 'nextWeek'] as const;
const DAY_OFFSET = [0, 1, 2, 3, 7];
// Every half hour from 7:00 to 20:30, picked as an hour and then on the hour or half past: as one list, 28 chips would
// fill the sheet on a phone.
const HOURS = ['7', '8', '9', '10', '11', '12', '13', '14', '15', '16', '17', '18', '19', '20'] as const;
const MINUTES = ['00', '30'] as const;
const MINUTE_LABEL = { '00': ':00', '30': ':30' };
const STATUS_COLOR: Record<ApptStatus, string> = { upcoming: colors.bridge, attended: colors.sage, missed: colors.coral, rescheduled: colors.sunrise };

export default function Appointments() {
  const { t } = useTranslation('appointments');
  const { state, me, member, mode, update, save: saveEdit } = useFamily();
  const KIND_LABEL = Object.fromEntries(KINDS.map((k) => [k, t(`kinds.${k}`)])) as Record<ApptKind, string>;
  const DAY_LABEL = Object.fromEntries(DAYS.map((d) => [d, t(`days.${d}`)])) as Record<(typeof DAYS)[number], string>;
  const [open, setOpen] = useState(false);
  const [pickedWho, setWho] = useState(recoveryDefault(state, me.id));
  // The first render can run on demo data; once the real family loads, an id from it is no longer a choice.
  const who = isPickable(state.members, pickedWho) ? pickedWho : recoveryDefault(state, me.id);
  const [kind, setKind] = useState<ApptKind>('therapy');
  const [title, setTitle] = useState('');
  const [provider, setProvider] = useState('');
  const [day, setDay] = useState<(typeof DAYS)[number]>('tomorrow');
  const [hour, setHour] = useState<(typeof HOURS)[number]>('11');
  const [minute, setMinute] = useState<(typeof MINUTES)[number]>('00');
  const HOUR_LABEL = Object.fromEntries(HOURS.map((h) => [h, fmtClock(`${h}:${minute}`)])) as Record<(typeof HOURS)[number], string>;
  const [noteFor, setNoteFor] = useState<Appointment | null>(null);
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [removeFailed, setRemoveFailed] = useState<{ id: string; message: string } | null>(null);
  // Holds off a second tap made before the re-render that disables the button.
  const inFlight = useRef(false);
  // One id across tries: a save can land and lose its answer, and trying again must not add a second row.
  const newId = useRef<string | null>(null);
  const now = new Date();
  const sorted = [...state.appointments].sort((a, b) => a.at.localeCompare(b.at));
  const needsCheckIn = sorted.filter((a) => a.status === 'upcoming' && new Date(a.at) < now);
  const upcoming = sorted.filter((a) => a.status === 'upcoming' && new Date(a.at) >= now);
  const past = sorted.filter((a) => a.status !== 'upcoming').reverse();
  const r = recoveryMember(state);

  const pickedTime = () => {
    const d = addDays(new Date(), DAY_OFFSET[DAYS.indexOf(day)]);
    d.setHours(Number(hour), Number(minute), 0, 0);
    return d;
  };

  const save = () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setSaving(true);
    setFailed(null);
    const d = pickedTime();
    // Nothing typed still saves the type label, so builds from before reader-language labels show a name; newer builds
    // read a saved label as nothing typed and show it in the reader's language (src/lib/labels.ts).
    // The sheet stays until the answer: a refused save keeps what was typed and says why.
    const id = (newId.current ??= uid());
    void saveEdit((s) => {
      const appointments = withNewRow(s.appointments, { id, memberId: who, kind, title: title.trim() || KIND_LABEL[kind], provider: provider.trim(), at: d.toISOString(), status: 'upcoming' }, { keep: ['status', 'note'] });
      return appointments === s.appointments ? s : { ...s, appointments };
    }).then((refused) => {
      inFlight.current = false;
      setSaving(false);
      if (refused) return setFailed(friendlyError(refused));
      setOpen(false);
      clearForm();
    });
  };

  const clearForm = () => {
    newId.current = null;
    setTitle('');
    setProvider('');
    setDay('tomorrow');
    setHour('11');
    setMinute('00');
  };
  // Back on the list after a lost answer: it saved, so the form starts fresh and the next entry gets its own id.
  const openSheet = () => {
    if (state.appointments.some((x) => x.id === newId.current)) clearForm();
    setOpen(true);
  };

  const setStatus = (id: string, status: ApptStatus) =>
    update((s) => ({ ...s, appointments: s.appointments.map((a) => (a.id === id ? { ...a, status } : a)) }));

  const checkInWent = () => {
    if (!noteFor || inFlight.current) return;
    inFlight.current = true;
    setSaving(true);
    setFailed(null);
    const typed = note.trim() || undefined;
    void saveEdit((s) => ({ ...s, appointments: s.appointments.map((a) => (a.id === noteFor.id ? { ...a, status: 'attended' as const, note: typed ?? a.note } : a)) })).then((refused) => {
      inFlight.current = false;
      setSaving(false);
      if (refused) return setFailed(friendlyError(refused));
      setNoteFor(null);
    });
  };

  const remove = async (id: string) => {
    setRemoveFailed(null);
    const refused = await saveEdit((s) => ({ ...s, appointments: s.appointments.filter((a) => a.id !== id) }));
    if (refused) setRemoveFailed({ id, message: friendlyError(refused) });
  };

  const card = (a: Appointment, checkIn: boolean) => {
    const p = member(a.memberId);
    // Your own appointment — or one for a family member without an account, which someone has to check in for them.
    const mine = a.memberId === me.id || me.role === 'professional' || (mode === 'synced' && !!p && !p.userId && !p.left);
    // Offered only where the server allows it: there a delete it refuses changes no row and reports no error. Once
    // checked in, it counts in the kept and missed numbers the family reads, so only someone who manages the family
    // takes it off.
    const canRemove = canManageFamily(me, state.members, mode === 'demo') || (a.status === 'upcoming' && (a.memberId === me.id || (!!p && !p.userId && !p.left)));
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
        {removeFailed?.id === a.id ? <Small style={{ color: colors.coralDeep }}>{removeFailed.message}</Small> : null}
        {canRemove ? <ConfirmButton icon="trash-outline" title={t('common:actions.remove')} message={t('removeConfirm')} onConfirm={() => remove(a.id)} /> : null}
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
      <Button title={t('add')} icon="add" onPress={openSheet} />

      {needsCheckIn.length ? <Section title={t('needsCheckIn')}>{needsCheckIn.map((a) => card(a, true))}</Section> : null}
      <Section title={t('upcoming')}>{upcoming.length ? upcoming.map((a) => card(a, false)) : <Empty icon="calendar-outline" title={t('empty.title')} body={t('empty.body')} />}</Section>
      <Section title={t('history')}>{past.map((a) => card(a, false))}</Section>

      <Sheet visible={open} onClose={() => { if (!saving) { setOpen(false); setFailed(null); } }} title={t('add')}>
        <Label>{t('sheet.for')}</Label>
        <MemberPicker value={who} onChange={setWho} />
        <Label>{t('sheet.type')}</Label>
        <Chips options={KINDS} value={kind} onChange={setKind} labels={KIND_LABEL} />
        <Field label={t('sheet.title')} value={title} onChangeText={setTitle} placeholder={KIND_LABEL[kind]} />
        <Field label={t('sheet.provider')} value={provider} onChangeText={setProvider} placeholder={t('sheet.providerPlaceholder')} />
        <Label>{t('sheet.day')}</Label>
        <Chips options={DAYS} value={day} onChange={setDay} labels={DAY_LABEL} />
        <Label>{t('sheet.time')}</Label>
        <Chips options={HOURS} value={hour} onChange={setHour} labels={HOUR_LABEL} />
        <Chips options={MINUTES} value={minute} onChange={setMinute} labels={MINUTE_LABEL} />
        {pickedTime() < now ? <Small style={{ color: colors.coralDeep }}>{t('sheet.pastTime')}</Small> : null}
        {failed ? <Small style={{ color: colors.coralDeep }}>{failed}</Small> : null}
        <Button title={saving ? t('common:actions.oneMoment') : t('common:actions.save')} disabled={saving} onPress={save} />
      </Sheet>

      <Sheet visible={!!noteFor} onClose={() => { if (!saving) { setNoteFor(null); setFailed(null); } }} title={t('attended.title')}>
        <Body>{t('attended.body')}</Body>
        <Field value={note} onChangeText={setNote} multiline placeholder={t('attended.placeholder')} />
        {failed ? <Small style={{ color: colors.coralDeep }}>{failed}</Small> : null}
        <Button title={saving ? t('common:actions.oneMoment') : t('attended.confirm')} icon="checkmark" disabled={saving} onPress={checkInWent} />
      </Sheet>
    </Screen>
  );
}
