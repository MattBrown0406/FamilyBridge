import { CalendarInvite } from '@/components/partners/CalendarInvite';
import { Stack } from 'expo-router';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { ConfirmButton } from '@/components/ConfirmButton';
import { Avatar, Body, Button, Card, Chips, Empty, Field, H2, Intro, isPickable, Label, MemberPicker, Pill, Row, Screen, Section, Sheet, Small, Stat, TextCol } from '@/components/ui';
import { DateTimeField } from '@/components/DateTimeField';
import { addDays, fmtWhen } from '@/lib/dates';
import { friendlyError } from '@/lib/errors';
import { uid } from '@/lib/id';
import { apptName } from '@/lib/labels';
import { repeats, sameVisitMinute, slotTaken, visitDate, type Repeat } from '@/lib/visitDates';
import { withNewRow } from '@/lib/newRow';
import { useNow } from '@/lib/useNow';

import { apptAttendance, canManageFamily, pct, recoveryDefault, recoveryMember } from '@/lib/scores';
import { useFamily } from '@/store/FamilyStore';
import { colors, space } from '@/theme';
import type { ApptKind, ApptStatus, Appointment } from '@/types';

const KINDS: readonly ApptKind[] = ['therapy', 'psychiatry', 'medical', 'family-therapy', 'IOP', 'drug-test', 'sponsor'];
const STATUS_COLOR: Record<ApptStatus, string> = { upcoming: colors.bridge, attended: colors.sage, missed: colors.coral, rescheduled: colors.sunrise };

/** A new appointment starts at tomorrow, 11:00. */
function defaultApptTime() {
  const d = addDays(new Date(), 1);
  d.setHours(11, 0, 0, 0);
  return d;
}

export default function Appointments() {
  const { t } = useTranslation('appointments');
  const { state, me, member, mode, update, save: saveEdit } = useFamily();
  const KIND_LABEL = Object.fromEntries(KINDS.map((k) => [k, t(`kinds.${k}`)])) as Record<ApptKind, string>;
  const [open, setOpen] = useState(false);
  const [pickedWho, setWho] = useState(recoveryDefault(state, me.id));
  // The first render can run on demo data; once the real family loads, an id from it is no longer a choice.
  const who = isPickable(state.members, pickedWho) ? pickedWho : recoveryDefault(state, me.id);
  const [kind, setKind] = useState<ApptKind>('therapy');
  const [title, setTitle] = useState('');
  const [provider, setProvider] = useState('');
  const [when, setWhen] = useState<Date>(defaultApptTime);
  const [repeat, setRepeat] = useState<Repeat>('once');
  const [visits, setVisits] = useState('4');
  const total = repeat === 'once' ? 1 : Number(visits);
  const [moving, setMoving] = useState<Appointment | null>(null);
  const [replacement, setReplacement] = useState<Date>(defaultApptTime);
  const moveId = useRef<string | null>(null);
  const [noteFor, setNoteFor] = useState<Appointment | null>(null);
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [removeFailed, setRemoveFailed] = useState<{ id: string; message: string } | null>(null);
  // Holds off a second tap made before the re-render that disables the button.
  const inFlight = useRef(false);
  // One id across tries: a save can land and lose its answer, and trying again must not add a second row.
  const visitIds = useRef<string[]>([]);
  const now = new Date(useNow());
  const sorted = [...state.appointments].sort((a, b) => a.at.localeCompare(b.at));
  const needsCheckIn = sorted.filter((a) => a.status === 'upcoming' && new Date(a.at) < now);
  const upcoming = sorted.filter((a) => a.status === 'upcoming' && new Date(a.at) >= now);
  const past = sorted.filter((a) => a.status !== 'upcoming').reverse();
  const r = recoveryMember(state);

  const save = () => {
    if (inFlight.current) return;
    if (!Number.isFinite(when.getTime())) return setFailed(t('sheet.when'));
    inFlight.current = true;
    setSaving(true);
    setFailed(null);
    // Nothing typed still saves the type label, so builds from before reader-language labels show a name; newer builds
    // read a saved label as nothing typed and show it in the reader's language (src/lib/labels.ts).
    // The sheet stays until the answer: a refused save keeps what was typed and says why.
    const additions: Appointment[] = Array.from({ length: total }, (_, i) => ({
      id: (visitIds.current[i] ??= uid()), memberId: who, kind, title: title.trim() || KIND_LABEL[kind], provider: provider.trim(),
      at: visitDate(when, repeat, i).toISOString(), status: 'upcoming',
    }));
    void saveEdit((s) => {
      let appointments = s.appointments;
      for (const a of additions) {
        const saved = appointments.find((v) => v.id === a.id);
        if (!saved || saved.status === 'upcoming') appointments = withNewRow(appointments, a, { keep: ['status', 'note'] });
      }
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
    visitIds.current = [];
    setRepeat('once');
    setVisits('4');
    setTitle('');
    setProvider('');
    setWhen(defaultApptTime());
  };
  // Back on the list after a lost answer: it saved, so the form starts fresh and the next entry gets its own id.
  const openSheet = () => {
    if (visitIds.current.length && visitIds.current.every((id) => state.appointments.some((x) => x.id === id))) clearForm();
    setOpen(true);
  };

  // A successful move may have synced back after the save response was lost.
  // Its replacement is our own visit, so it cannot block acknowledging the save.
  const moved = moving && state.appointments.find((a) => a.id === moveId.current && a.replacesId === moving.id);
  const occupied = moving && !moved && slotTaken(state.appointments, moving, replacement);
  const sameTime = !!moving && sameVisitMinute(moving.at, replacement);
  const move = async () => {
    if (!moving || occupied || inFlight.current) return;
    if (moved) {
      setFailed(null);
      setMoving(null);
      return;
    }
    if (!Number.isFinite(replacement.getTime()) || replacement.getTime() <= Date.now() || sameTime) return setFailed(t('move.help'));
    const current = state.appointments.find((a) => a.id === moving.id);
    if (!current || current.status !== 'upcoming' || current.at !== moving.at || current.memberId !== moving.memberId) {
      return setFailed(t('checkIn.changed'));
    }
    inFlight.current = true;
    setSaving(true);
    setFailed(null);
    const next: Appointment = { ...current, id: (moveId.current ??= uid()), replacesId: current.id, at: replacement.toISOString() };
    const refused = await saveEdit((s) => ({ ...s, appointments: [
      ...s.appointments.map((a) => a.id === current.id ? { ...a, status: 'rescheduled' as const } : a), next,
    ] }));
    inFlight.current = false;
    setSaving(false);
    if (refused) return setFailed(friendlyError(refused));
    setFailed(null);
    setMoving(null);
  };

  const setStatus = (id: string, status: ApptStatus) =>
    update((s) => ({ ...s, appointments: s.appointments.map((a) => (a.id === id ? { ...a, status } : a)) }));

  const checkInWent = () => {
    if (!noteFor || inFlight.current) return;
    const current = state.appointments.find((a) => a.id === noteFor.id);
    if (!current || current.status !== 'upcoming' || current.at !== noteFor.at || current.memberId !== noteFor.memberId) {
      return setFailed(t('checkIn.changed'));
    }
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
    const previous = a.replacesId && state.appointments.find((v) => v.id === a.replacesId);
    const following = a.status === 'rescheduled' && state.appointments.find((v) => v.replacesId === a.id);
    // Your own appointment — or one for a family member without an account, which someone has to check in for them.
    const mine = a.memberId === me.id || me.role === 'professional' || ((mode === 'synced' || mode === 'offline') && !!p && !p.userId && !p.left);
    // Offered only where the server allows it: there a delete it refuses changes no row and reports no error. Once
    // checked in, it counts in the kept and missed numbers the family reads, so only someone who manages the family
    // takes it off.
    const canRemove = canManageFamily(me, state.members, mode === 'demo') || (a.status === 'upcoming' && (a.memberId === me.id || (!!p && !p.userId && !p.left)));
    return (
      <Card key={a.id} style={{ gap: space(2) }}>
        <Row wrap style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
          <TextCol row>
            <Avatar member={p} />
            <View style={{ flex: 1 }}>
              <H2 style={{ fontSize: 15 }}>{apptName(a, t)}</H2>
              <Small>
                {p?.name} · {a.provider || KIND_LABEL[a.kind]}
              </Small>
              <Small>{fmtWhen(a.at)}</Small>
            </View>
          </TextCol>
          <Pill text={t(`status.${a.status}`)} color={STATUS_COLOR[a.status]} />
        </Row>
        {previous ? <Small>{t('move.from', { date: fmtWhen(previous.at) })}</Small> : null}
        {following ? <Small>{t('move.to', { date: fmtWhen(following.at) })}</Small> : null}
        {a.status === 'upcoming' && new Date(a.at) >= now ? <CalendarInvite id={a.id} at={a.at} /> : null}
        {mine && a.status === 'upcoming' ? (
          <Button small kind="secondary" icon="calendar-outline" title={t('move.button')} onPress={() => {
            moveId.current = null;
            setFailed(null);
            setMoving(a);
            let proposed = Date.parse(a.at) > Date.now() ? addDays(new Date(a.at), 7) : defaultApptTime();
            // The following week may already be the next occurrence in this series.
            while (slotTaken(state.appointments, a, proposed)) proposed = addDays(proposed, 1);
            setReplacement(proposed);
          }} />
        ) : null}
        {a.note ? <Small style={{ color: colors.ink }}>{t('note', { note: a.note })}</Small> : null}
        {checkIn && mine ? (
          <Row style={{ flexWrap: 'wrap', gap: 8 }}>
            <Button small kind="success" icon="checkmark-circle" title={t('checkIn.went')} onPress={() => { setNoteFor(a); setNote(''); }} />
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
        <Label>{t('sheet.when')}</Label>
        <DateTimeField value={when} onChange={setWhen} label={t('sheet.when')} />
        <Label>{t('repeat.title')}</Label>
        <Chips options={repeats} value={repeat} onChange={setRepeat} disabled={saving}
          labels={{ once: t('repeat.once'), weekly: t('repeat.weekly'), biweekly: t('repeat.biweekly'), monthly: t('repeat.monthly') }} />
        {repeat !== 'once' ? <>
          <Label>{t('repeat.count')}</Label>
          <Chips options={['2', '4', '8', '12']} value={visits} onChange={setVisits} disabled={saving} />
          <Small>{t('repeat.last', { date: fmtWhen(visitDate(when, repeat, total - 1).toISOString()) })}</Small>
        </> : null}
        {when < now ? <Small style={{ color: colors.coralDeep }}>{t('sheet.pastTime')}</Small> : null}
        {failed ? <Small style={{ color: colors.coralDeep }}>{failed}</Small> : null}
        <Button title={saving ? t('common:actions.oneMoment') : t('common:actions.save')} disabled={saving} onPress={save} />
      </Sheet>

      <Sheet visible={!!moving} onClose={() => { if (!saving) { setMoving(null); setFailed(null); } }} title={t('move.button')}>
        {moving ? <Body>{apptName(moving, t)} · {fmtWhen(moving.at)}</Body> : null}
        {moved && !saving ? (
          <>
            <Small>{t('move.to', { date: fmtWhen(moved.at) })}</Small>
            <Button title={t('common:actions.done')} onPress={move} />
          </>
        ) : (
          <>
            <Label>{t('move.new')}</Label>
            <DateTimeField value={replacement} onChange={setReplacement} label={t('move.new')} />
            <Small>{t('move.help')}</Small>
            {occupied ? <Small style={{ color: colors.coralDeep }}>{t('move.busy')}</Small> : null}
            {failed ? <Small style={{ color: colors.coralDeep }}>{failed}</Small> : null}
            <Button title={t('move.save')} disabled={saving || !!occupied || replacement <= now || sameTime} onPress={move} />
          </>
        )}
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
